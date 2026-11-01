// forge/js/main.js
import { $, toast, copyText, downloadText, autoGrow, sleep, setTransport, updateLoopStatus, askUser } from './dom.js';
import { bindElement, workspaceStore, loadLargeFieldsFromIDB, saveLargeFieldsToIDB, clearAllLargeFieldsIDB } from './store.js';
import {
    stateFields, defaultProjectState,
    getGlobalData, setGlobalData, clearAllData, saveGlobal,
    migrateAndLoadGlobal, getCurrentState,
    loadCurrentStateToUI, scheduleSave, switchProject, loadStarter,
    updateLastAgentState, deleteProject
} from './state.js';
import { buildPrompt, populateTemplateSelect, newChatNotice } from './prompts.js';
import { parseAgentResponse } from './parser.js';
import {
    bridgeSettings, loadSettings, saveSettings, bridgeHeaders,
    checkBridgeConnection, executeCommand, findProjectPath,
    loadRequestedFiles, loadProjectTree,
    clearRequestedFilesBlock,
    showTerminal, hideTerminal,
    newJobId, postRun, fetchTools, executeTool
} from './bridge.js';
import {
    getProjectDirHandle, restoreDirectoryHandle, selectProjectDirectory,
    ensureProjectDir, writeFileByPath, applyPatch,
    writeAllFiles, applyAllPatches, readFileByPath
} from './filesystem.js';
import {
    loopState, startLoop, stopLoop, buildAndSendReport,
    executeLoopActions, showApprovalGate
} from './loop.js';
import { setPromptSender, sendPrompt } from './transport.js';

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
// One dock state per agent (agent id = tab id). Only dock-capable agents have one.
const dockStates = new Map();
// Agents whose chat is brand new: their next prompt gets the NEW CHAT notice (Step 2).
const freshSessionTabs = new Set();
let dockRequestedOnce = false;

function selectedDock() {
    return selectedTabId != null ? (dockStates.get(selectedTabId) || null) : null;
}

function requestDock(force) {
    if (selectedTabId == null) return;
    window.postMessage({
        type: 'FROM_COCKPIT',
        action: 'DOCK_ENSURE',
        tabId: selectedTabId,
        projectName: $("projectSelect") ? $("projectSelect").value : '',
        force: !!force
    }, '*');
}

function refreshDockIndicator() {
    const el = $("dockStatus");
    if (!el) return;
    const s = selectedDock();
    let text, color;

    if (!s) {
        text = selectedTabId == null ? 'Dock: not open' : 'Dock: not used by this site';
        color = '#94a3b8';
    } else if (s.stage === 'none') {
        text = 'Dock: not synced yet'; color = '#94a3b8';
    } else if (s.stage === 'failed') {
        text = 'Dock: failed - ' + (s.detail || 'unknown'); color = '#f87171';
    } else if (s.stage === 'ready') {
        const label = (s.provider || '?') + (s.project ? ' · ' + s.project : '');
        if (sessionStatus.state === 'ready') {
            text = 'Dock linked ✓ ' + label + ' - ready to send'; color = '#4ade80';
        } else {
            text = 'Dock ' + label + ' - session ' + sessionStatus.state; color = '#facc15';
        }
    } else {
        text = 'Dock: ' + s.stage + (s.detail ? ' - ' + s.detail : ''); color = '#facc15';
    }

    el.textContent = text;
    el.style.color = color;
    el.title = (s && s.detail) || '';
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
        const jobId = newJobId();

        // Show terminal for all commands (loop or manual). 
        // `silent` only suppresses the toast, not the live terminal.
        if (!opts.hideTerminal) {
            showTerminal(jobId, cmd);
        }
        if (!opts.silent) {
            toast("Running: " + cmd);
        }

        try {
            const { data } = await postRun(cmd, cwd, jobId);
            return data;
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




// --- PHASE 2: PROMETHEUS.md ---
const PROMETHEUS_MD_PATH = 'PROMETHEUS.md';

import { formatPrometheusMd, parsePrometheusMd } from './prometheus-md.js';
async function savePrometheusMd() {
    if (!getProjectDirHandle()) return false; // Don't prompt for folder permission in the background
    const state = getCurrentState();
    const content = formatPrometheusMd(state);
    try {
        await writeFileByPath(PROMETHEUS_MD_PATH, content);
        console.log('[Prometheus] Saved PROMETHEUS.md');
        return true;
    } catch (e) {
        console.warn('[Prometheus] Failed to save PROMETHEUS.md:', e);
        return false;
    }
}

async function loadPrometheusMd() {
    if (!getProjectDirHandle()) return false; // Don't prompt for folder permission in the background
    try {
        const text = await readFileByPath(PROMETHEUS_MD_PATH);
        if (text) {
            const parsed = parsePrometheusMd(text);
            let filled = 0;
            for (const [key, val] of Object.entries(parsed)) {
                if (val) {
                    workspaceStore.setKey(key, val);
                    filled++;
                }
            }
            if (filled > 0) {
                ['project', 'decisions', 'gotchas', 'manifest', 'philosophy'].forEach(id => {
                    const el = $(id);
                    if (el && typeof autoGrow === 'function') autoGrow(el);
                });
                scheduleSave();
                toast(`📥 Loaded ${filled} memory field(s) from PROMETHEUS.md`);
            }
            return true;
        }
    } catch (e) {
        console.log('[Prometheus] No PROMETHEUS.md found or cannot read:', e.message);
        return false;
    }
}
// --- END PHASE 2 ---

// Bootstrap interview: capture AI-generated long-term memory
let lastMemorySig = '';
function applyInterviewMemory(parsed) {
    if (!parsed || !parsed.agentState || !parsed.agentState.memory) return false;

    const m = parsed.agentState.memory;
    // Loop mode parses the same reply twice (Parse handler + loop handler).
    const sig = JSON.stringify(m);
    if (sig === lastMemorySig) return false;
    lastMemorySig = sig;
    let filled = 0;
    
    // FIX: Use workspaceStore.setKey instead of DOM .value so the next prompt sees it
    if (m.project) { workspaceStore.setKey('project', m.project); filled++; }
    if (m.decisions) { workspaceStore.setKey('decisions', m.decisions); filled++; }
    if (m.gotchas) { workspaceStore.setKey('gotchas', m.gotchas); filled++; }
    if (m.manifest) { workspaceStore.setKey('manifest', m.manifest); filled++; }

    const stateVal = m.state || m.philosophy;
    if (stateVal) {
      workspaceStore.setKey('philosophy', stateVal);
      filled++;
    }

    if (filled > 0) {
        // Trigger auto-grow manually since setKey doesn't trigger DOM input events
        ['project', 'decisions', 'gotchas', 'manifest', 'philosophy'].forEach(id => {
            const el = $(id);
            if (el && typeof autoGrow === 'function') autoGrow(el);
        });
        scheduleSave();
        toast("🧠 Long-term memory updated (" + filled + " field" + (filled > 1 ? "s" : "") + ")");
        
        savePrometheusMd().then(ok => {
            if (!ok) toast('⚠️ Memory kept in Forge, but PROMETHEUS.md was NOT written (link the project folder).');
        });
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
    window.addEventListener('project-switched', async () => { 
        renderProjectSelect(); 
        requestDock(false);
        await restoreDirectoryHandle(); // folder handle belongs to the workspace
        await loadPrometheusMd(); // PHASE 2: Load new project's memory
    });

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
    bindElement('projectPath', 'projectPath');

    // Load the state into the store (which populates the DOM and awaits IDB)
    await loadCurrentStateToUI();
    await restoreDirectoryHandle();
    // PHASE 2: Override store with disk file if it exists
    await loadPrometheusMd(); 

    populateTemplateSelect();

    for (const id of stateFields) {
        const el = $(id);
        if (!el) continue;
        el.addEventListener("input", scheduleSave);
        el.addEventListener("change", scheduleSave);
    }


        $("loadMdBtn").addEventListener("click", async () => {
        if (!await ensureProjectDir()) return; // Prompt for folder if not selected
        await loadPrometheusMd();
    });
    $("saveMdBtn").addEventListener("click", async () => {
        if (!await ensureProjectDir()) return; // Prompt for folder if not selected
        const ok = await savePrometheusMd();
        if (ok) toast("📤 Saved memory to PROMETHEUS.md");
        else toast("Failed to save PROMETHEUS.md");
    });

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

        $("deleteProjectBtn").addEventListener("click", async () => {
        const data = getGlobalData();
        const current = data.currentProject;
        if (Object.keys(data.projects).length <= 1) {
            alert("Cannot delete last project.");
            return;
        }
        if (confirm(`Delete "${current}"?`)) {
            await deleteProject(current);   // fires 'project-switched': dropdown, dock and folder refresh there
            toast(`Deleted ${current}`);
        }
    });

    $("saveNow").addEventListener("click", () => {
        scheduleSave();
        toast("Saved");
    });

    $("starterBtn").addEventListener("click", () => {
        if (confirm("Load starter?")) loadStarter();
    });

    $("exportBtn").addEventListener("click", async () => {
        const data = JSON.parse(JSON.stringify(getGlobalData()));
        for (const name of Object.keys(data.projects)) {
            await loadLargeFieldsFromIDB(name, data.projects[name]);   // hydrate from IndexedDB
        }
        const live = getCurrentState();                                 // current project: live values
        for (const f of ['aiResponse', 'sessionLog', 'currentCode']) {
            data.projects[data.currentProject][f] = live[f] || '';
        }
        downloadText("cockpit-backup.json", JSON.stringify(data, null, 2));
        toast("Exported");
    });

    $("importFile").addEventListener("change", async (e) => {
        const file = e.target.files[0];
        if (!file) return;

        try {
            const imported = JSON.parse(await file.text());
            if (imported.projects && typeof imported.projects === 'object' && Object.keys(imported.projects).length) {
                if (!imported.projects[imported.currentProject]) {
                    imported.currentProject = Object.keys(imported.projects)[0];
                }
                for (const [name, proj] of Object.entries(imported.projects)) {
                    await saveLargeFieldsToIDB(name, proj);   // large fields live in IndexedDB
                }
                setGlobalData(imported);
                saveGlobal(imported);
                await loadCurrentStateToUI();
                window.dispatchEvent(new CustomEvent('project-switched', { detail: imported.currentProject }));
                toast("Imported");
            }
        } catch (err) {
            alert("Invalid backup.");
        }

        e.target.value = "";
    });

    $("clearBtn").addEventListener("click", async () => {
        if (confirm("Clear ALL data?")) {
            await clearAllLargeFieldsIDB();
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
            const tools = await fetchTools();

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
                        const result = await executeTool(toolName, args);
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

    // Tools and plugin UIs need the token, so load them once the bridge accepts it.
    let pluginsLoaded = false;
    window.addEventListener('bridge-authenticated', () => {
        if (pluginsLoaded) return;
        pluginsLoaded = true;
        loadPlugins();
    });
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
        const curTemplate = workspaceStore.get().template;
        const isMemoryTurn = curTemplate === 'compact' || curTemplate === 'agent_intake';
        if (loopState.enabled && loopState.autoCompact && !loopState.pendingCompact && !isMemoryTurn) {
            loopState.pendingCompact = true;
            workspaceStore.setKey('template', 'compact');
            updateLoopStatus("Compacting memory...");
            const prompt = await buildPrompt();
            const sent = await sendPrompt(prompt, { waitMs: 20000 });
            if (!sent) {
                loopState.pendingCompact = false;
                workspaceStore.setKey('template', 'agent_start');
                stopLoop("⚠️ Could not send the memory-compact prompt. Loop stopped.");
            }
            return;
        } else {
            loopState.pendingCompact = false;
            workspaceStore.setKey('template', 'agent_start');
            stopLoop("✅ AI reports DONE. Task complete!");
            return;
        }
    }
    if (aiStatus.indexOf("BLOCKED") !== -1) {
        stopLoop("🛑 AI reports BLOCKED. Respond manually.");
        return;
    }
    // NEED_INFO means "I need an ANSWER from the human". If the AI used it while only
    // asking for files or tools, fall through so those requests are handled below.
    const hasQuestions = !!(parsed.questions && parsed.questions.trim());
    if (aiStatus.indexOf("NEED_INFO") !== -1 && hasQuestions) {
        // Files requested alongside questions travel with the answer report.
        if (parsed.readFiles && parsed.readFiles.length) await loadRequestedFiles(parsed.readFiles);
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
            let msg = $("reportOutput").value;
            // One step at a time: tell the AI if it also asked for actions we did not run.
            const skipped = parsed.files.length || parsed.patches.length || parsed.commands.length ||
                (parsed.agentState && parsed.agentState.tool_calls && parsed.agentState.tool_calls.length);
            if (skipped) {
                msg += "\n\nNOTE: This response also contained files/patches/commands/tool_calls. " +
                    "They were NOT executed because you requested files first. Re-issue them in your next response if still needed.";
            }
            const sent = await buildAndSendReport(loadResult?.status || "failed", msg);
            if (sent) updateLoopStatus("File-read report sent. Waiting for AI...");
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

        // Diagnostic: make it obvious when the gate is or isn't taken.
    console.log('[Prometheus] Approval check:', {
      enabled: loopState.enabled,
      autoExecute: loopState.autoExecute,
      requireApproval: loopState.requireApproval,
      aiStatus,
      hasQuestions,
      files: (parsed.files || []).length,
      patches: (parsed.patches || []).length,
      commands: (parsed.commands || []).length,
      toolCalls: (parsed.agentState && parsed.agentState.tool_calls ? parsed.agentState.tool_calls.length : 0),
      hasGateEl: !!document.getElementById('loopApprovalGate')
    });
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
        if (Array.isArray(d.docks)) {
            dockStates.clear();
            for (const ds of d.docks) if (ds.tabId != null) dockStates.set(ds.tabId, ds);
        }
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
            if (d.tabId != null) freshSessionTabs.delete(d.tabId);   // the chat is no longer new
            // The prompt that just went out included whatever was in CURRENT
            // CODE / DATA at build time. If that included an auto-loaded
            // REQUESTED FILES block, the file contents are now in the AI's
            // conversation history — keeping them in CURRENT CODE would
            // re-send the same data on every subsequent prompt. Clear the
            // block now; user-pasted code outside the markers is untouched.
            clearRequestedFilesBlock();
        } else {
            setTransport('Transport: ' + (d.error || 'send failed'), '#f87171');
            toast('Send failed: ' + (d.error || 'unknown'));
            if (!d.requestId || d.requestId === pendingRequestId) pendingRequestId = null;
            if (loopState.enabled) stopLoop('⚠️ Send failed: ' + (d.error || 'unknown') + '. Loop stopped.');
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

        const allowedStatuses = ["complete", "partial", "failed", "length-limit"];
        lastCaptureStatus = allowedStatuses.includes(d.captureStatus)
            ? d.captureStatus
            : "unknown";

        // Length limit is an automatic recovery path, not a normal capture.
        // Handle it before the "requires review" toast logic so the user
        // doesn't see a scary "capture failed" message.
        if (lastCaptureStatus === 'length-limit') {
            pendingRequestId = null;
            handleLengthLimitCapture(d);
            return;
        }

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
        // Clean completion means the length-limit trouble is behind us.
        lengthLimitConsecutive = 0;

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
        if (d.removed) {
            dockStates.delete(d.tabId);
            freshSessionTabs.delete(d.tabId);
        } else if (d.tabId != null) {
            dockStates.set(d.tabId, {
                stage: d.stage, detail: d.detail, provider: d.provider,
                project: d.project, tabId: d.tabId
            });
        }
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

    if (d.action === 'SESSION_INFO') {
        console.log('[Prometheus] Session probe:', d);
        if (d.newSession) {
            freshSessionTabs.add(d.tabId);
            if (d.tabId === selectedTabId) loadPrometheusMd();   // disk -> store, before the next prompt
        } else {
            freshSessionTabs.delete(d.tabId);
        }
    }

    if (d.action === 'DOCK_RESULT') {
        if (!d.ok && d.error) toast('Dock: ' + d.error);
    }

    if (d.action === 'NEW_CHAT_RESULT') {
        if (!d.ok) {
            // Keep the recovery prompt so you can open a new chat by hand and press Send.
            $("promptOut").value = buildLengthLimitReloadPrompt(pendingThinkingTail, pendingPartialAnswer);
            toast('Could not start a new chat: ' + (d.error || 'unknown') +
                '. The resume prompt is in the prompt box: open a new chat in the AI tab, then click Send.');
            setTransport('Transport: new chat failed', '#f87171');
            lengthLimitConsecutive = 0;
            pendingThinkingTail = null;
            pendingPartialAnswer = null;
            return;
        }
        finishLengthLimitReload().catch(err => {
            console.error('[Prometheus] Length-limit resume failed:', err);
            toast('Length-limit resume failed: ' + err.message);
            setTransport('Transport: reload resume failed', '#f87171');
            lengthLimitConsecutive = 0;
            pendingThinkingTail = null;
        });
    }
});

// ---------- Length-limit auto-recovery ----------
// When DeepSeek's context limit is hit mid-response, we reload the tab and
// send a resume prompt that includes the last ~2.5KB of the AI's thinking.
// After two consecutive length-limit hits for the same task we stop and warn
// the user — this is a signal that the task is bigger than DeepSeek's
// context window and should be split.
const LENGTH_LIMIT_MAX_CONSECUTIVE = 2;
let lengthLimitConsecutive = 0;
let pendingThinkingTail = null;
let pendingPartialAnswer = null;

// Resend the ORIGINAL prompt (project memory, task, session log, tools, output
// contract) in the new chat, plus a recovery block with what the previous
// chat had produced. Falls back to the old minimal prompt if no prompt was sent.
function buildLengthLimitReloadPrompt(thinkingTail, partialAnswer) {
    const original = lastSentPrompt || ($("promptOut") ? $("promptOut").value : '');
    // If the stored prompt is itself a recovery prompt, keep only the original part.
    const base = original.split('\n=== INTERRUPTED SESSION RECOVERY ===')[0];

    const thinking = thinkingTail && thinkingTail.trim()
        ? thinkingTail.trim()
        : '(not available)';
    const partial = partialAnswer && partialAnswer.trim()
        ? partialAnswer.trim()
        : '(nothing was visible)';

    return [
        base,
        '',
        '=== INTERRUPTED SESSION RECOVERY ===',
        'The request above was already being answered in a PREVIOUS chat. That chat hit the maximum chat length and was cut off. This is a NEW chat.',
        'Nothing from the interrupted answer was executed or applied. Do not ask for context you already have.',
        '',
        '----- PARTIAL ANSWER ALREADY WRITTEN (tail only, may stop mid-sentence) -----',
        partial,
        '----- END PARTIAL ANSWER -----',
        '',
        '----- LAST PART OF YOUR PREVIOUS THINKING -----',
        thinking,
        '----- END PREVIOUS THINKING -----',
        '',
        'WHAT TO DO NOW:',
        '1. Reuse the conclusions in the thinking above. Do not re-explore alternatives.',
        '2. Commit to one solution and produce the COMPLETE final answer in the required AGENT OUTPUT FORMAT, including the full MACHINE BLOCK.',
        '3. Keep thinking short. The budget is for the deliverable.',
        ''
    ].join('\n');
}


function handleLengthLimitCapture(d) {
    if (lengthLimitConsecutive >= LENGTH_LIMIT_MAX_CONSECUTIVE) {
        toast(`🚨 DeepSeek hit its length limit ${lengthLimitConsecutive + 1}× in a row. Task may be too large; consider splitting it into smaller steps.`);
        setTransport('Transport: length limit hit ' + (lengthLimitConsecutive + 1) + '× in a row', '#f87171');
        lengthLimitConsecutive = 0;
        return;
    }

    lengthLimitConsecutive++;
    pendingPartialAnswer = (typeof d.partialAnswer === 'string' && d.partialAnswer.trim()) || null;
    pendingThinkingTail = (typeof d.thinkingTail === 'string' && d.thinkingTail.trim()) || null;

    toast(`DeepSeek hit length limit. Reloading and resuming with thinking context (attempt ${lengthLimitConsecutive}/${LENGTH_LIMIT_MAX_CONSECUTIVE})…`);
    setTransport('Transport: starting a new chat after length limit…', '#facc15');

    window.postMessage({ type: 'FROM_COCKPIT', action: 'NEW_CHAT' }, '*');
}

async function finishLengthLimitReload() {
    // Give the page a moment to finish any post-load setup (React hydration,
    // login state re-check, etc.) before we try to type into the composer.
    await sleep(2000);

    const prompt = buildLengthLimitReloadPrompt(pendingThinkingTail, pendingPartialAnswer);
    pendingThinkingTail = null;
    pendingPartialAnswer = null;

    $("promptOut").value = prompt;
    pendingRequestId = 'forge_ll_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    lastCaptureStatus = 'unknown';

    setTransport('Transport: sending resume prompt…', '#facc15');
    await sendPromptGuarded(prompt, { waitMs: 20000, remember: false });
}
// ---------- End length-limit recovery ----------

// The ONE place that sends a prompt to the target agent. Used by the Send
// button, by loop.js (via transport.js) and by length-limit recovery, so the
// session check, dock guard and requestId correlation always apply.
// opts.waitMs: how long to wait for the session to become sendable.
// opts.remember: false for recovery prompts, so lastSentPrompt stays the original.
let lastSentPrompt = '';

async function sendPromptGuarded(promptText, opts = {}) {
    const deadline = Date.now() + (opts.waitMs || 0);
    while (!isSendable(sessionStatus.state) && Date.now() < deadline) await sleep(500);

    if (!isSendable(sessionStatus.state)) {
        toast('Session not ready: ' + (sessionStatus.reason || sessionStatus.state));
        return false;
    }
    if (selectedTabId == null) {
        toast('No target AI tab selected. Open a chat tab and click Refresh.');
        return false;
    }
    if (selectedDock()) {
        const ready = await ensureDockReady();
        if (!ready) {
            toast('Dock failed to sync project. Check the AI tab.');
            return false;
        }
    }

    if (opts.remember !== false) lastSentPrompt = promptText;
    let outgoing = promptText;
    if (freshSessionTabs.has(selectedTabId) &&
        !outgoing.includes('=== NEW CHAT ===') &&
        !outgoing.includes('=== INTERRUPTED SESSION RECOVERY ===')) {
        outgoing = newChatNotice() + outgoing;
    }
    pendingRequestId = 'forge_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    lastCaptureStatus = "unknown";

    setTransport('Transport: sending…', '#facc15');
    window.postMessage({
        type: 'FROM_COCKPIT',
        action: 'SEND_PROMPT',
        prompt: outgoing,
        requestId: pendingRequestId
    }, '*');
    return true;
}
setPromptSender(sendPromptGuarded);

$("sendToChatBtn").addEventListener("click", async () => {
    // Send uses promptOut as-is. If it is empty, build from current state.
    let promptText = $("promptOut").value;
    if (!promptText) promptText = await buildPrompt();
    await sendPromptGuarded(promptText);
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
        tabId: selectedTabId,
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
    const target = selectedTabId;
    const ds = dockStates.get(target);
    if (ds && (ds.stage !== 'ready' || ds.project !== currentProject)) {
        window.postMessage({
            type: 'FROM_COCKPIT',
            action: 'DOCK_ENSURE_AND_SYNC',
            tabId: target,
            projectName: currentProject,
            force: true
        }, '*');

        // Wait up to 20 seconds for it to become ready AND match the project
        for (let i = 0; i < 40; i++) {
            await sleep(500);
            const cur = dockStates.get(target);
            if (cur && cur.stage === 'ready' && cur.project === currentProject) return true;
            if (cur && cur.stage === 'failed') return false;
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