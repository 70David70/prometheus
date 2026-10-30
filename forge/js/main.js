import { $, toast, copyText, downloadText, autoGrow, sleep, setTransport, updateLoopStatus, askUser } from './dom.js';
import { bindElement, saveLargeFieldsToIDB } from './store.js';
import {
    stateFields, defaultProjectState,
    getGlobalData, setGlobalData, clearAllData, saveGlobal,
    migrateAndLoadGlobal, getCurrentState, updateCurrentStateFromUI,
    loadCurrentStateToUI, scheduleSave, switchProject, loadStarter,
    updateLastAgentState
} from './state.js';
import { buildPrompt, populateTemplateSelect } from './prompts.js';
import { parseAgentResponse } from './parser.js';
import {
    bridgeSettings, loadSettings, saveSettings, bridgeHeaders,
    checkBridgeConnection, executeCommand, findProjectPath,
    fetchFileContent, loadRequestedFiles, loadProjectTree,
    showTerminal, hideTerminal
} from './bridge.js';
import {
    getProjectDirHandle, restoreDirectoryHandle, selectProjectDirectory,
    ensureProjectDir, writeFileByPath, applyPatch,
    writeAllFiles, applyAllPatches
} from './filesystem.js';
import {
    loopState, startLoop, stopLoop, buildAndSendReport,
    executeLoopActions, showApprovalGate
} from './loop.js';

let lastParsed = null;

// Capture completion is separate from transport connectivity and session readiness.
// Manually pasted/edited response text is treated as user-provided input.
let lastCaptureStatus = "unknown";

// Correlation: the requestId of the prompt we are currently waiting on.
// Responses carrying any other requestId are ignored, so a stray capture from
// another tab (or a late capture from an abandoned turn) cannot drive the loop.
let pendingRequestId = null;
let selectedTabId = null;
let knownTabs = [];

// Session state of the SELECTED target tab only.
// 'ready' | 'busy' | 'needs_input' | 'unavailable' | 'unknown'
const sessionStatus = { state: 'unknown', reason: '', tabUrl: '', tabId: null };

const SESSION_COLORS = {
    ready: '#4ade80',
    busy: '#facc15',
    needs_input: '#fb923c',
    unavailable: '#f87171',
    unknown: '#94a3b8'
};

function updateSessionStatus(state, reason, tabUrl, tabId) {
    sessionStatus.state = state;
    sessionStatus.reason = reason || '';
    if (tabUrl) sessionStatus.tabUrl = tabUrl;
    if (tabId != null) sessionStatus.tabId = tabId;

    const el = $("sessionStatus");
    if (!el) return;

    let text;
    if (state === 'ready') text = 'Session: ready';
    else if (state === 'busy') text = 'Session: busy' + (reason ? ' (' + reason + ')' : '');
    else if (state === 'needs_input') text = 'Session: needs you' + (reason ? ' — ' + reason : '');
    else if (state === 'unavailable') text = 'Session: unavailable' + (reason ? ' — ' + reason : '');
    else text = 'Session: unknown';

    el.textContent = text;
    el.style.color = SESSION_COLORS[state] || '#94a3b8';
    el.title = reason || '';
    refreshDockIndicator();
}

function renderTargetTabs(tabs, selected) {
    const sel = $("targetTabSelect");
    if (!sel) return;
    knownTabs = Array.isArray(tabs) ? tabs : [];
    if (selected != null) selectedTabId = selected;

    sel.innerHTML = "";

    if (!knownTabs.length) {
        const opt = document.createElement("option");
        opt.value = "";
        opt.textContent = "(no AI chat tab found)";
        sel.appendChild(opt);
        sel.disabled = true;
        return;
    }

    sel.disabled = false;
    for (const t of knownTabs) {
        const opt = document.createElement("option");
        opt.value = String(t.tabId);
        // Use the pre-built displayLabel if available, otherwise build it
        const label = t.displayLabel || ((t.title || 'Chat').slice(0, 30) +
            (t.state && t.state !== 'unknown' ? ' [' + t.state + ']' : '') +
            ' (' + (t.url ? new URL(t.url).pathname.slice(0, 20) : '/') + ')');
        opt.textContent = `${t.provider || '?'} · ${label}`;
        opt.title = t.url || '';
        if (t.tabId === selectedTabId) opt.selected = true;
        sel.appendChild(opt);
    }

    if (selectedTabId == null && knownTabs.length) {
        selectedTabId = knownTabs[0].tabId;
        sel.value = String(selectedTabId);
    }
}

// ---------- Dock (dedicated AI window) ----------
const dockState = { stage: 'none', detail: '', provider: null, project: '', tabId: null };
let dockRequestedOnce = false;

function dockProviderGuess() {
    const t = knownTabs.find(x => x.tabId === selectedTabId);
    return (t && t.provider) || dockState.provider || 'qwen';
}

function requestDock(force) {
    window.postMessage({
        type: 'FROM_COCKPIT',
        action: 'DOCK_ENSURE',
        provider: dockProviderGuess(),
        projectName: $("projectSelect") ? $("projectSelect").value : '',
        force: !!force
    }, '*');
}

function refreshDockIndicator() {
    const el = $("dockStatus");
    if (!el) return;
    const s = dockState;
    let text, color;

    if (s.stage === 'none') {
        text = 'Dock: not open'; color = '#94a3b8';
    } else if (s.stage === 'failed') {
        text = 'Dock: failed - ' + (s.detail || 'unknown'); color = '#f87171';
    } else if (s.stage === 'ready') {
        const label = (s.provider || '?') + (s.project ? ' · ' + s.project : '');
        if (selectedTabId !== s.tabId) {
            text = 'Dock ready (' + label + '), but the target is another tab'; color = '#facc15';
        } else if (sessionStatus.state === 'ready') {
            text = 'Dock linked ✓ ' + label + ' - ready to send'; color = '#4ade80';
        } else {
            text = 'Dock ' + label + ' - session ' + sessionStatus.state; color = '#facc15';
        }
    } else {
        text = 'Dock: ' + s.stage + (s.detail ? ' - ' + s.detail : ''); color = '#facc15';
    }

    el.textContent = text;
    el.style.color = color;
    el.title = s.detail || '';
}

function isSendable(state) {
    // 'unknown' is sendable: the tab may not have reported yet, and the content
    // script performs its own composer check before injecting.
    return state === 'ready' || state === 'unknown';
}

// --- PLUGIN API v2 ---
window.CockpitAPI = {
    version: "2.0.0",
    _plugins: {},
    _listeners: {
        'promptBuilt': [], 'commandExecuted': [], 'responseParsed': [],
        'fileWritten': [], 'patchApplied': [], 'pluginLoaded': [], 'projectSwitched': []
    },
    _templates: {},

    on: function (event, cb) {
        if (!this._listeners[event]) this._listeners[event] = [];
        this._listeners[event].push(cb);
    },
    emit: function (event, data) {
        if (this._listeners[event]) {
            this._listeners[event].forEach(cb => {
                try { cb(data); } catch (e) { this.log('core', `Listener error on ${event}: ${e.message}`); }
            });
        }
    },

    log: function (pluginId, msg) {
        const con = $("pluginConsole");
        if (con) {
            const time = new Date().toLocaleTimeString();
            con.textContent += `\n[${time}] [${pluginId}] ${msg}`;
            con.scrollTop = con.scrollHeight;
        }
    },

    registerPlugin: function (def) {
        this._plugins[def.id] = def;
        this.log('core', `Registered plugin: ${def.name} v${def.version}`);
        if (def.onLoad) {
            try { def.onLoad(this); } catch (e) { this.log(def.id, `onLoad failed: ${e.message}`); }
        }
        this.emit('pluginLoaded', def);
    },

    registerTemplate: function (id, label, buildFn) {
        this._templates[id] = { label, build: buildFn };
        const select = $("template");
        if (select) {
            let group = document.querySelector('optgroup[label="🧩 Plugins"]');
            if (!group) {
                group = document.createElement("optgroup");
                group.label = "🧩 Plugins";
                select.appendChild(group);
            }
            const opt = document.createElement("option");
            opt.value = id;
            opt.textContent = label;
            group.appendChild(opt);
        }
    },

    getTemplate: function (id) { return this._templates[id]; },

    // Actions
    getField: function (id) { const el = $(id); return el ? el.value : ""; },
    setField: function (id, val) {
        const el = $(id);
        if (el) {
            el.value = val;
            if (typeof autoGrow === 'function') autoGrow(el);
            scheduleSave();
        }
    },

    runCommand: async function (cmd, opts = {}) {
        const cwd = opts.cwd || $("projectPath").value;
        const jobId = 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);

        // Show terminal for all commands (loop or manual). 
        // `silent` only suppresses the toast, not the live terminal.
        if (!opts.hideTerminal) {
            showTerminal(jobId, cmd);
        }
        if (!opts.silent) {
            toast("Running: " + cmd);
        }

        try {
            const res = await fetch(bridgeSettings.url + "/run", {
                method: "POST",
                headers: bridgeHeaders(),
                body: JSON.stringify({ command: cmd, cwd: cwd, jobId: jobId })
            });
            return await res.json();
        } catch (e) {
            return { code: -1, error: e.message, stdout: '', stderr: '' };
        }
    },

    readFile: async function (path, cwd) {
        return await fetchFileContent(path, cwd || $("projectPath").value);
    },

    toast: toast,
    getState: () => getGlobalData(),
    getSettings: () => ({ ...bridgeSettings, token: '***REDACTED***' }), // Security: hide token from plugins

    getPluginSettings: function (id) {
        try {
            const raw = localStorage.getItem(`cockpit-plugin-${id}`);
            return raw ? JSON.parse(raw) : {};
        } catch (e) { return {}; }
    },
    setPluginSettings: function (id, obj) {
        try { localStorage.setItem(`cockpit-plugin-${id}`, JSON.stringify(obj)); } catch (e) { }
    }
};
// -------------------------------------------------------------------




// Bootstrap interview: capture AI-generated long-term memory
function applyInterviewMemory(parsed) {
    if (!parsed || !parsed.agentState || !parsed.agentState.memory) return false;
    const m = parsed.agentState.memory;
    let filled = 0;
    if (m.project) { $("project").value = m.project; autoGrow($("project")); filled++; }
    if (m.decisions) { $("decisions").value = m.decisions; autoGrow($("decisions")); filled++; }
    if (m.gotchas) { $("gotchas").value = m.gotchas; autoGrow($("gotchas")); filled++; }
    if (m.manifest) { $("manifest").value = m.manifest; autoGrow($("manifest")); filled++; }
    if (filled > 0) {
        scheduleSave();
        toast("🧠 Long-term memory updated (" + filled + " field" + (filled > 1 ? "s" : "") + ")");
    }
    return filled > 0;
}

function renderChecklist(parsed) {
    const container = $("checklist");
    container.innerHTML = "";

    const hasToolCalls = parsed.agentState && parsed.agentState.tool_calls && parsed.agentState.tool_calls.length > 0;
    const hasContent =
        parsed.status || parsed.summary || parsed.plan ||
        parsed.manualActions || parsed.verification || parsed.questions ||
        parsed.files.length || parsed.commands.length || parsed.patches.length ||
        (parsed.readFiles && parsed.readFiles.length) || hasToolCalls;

    if (!hasContent) {
        container.innerHTML = "<p class='hint'>Could not parse agent sections. Ensure AI uses the correct headers.</p>";
        return;
    }

    function addSection(title, content, type = "text") {
        if (!content && type === "text") return;

        const div = document.createElement("div");
        div.className = "checklist-section";

        const h3 = document.createElement("h3");
        h3.textContent = title;
        div.appendChild(h3);

        if (type === "text") {
            const pre = document.createElement("pre");
            pre.textContent = content;
            div.appendChild(pre);
        } else if (type === "list") {
            const ul = document.createElement("ul");
            content.forEach(item => {
                const li = document.createElement("li");
                li.textContent = item;
                ul.appendChild(li);
            });
            div.appendChild(ul);
        } else if (type === "commands") {
            const cmdToolbar = document.createElement("div");
            cmdToolbar.className = "toolbar";
            const runAllBtn = document.createElement("button");
            runAllBtn.textContent = "Run All Commands";
            runAllBtn.style.background = "#7c2d12";
            runAllBtn.style.borderColor = "#9a3412";
            runAllBtn.addEventListener("click", async () => {
                for (const cmd of content) {
                    const text = (typeof cmd === 'object') ? cmd.text : cmd;
                    await executeCommand(text);
                }
            });
            cmdToolbar.appendChild(runAllBtn);
            div.appendChild(cmdToolbar);

            const ul = document.createElement("ul");
            content.forEach(item => {
                const li = document.createElement("li");
                li.style.display = "flex";
                li.style.justifyContent = "space-between";
                li.style.alignItems = "center";
                li.style.gap = "10px";

                const cmdObj = (typeof item === 'object') ? item : { text: item, expect: 0 };
                const cmdText = document.createElement("span");
                cmdText.textContent = cmdObj.text + (cmdObj.expect !== 0 ? ` (expect ${cmdObj.expect === -1 ? 'failure' : cmdObj.expect})` : "");
                cmdText.style.flex = "1";
                li.appendChild(cmdText);

                const runBtn = document.createElement("button");
                runBtn.textContent = "Run";
                runBtn.style.padding = "4px 12px";
                runBtn.style.fontSize = "12px";
                runBtn.addEventListener("click", () => executeCommand(cmdObj.text));
                li.appendChild(runBtn);

                ul.appendChild(li);
            });
            div.appendChild(ul);
        } else if (type === "files") {
            content.forEach((file) => {
                const fileDiv = document.createElement("div");
                fileDiv.className = "block";

                const titleEl = document.createElement("h4");
                titleEl.textContent = file.filename + " — " + (file.lang || "text");
                if (file.isFallback) {
                    const warn = document.createElement("span");
                    warn.textContent = " ⚠️ Generic fallback name";
                    warn.style.color = "#facc15";
                    warn.style.fontSize = "12px";
                    warn.style.marginLeft = "8px";
                    titleEl.appendChild(warn);
                }
                fileDiv.appendChild(titleEl);

                const toolbar = document.createElement("div");
                toolbar.className = "toolbar";

                const copyBtn = document.createElement("button");
                copyBtn.textContent = "Copy";
                copyBtn.addEventListener("click", () => copyText(file.code));

                const downloadBtn = document.createElement("button");
                downloadBtn.textContent = "Download";
                downloadBtn.addEventListener("click", () => downloadText(file.filename, file.code));

                const writeBtn = document.createElement("button");
                writeBtn.textContent = "Write to Disk";
                writeBtn.style.background = "#14532d";
                writeBtn.style.borderColor = "#166534";
                writeBtn.addEventListener("click", async () => {
                    if (!("showDirectoryPicker" in window)) {
                        downloadText(file.filename, file.code);
                        toast("Browser cannot write folders. Downloaded instead.");
                        return;
                    }

                    if (!await ensureProjectDir()) {
                        toast("Folder permission not granted.");
                        return;
                    }

                    try {
                        await writeFileByPath(file.filename, file.code);
                        toast("Wrote " + file.filename);
                    } catch (err) {
                        toast("Write failed: " + err.message);
                    }
                });

                toolbar.appendChild(copyBtn);
                toolbar.appendChild(downloadBtn);
                toolbar.appendChild(writeBtn);
                fileDiv.appendChild(toolbar);

                const pre = document.createElement("pre");
                pre.textContent = file.code;
                fileDiv.appendChild(pre);

                div.appendChild(fileDiv);
            });
        } else if (type === "patches") {
            content.forEach((patch) => {
                const patchDiv = document.createElement("div");
                patchDiv.className = "block";

                const titleEl = document.createElement("h4");
                titleEl.textContent = "PATCH: " + patch.path;
                patchDiv.appendChild(titleEl);

                const toolbar = document.createElement("div");
                toolbar.className = "toolbar";

                const applyBtn = document.createElement("button");
                applyBtn.textContent = "Apply Patch";
                applyBtn.style.background = "#7c2d12";
                applyBtn.style.borderColor = "#9a3412";
                applyBtn.addEventListener("click", async () => {
                    if (!("showDirectoryPicker" in window)) {
                        alert("This browser cannot apply patches automatically. Copy the patch manually.");
                        return;
                    }

                    if (!await ensureProjectDir()) {
                        toast("Folder permission not granted.");
                        return;
                    }

                    try {
                        await applyPatch(patch);
                        toast("Patch applied: " + patch.path);
                    } catch (err) {
                        toast("Patch failed: " + err.message);
                    }
                });

                toolbar.appendChild(applyBtn);
                patchDiv.appendChild(toolbar);

                const pre = document.createElement("pre");
                pre.textContent = "FIND:\n" + patch.find + "\n\nREPLACE:\n" + patch.replace;
                patchDiv.appendChild(pre);

                div.appendChild(patchDiv);
            });
        }

        container.appendChild(div);
    }

    if (parsed.status) addSection("STATUS", parsed.status);
    if (parsed.summary) addSection("SUMMARY", parsed.summary);
    if (parsed.assumptions) addSection("ASSUMPTIONS / UNVERIFIED", parsed.assumptions);
    if (parsed.plan) addSection("PLAN STEP", parsed.plan);
    if (parsed.questions) addSection("QUESTIONS", parsed.questions);
    if (parsed.readFiles && parsed.readFiles.length) addSection("REQUESTED FILES (auto-loading into CURRENT CODE)", parsed.readFiles, "list");
    if (parsed.files.length) addSection("FILES TO CREATE / EDIT", parsed.files, "files");
    if (parsed.patches.length) addSection("PATCHES TO APPLY", parsed.patches, "patches");
    if (parsed.commands.length) addSection("COMMANDS TO RUN", parsed.commands, "commands");
    if (hasToolCalls) addSection("TOOLS TO INVOKE", parsed.agentState.tool_calls.map(t => `${t.name} -> ${JSON.stringify(t.arguments || {})}`), "list");
    if (parsed.manualActions) addSection("MANUAL ACTIONS", parsed.manualActions);
    if (parsed.verification) addSection("VERIFICATION", parsed.verification);

    if (parsed.agentState) {
        const div = document.createElement("div");
        div.className = "checklist-section";
        const h3 = document.createElement("h3");
        h3.textContent = "MACHINE BLOCK";
        div.appendChild(h3);
        const pre = document.createElement("pre");
        pre.textContent = JSON.stringify(parsed.agentState, null, 2);
        div.appendChild(pre);
        container.appendChild(div);
    }

    window.CockpitAPI.emit('responseParsed', parsed);
}




function renderProjectSelect() {
    const select = $("projectSelect");
    if (!select) return;
    const data = getGlobalData();

    // SAFETY: Ensure projects object exists
    if (!data.projects || typeof data.projects !== 'object') {
        data.projects = { "Default": { ...defaultProjectState } };
    }

    select.innerHTML = "";
    const projectNames = Object.keys(data.projects);

    if (projectNames.length === 0) {
        // Fallback if somehow empty
        data.projects["Default"] = { ...defaultProjectState };
        projectNames.push("Default");
    }

    projectNames.sort().forEach(name => {
        const option = document.createElement("option");
        option.value = name;
        option.textContent = name;
        if (name === data.currentProject) option.selected = true;
        select.appendChild(option);
    });
}

async function init() {
    // CRITICAL FIX: Actually assign the loaded data to globalData
    setGlobalData(await migrateAndLoadGlobal());

    // Populate workspace dropdown
    renderProjectSelect();
    window.addEventListener('project-switched', () => { renderProjectSelect(); requestDock(false); });

    // NEW: Bind all UI elements to the Reactive Store
    bindElement('project', 'project');
    bindElement('decisions', 'decisions');
    bindElement('gotchas', 'gotchas');
    bindElement('manifest', 'manifest');
    bindElement('philosophy', 'philosophy');
    bindElement('task', 'task');
    bindElement('constraints', 'constraints');
    bindElement('currentCode', 'currentCode');
    bindElement('errorLog', 'errorLog');
    bindElement('sessionLog', 'sessionLog');
    bindElement('aiResponse', 'aiResponse');
    bindElement('template', 'template');

    // Load the state into the store (which populates the DOM and awaits IDB)
    await loadCurrentStateToUI();

    populateTemplateSelect();

    for (const id of stateFields) {
        const el = $(id);
        if (!el) continue;
        el.addEventListener("input", scheduleSave);
        el.addEventListener("change", scheduleSave);
    }

    $("projectSelect").addEventListener("change", (e) => {
        lastCaptureStatus = "unknown";
        switchProject(e.target.value);
        toast(`Switched to ${e.target.value}`);
    });

    $("addProjectBtn").addEventListener("click", async () => {
        const name = await askUser("Enter new project workspace name:");
        if (name && name.trim()) {
            const trimmed = name.trim();
            if (getGlobalData().projects[trimmed]) {
                alert("Project exists.");
                return;
            }
            getGlobalData().projects[trimmed] = { ...defaultProjectState };
            await switchProject(trimmed);
            renderProjectSelect(); // Force update immediately
            toast(`Created ${trimmed}`);
        }
    });

    $("deleteProjectBtn").addEventListener("click", () => {
        const data = getGlobalData();
        const current = data.currentProject;
        if (Object.keys(data.projects).length <= 1) {
            alert("Cannot delete last project.");
            return;
        }

        if (confirm(`Delete "${current}"?`)) {
            delete data.projects[current];
            const remaining = Object.keys(data.projects);
            const nextProject = remaining[0];

            // Update the current project pointer BEFORE saving UI state, 
            // otherwise updateCurrentStateFromUI resurrects the deleted project!
            data.currentProject = nextProject;
            loadCurrentStateToUI();
            saveGlobal(data);
            renderProjectSelect(); // Re-render dropdown after deletion
            toast(`Deleted ${current}`);
            requestDock(false);
        }
    });

    $("saveNow").addEventListener("click", () => {
        scheduleSave();
        toast("Saved");
    });

    $("starterBtn").addEventListener("click", () => {
        if (confirm("Load starter?")) loadStarter();
    });

    $("exportBtn").addEventListener("click", () => {
        updateCurrentStateFromUI();
        downloadText("cockpit-backup.json", JSON.stringify(getGlobalData(), null, 2));
        toast("Exported");
    });

    $("importFile").addEventListener("change", async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        try {
            const imported = JSON.parse(await file.text());
            if (imported.projects) {
                setGlobalData(imported);
                loadCurrentStateToUI();
                scheduleSave();
                toast("Imported");
            }
        } catch (err) {
            alert("Invalid backup.");
        }

        e.target.value = "";
    });

    $("clearBtn").addEventListener("click", () => {
        if (confirm("Clear ALL data?")) {
            clearAllData();
            location.reload();
        }
    });

        $("buildBtn").addEventListener("click", async () => {
        // Refresh the tree first so the prompt reflects the current files.
        // loadProjectTree now writes through the store, so buildPrompt() sees
        // the fresh value via getCurrentState(). A tree failure is silent —
        // buildPrompt() still runs with whatever MANIFEST currently has.
        await loadProjectTree({ silent: true });
        $("promptOut").value = await buildPrompt();
        toast("Prompt built");
    });

    $("copyPromptBtn").addEventListener("click", async () => {
        const text = $("promptOut").value || await buildPrompt();
        $("promptOut").value = text;
        copyText(text);
    });

    $("aiResponse").addEventListener("input", () => {
        lastCaptureStatus = "manual";
    });
    $("parseBtn").addEventListener("click", async () => {
        if (lastCaptureStatus === "failed") {
            toast(
                "No usable response was captured. Paste or edit response text before parsing."
            );
            return;
        }

        if (
            lastCaptureStatus === "partial" ||
            lastCaptureStatus === "unknown"
        ) {
            const proceed = confirm(
                "This response is not confirmed complete. " +
                "It may be truncated, and parsing it while Auto-Loop is enabled " +
                "could initiate file writes or command execution. " +
                "Inspect the full response first. Continue anyway?"
            );

            if (!proceed) return;

            lastCaptureStatus = "manual-reviewed";
        }

        const parsed = parseAgentResponse($("aiResponse").value);
        lastParsed = parsed;
        if (parsed.agentState) {
            updateLastAgentState(JSON.stringify(parsed.agentState, null, 2));
        }
        renderChecklist(parsed);
        applyInterviewMemory(parsed);
        toast("Parsed");
        // The loop handler performs parsing and requested-file loading itself.
        if (loopState.enabled && loopState.autoParse) {
            await handleResponseReceived();
            return;
        }

        // Manual parse: load requested files once.
        if (parsed.readFiles && parsed.readFiles.length) {
            await loadRequestedFiles(parsed.readFiles);
        }
    });

    $("copyAiBtn").addEventListener("click", () => {
        copyText($("aiResponse").value);
    });

    $("selectDirBtn").addEventListener("click", async () => {
        await selectProjectDirectory();
    });

    $("writeAllFilesBtn").addEventListener("click", async () => {
        await writeAllFiles(lastParsed);
    });

    $("applyAllPatchesBtn").addEventListener("click", async () => {
        await applyAllPatches(lastParsed);
    });

    $("reloadContextBtn").addEventListener("click", async () => {
        scheduleSave();
        if (lastParsed && lastParsed.agentState) {
            updateLastAgentState(JSON.stringify(lastParsed.agentState, null, 2));
        }
        $("template").value = "agent_reload";
        scheduleSave();
        const prompt = await buildPrompt();
        $("promptOut").value = prompt;
        copyText(prompt);
        toast("Reload prompt built and copied. Paste it into a new chat session.");
    });

    $("buildReportBtn").addEventListener("click", () => {
        const status = document.querySelector('input[name="stepStatus"]:checked').value;
        const output = $("reportOutput").value.trim();
        if (!output) {
            alert("Please paste output or write a note.");
            return;
        }
        buildAndSendReport(status, output);
    });

    restoreDirectoryHandle();
    loadSettings();
    $("bridgeUrl").addEventListener("change", saveSettings);
    $("bridgeToken").addEventListener("change", saveSettings);
    $("testBridgeBtn").addEventListener("click", function () { checkBridgeConnection(false); });
    $("findPathBtn").addEventListener("click", () => {
        const handle = getProjectDirHandle();
        findProjectPath(handle ? handle.name : "");
    });
    $("loadTreeBtn").addEventListener("click", loadProjectTree);

    // Terminal close button
    $("terminalCloseBtn").addEventListener("click", () => {
        hideTerminal();
    });
    async function loadPlugins() {
        try {
            // 1. Load Registry Tools (Bridge Environment)
            const toolsRes = await fetch(bridgeSettings.url + "/api/tools", { headers: bridgeHeaders() });
            const toolsData = await toolsRes.json();
            const tools = toolsData.tools || [];

            // 2. Load Legacy/UI Plugins (UI Environment - kept for future UI-only plugins)
            const legacyRes = await fetch(bridgeSettings.url + "/plugins", { headers: bridgeHeaders() });
            const legacyData = await legacyRes.json();
            const legacyFiles = legacyData.plugins || [];

            let legacyLoaded = 0;
            for (const file of legacyFiles) {
                try {
                    const codeRes = await fetch(bridgeSettings.url + "/plugin/" + file, { headers: bridgeHeaders() });
                    const code = await codeRes.text();
                    const fn = new Function('CockpitAPI', '$', code);
                    fn(window.CockpitAPI, $);
                    legacyLoaded++;
                } catch (e) {
                    window.CockpitAPI.log('core', `Failed to load UI plugin ${file}: ${e.message}`);
                }
            }

            $("pluginCount").textContent = `(${tools.length} tools, ${legacyLoaded} UI plugins)`;

            const list = $("pluginList");
            list.innerHTML = "";

            // Render Registry Tools
            tools.forEach(tool => {
                const div = document.createElement("div");
                div.style.cssText = "background: #071021; padding: 12px; border-radius: 6px; border: 1px solid #28406b; font-size: 13px; flex: 1; min-width: 250px;";
                div.innerHTML = `
                    <strong>🛠️ ${tool.name}</strong>
                    <p class="hint" style="margin: 4px 0 8px;">${tool.description}</p>
                    <button class="run-tool-btn" data-tool="${tool.name}" style="padding: 4px 10px; font-size: 12px; background: #1d4ed8; border-color: #3b82f6;">Run Tool</button>
                `;
                list.appendChild(div);
            });

            // Render Legacy UI Plugins
            Object.values(window.CockpitAPI._plugins).forEach(p => {
                const div = document.createElement("div");
                div.style.cssText = "background: #071021; padding: 12px; border-radius: 6px; border: 1px solid #28406b; font-size: 13px; flex: 1; min-width: 250px;";
                div.innerHTML = `<strong>🧩 ${p.name}</strong> <span class="hint">v${p.version} (UI)</span>`;
                list.appendChild(div);
            });

            // Wire up Run Tool buttons
            document.querySelectorAll('.run-tool-btn').forEach(btn => {
                btn.addEventListener('click', async (e) => {
                    const toolName = e.target.dataset.tool;
                    const toolDef = tools.find(t => t.name === toolName);

                    let args = {};
                    if (toolDef.parameters && toolDef.parameters.properties) {
                        for (const [key, schema] of Object.entries(toolDef.parameters.properties)) {
                            // Auto-fill 'cwd' from the Execution Targets UI to save time
                            if (key === 'cwd') {
                                args[key] = $("projectPath").value;
                                if (!args[key]) {
                                    toast("Please set a Project Path in Execution Targets first.");
                                    return;
                                }
                                continue;
                            }
                            const val = await askUser(`${toolName} -> ${key} (${schema.description})`);
                            if (val === null) return; // User cancelled
                            args[key] = val;
                        }
                    }

                    e.target.textContent = "Running...";
                    e.target.disabled = true;
                    try {
                        const res = await fetch(`${bridgeSettings.url}/api/tools/${toolName}/execute`, {
                            method: 'POST',
                            headers: bridgeHeaders(),
                            body: JSON.stringify(args)
                        });
                        const result = await res.json();
                        if (result.success) {
                            toast(`✅ ${toolName} executed successfully`);
                            window.CockpitAPI.log('core', `${toolName} result: ${JSON.stringify(result.result)}`);
                        } else {
                            toast(`❌ ${toolName} failed: ${result.error}`);
                        }
                    } catch (err) {
                        toast(`❌ Network error: ${err.message}`);
                    } finally {
                        e.target.textContent = "Run Tool";
                        e.target.disabled = false;
                    }
                });
            });

        } catch (e) {
            window.CockpitAPI.log('core', `Plugin loader failed: ${e.message}`);
        }
    }

    // Wait for bridge connection before loading plugins
    setTimeout(loadPlugins, 1000);
    checkBridgeConnection(true);
}




// ---------- Phase 7.5: Project Awareness ----------



async function handleResponseReceived() {
    updateLoopStatus("Parsing response...");
    const parsed = parseAgentResponse($("aiResponse").value);
    lastParsed = parsed;
    if (parsed.agentState) {
        updateLastAgentState(JSON.stringify(parsed.agentState, null, 2));
    }
    renderChecklist(parsed);
    applyInterviewMemory(parsed);

    const aiStatus = ((parsed.agentState && parsed.agentState.status) || parsed.status || "").toUpperCase();

    if (aiStatus.indexOf("DONE") !== -1) {
        stopLoop("✅ AI reports DONE. Task complete!");
        return;
    }
    if (aiStatus.indexOf("BLOCKED") !== -1) {
        stopLoop("🛑 AI reports BLOCKED. Respond manually.");
        return;
    }
    if (aiStatus.indexOf("NEED_INFO") !== -1) {
        updateLoopStatus("AI is asking questions — answer below; loop stays armed.");

        // Auto-scroll to the checklist to show the questions prominently
        const checklist = $("checklist");
        const questionCount = parsed.questions
            ? parsed.questions.split('\n').filter(q => q.trim()).length
            : 0;
        if (checklist) {
            checklist.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }

        // Add a prominent banner at the top of the checklist
        if (checklist) {
            const banner = document.createElement('div');
            banner.id = 'needInfoBanner';
            banner.style.cssText = 'background: #1d4ed8; border: 2px solid #3b82f6; border-radius: 8px; padding: 12px; margin-bottom: 16px; color: white; font-weight: bold;';

            banner.innerHTML = `<h3 style="margin: 0 0 8px; color: #fbbf24;">🤔 AI is asking ${questionCount} question${questionCount !== 1 ? 's' : ''}</h3>
            <p style="margin: 0; font-size: 14px;">Review the questions below, then scroll down to the Report Results section and provide answers.</p>`;

            checklist.insertBefore(banner, checklist.firstChild);
        }

        // Pre-fill the report output with an answer template
        if (parsed.questions) {
            const questions = parsed.questions.split('\n').filter(q => q.trim());
            const template = "ANSWERS:\n" + questions.map((q, i) => `${i + 1}. [your answer to: "${q.trim()}"]`).join('\n');
            $("reportOutput").value = template;
            autoGrow($("reportOutput"));

            // Auto-focus the report output after a short delay (let the scroll finish)
            setTimeout(() => {
                $("reportOutput").focus();
            }, 500);
        }

        toast(`${questionCount || 'Questions'} from AI — answer below and click Build Report.`);
        return;
    }

    if (parsed.readFiles && parsed.readFiles.length) {
        updateLoopStatus("Loading requested files...");

        const loadResult = await loadRequestedFiles(parsed.readFiles);

        if (loopState.autoReport) {
            const msg = $("reportOutput").value;
            buildAndSendReport(loadResult?.status || "failed", msg);
            updateLoopStatus("File-read report sent. Waiting for AI...");
        }

        return;
    }

    const hasToolCalls = parsed.agentState && parsed.agentState.tool_calls && parsed.agentState.tool_calls.length > 0;
    const hasActions = (parsed.files && parsed.files.length) ||
        (parsed.patches && parsed.patches.length) ||
        (parsed.commands && parsed.commands.length) || hasToolCalls;

    if (!hasActions) {
        stopLoop("No executable actions in response. Review manually.");
        return;
    }

    if (loopState.autoExecute) {
        if (loopState.requireApproval) {
            updateLoopStatus("Awaiting your approval...");
            showApprovalGate(parsed);
        } else {
            updateLoopStatus("Auto-executing in 1.5s...");
            await sleep(1500);
            if (loopState.enabled) {
                await executeLoopActions(parsed);
            }
        }
    } else {
        updateLoopStatus("Actions parsed. Run them manually.");
    }
}

// Wire up the loop controls
$("loopToggleBtn").addEventListener("click", () => {
    if (loopState.enabled) stopLoop("disabled");
    else startLoop();
});
$("loopStopBtn").addEventListener("click", () => stopLoop("emergency stop"));
$("loopAutoParse").addEventListener("change", e => loopState.autoParse = e.target.checked);
$("loopAutoExecute").addEventListener("change", e => loopState.autoExecute = e.target.checked);
$("loopRequireApproval").addEventListener("change", e => loopState.requireApproval = e.target.checked);
$("loopAutoReport").addEventListener("change", e => loopState.autoReport = e.target.checked);
$("loopMaxRetries").addEventListener("change", e => {
    const val = parseInt(e.target.value, 10);
    loopState.maxRetries = Number.isNaN(val) ? 2 : val;
});

// --- EXTENSION TRANSPORT HOOKS (v2) ---

function pingTransport() {
    window.postMessage({ type: 'FROM_COCKPIT', action: 'PING' }, '*');
}

window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    const d = event.data;
    if (!d || d.type !== 'TO_COCKPIT') return;

    if (d.action === 'TRANSPORT_READY') {
        setTransport('Transport: ' + d.version + ' attached', '#4ade80');
        pingTransport();
    }

    if (d.action === 'PING_RESULT') {
        if (d.dock) Object.assign(dockState, d.dock);
        // Runs after renderTargetTabs below, so the provider guess sees the fresh tab list.
        setTimeout(() => {
            refreshDockIndicator();
            if (d.ok && !dockRequestedOnce) { dockRequestedOnce = true; requestDock(false); }
        }, 0);
        if (!d.ok) { setTransport('Transport: ' + (d.error || 'error'), '#f87171'); return; }
        renderTargetTabs(d.tabs || [], d.selectedTabId);
        if (d.aiTabs > 0) {
            setTransport('Transport: ready (' + d.aiTabs + ' AI tab' + (d.aiTabs > 1 ? 's' : '') + ')', '#4ade80');

        } else {
            setTransport('Transport: no AI tab open', '#facc15');
            updateSessionStatus('unknown', 'No AI chat tab found', '', null);
        }
    }

    if (d.action === 'SELECT_RESULT') {
        if (d.ok) {
            renderTargetTabs(d.tabs || [], d.selectedTabId);
            toast('Target tab set');
        } else {
            toast('Could not select target: ' + (d.error || 'unknown'));
        }
    }


    if (d.action === 'CANCEL_RESULT') {
        setTransport('Transport: ' + (d.ok ? 'capture cancelled' : 'cancel failed'), d.ok ? '#94a3b8' : '#f87171');
    }

    if (d.action === 'SEND_RESULT') {
        if (d.ok) {
            setTransport('Transport: sent, waiting for reply…', '#facc15');
            toast('Prompt sent to AI tab');
        } else {
            setTransport('Transport: ' + (d.error || 'send failed'), '#f87171');
            toast('Send failed: ' + (d.error || 'unknown'));
        }
    }

    if (d.action === "RECEIVE_RESPONSE") {
        // Correlation guard: ignore anything that is not the response to the prompt
        // we are waiting on, or that came from a different tab than the target.
        if (pendingRequestId && d.requestId && d.requestId !== pendingRequestId) {
            console.warn('[Prometheus] Ignoring response with stale requestId', d.requestId);
            return;
        }
        if (selectedTabId != null && d.tabId != null && d.tabId !== selectedTabId) {
            console.warn('[Prometheus] Ignoring response from non-target tab', d.tabId);
            return;
        }
        if (d.fromSelectedTab === false) {
            console.warn('[Prometheus] Ignoring response from unselected tab');
            return;
        }
        pendingRequestId = null;

        const allowedStatuses = ["complete", "partial", "failed"];
        lastCaptureStatus = allowedStatuses.includes(d.captureStatus)
            ? d.captureStatus
            : "unknown";

        const capturedText =
            typeof d.text === "string" ? d.text : "";

        // Never erase a previously captured response with an empty failed capture.
        if (capturedText.trim()) {
            $("aiResponse").value = capturedText;
            scheduleSave();
        }

        $("aiResponse").scrollIntoView({
            behavior: "smooth",
            block: "center"
        });

        if (lastCaptureStatus !== "complete" || !capturedText.trim()) {
            const reason = d.captureReason
                ? " " + d.captureReason
                : "";

            setTransport(
                "Transport: response requires review (" +
                lastCaptureStatus +
                ")",
                "#facc15"
            );

            if (lastCaptureStatus === "failed") {
                toast(
                    "Response capture failed." +
                    reason +
                    " Copy or edit the response manually before parsing."
                );
            } else {
                toast(
                    "Response captured but completion is unconfirmed." +
                    reason +
                    " Automatic parsing is paused; review the text before continuing."
                );
            }

            return;
        }

        setTransport(
            "Transport: complete response captured",
            "#4ade80"
        );

        if (loopState.enabled && loopState.autoParse) {
            handleResponseReceived().catch(error => {
                console.error("Automatic response handling failed:", error);
                updateLoopStatus("Response handling failed; inspect the console.");
                toast("Response handling failed. No further automatic step was started.");
            });
        } else {
            toast("Complete AI response captured. Click Parse response.");
        }
    }

    if (d.action === 'SESSION_STATE_CHANGED') {
        // Only the selected target may drive the session label; otherwise three open
        // chat tabs fight over one indicator.
        if (selectedTabId != null && d.tabId != null && d.tabId !== selectedTabId) return;
        updateSessionStatus(d.state, d.reason, d.tabUrl, d.tabId);
        // Refresh the dropdown's per-tab [state] badges.
        if (Array.isArray(knownTabs) && knownTabs.length) {
            const t = knownTabs.find(x => x.tabId === d.tabId);
            if (t) { t.state = d.state; t.reason = d.reason; renderTargetTabs(knownTabs, selectedTabId); }
        }
    }

    if (d.action === 'DOCK_STATE') {
        Object.assign(dockState, {
            stage: d.stage, detail: d.detail, provider: d.provider,
            project: d.project, tabId: d.tabId
        });
        refreshDockIndicator();
    }

    if (d.action === 'TARGET_CHANGED') {
        const previousSelectedTabId = selectedTabId;
        // selectedTabId may be explicitly null (all agents closed). Clear our
        // copy so the picker/guard do not keep referring to a dead agent.
        if (d.selectedTabId == null) selectedTabId = null;
        renderTargetTabs(d.tabs || [], d.selectedTabId);
        if (d.selectedTabId == null) {
            updateSessionStatus('unknown', 'No AI tab', '', null);
        } else {
            const t = (d.tabs || []).find(x => x.tabId === d.selectedTabId);
            if (t) updateSessionStatus(t.state, t.reason, t.url, t.tabId);
        }
        refreshDockIndicator();
        // If the target changed while a response was pending, drop the request:
        // the RECEIVE_RESPONSE from the old agent would be rejected anyway.
        if (previousSelectedTabId !== selectedTabId && pendingRequestId) {
            console.warn('[Prometheus] Target changed; dropping pending request', pendingRequestId);
            pendingRequestId = null;
            lastCaptureStatus = 'unknown';
        }
    }

    if (d.action === 'DOCK_RESULT') {
        if (!d.ok && d.error) toast('Dock: ' + d.error);
    }
    if (d.action === 'SESSION_STATES') {
        if (d.selectedTabId != null) selectedTabId = d.selectedTabId;
        if (Array.isArray(d.states) && d.states.length) {
            const mine = d.states.find(s => s.tabId === selectedTabId) || d.states[0];
            updateSessionStatus(mine.state, mine.reason, mine.tabUrl, mine.tabId);
        }
    }
});

$("sendToChatBtn").addEventListener("click", async () => {
    if (!isSendable(sessionStatus.state)) {
        toast('Session not ready: ' + (sessionStatus.reason || sessionStatus.state));
        return;
    }
    if (selectedTabId == null) {
        toast('No target AI tab selected. Open a chat tab and click Refresh.');
        return;
    }

    // Auto-sync the dock if it's open but not synced to the current project
    if (dockState.tabId != null && selectedTabId === dockState.tabId) {
        const ready = await ensureDockReady();
        if (!ready) {
            toast('Dock failed to sync project. Check the AI tab.');
            return;
        }
    }

    // The prompt is built by Build prompt, which refreshes the tree first.
    // Send uses promptOut as-is — what you reviewed is what goes out. If
    // promptOut is empty (first-time send without Build), build from
    // whatever state is current; the user should be clicking Build first.
    let promptText = $("promptOut").value;
    if (!promptText) {
        promptText = await buildPrompt();
    }

    // Mint a correlation id and remember it; RECEIVE_RESPONSE must match it.
    pendingRequestId = 'forge_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    lastCaptureStatus = "unknown";

    setTransport('Transport: sending…', '#facc15');
    window.postMessage({
        type: 'FROM_COCKPIT',
        action: 'SEND_PROMPT',
        prompt: promptText,
        requestId: pendingRequestId
    }, '*');
});

$("targetTabSelect").addEventListener("change", (e) => {
    const id = parseInt(e.target.value, 10);
    if (Number.isNaN(id)) return;
    window.postMessage({ type: 'FROM_COCKPIT', action: 'SELECT_TARGET', tabId: id }, '*');
});


$("dockBtn").addEventListener("click", () => {
    const projectName = $("projectSelect") ? $("projectSelect").value : '';
    window.postMessage({
        type: 'FROM_COCKPIT',
        action: 'DOCK_ENSURE_AND_SYNC',
        provider: dockProviderGuess(),
        projectName: projectName,
        force: true
    }, '*');
    toast('Syncing project to AI tab...');
});

// Helper for the autonomous loop to ensure the dock is synced before sending
async function ensureDockReady() {
    const currentProject = $("projectSelect") ? $("projectSelect").value : '';

    // CRITICAL FIX: Use OR (||). If the dock is open but synced to the WRONG project, 
    // we must force a re-sync before allowing any prompts to be sent.
    if (dockState.tabId != null && (dockState.stage !== 'ready' || dockState.project !== currentProject)) {
        window.postMessage({
            type: 'FROM_COCKPIT',
            action: 'DOCK_ENSURE_AND_SYNC',
            provider: dockProviderGuess(),
            projectName: currentProject,
            force: true
        }, '*');

        // Wait up to 20 seconds for it to become ready AND match the project
        for (let i = 0; i < 40; i++) {
            await sleep(500);
            if (dockState.stage === 'ready' && dockState.project === currentProject) return true;
            if (dockState.stage === 'failed') return false;
        }
        return false;
    }
    return true;
}

$("cancelCaptureBtn").addEventListener("click", () => {
    pendingRequestId = null;
    window.postMessage({ type: 'FROM_COCKPIT', action: 'CANCEL_CAPTURE' }, '*');
    setTransport('Transport: capture cancelled', '#94a3b8');
    toast('Cancel requested for the in-flight capture');
});


setTimeout(() => {
    const el = $("transportStatus");
    if (el && /checking/.test(el.textContent)) {
        setTransport('Transport: not attached — reload Forge (Ctrl+R) or restart the app.', '#f87171');
    }
}, 1500);

setInterval(pingTransport, 15000);
init();
window.loopState = loopState;