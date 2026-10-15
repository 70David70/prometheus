import { $, toast, copyText, downloadText, autoGrow, sleep, setTransport, updateLoopStatus } from './dom.js';
import {
  stateFields, defaultProjectState,
  getGlobalData, setGlobalData, clearAllData, saveGlobal,
  migrateAndLoadGlobal, getCurrentState, updateCurrentStateFromUI,
  loadCurrentStateToUI, scheduleSave, switchProject, loadStarter
} from './state.js';
import { buildPrompt, populateTemplateSelect } from './prompts.js';
import { parseAgentResponse } from './parser.js';
import {
  bridgeSettings, loadSettings, saveSettings, bridgeHeaders,
  checkBridgeConnection, executeCommand, findProjectPath,
  fetchFileContent, loadRequestedFiles, loadProjectTree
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

    // --- PLUGIN API v2 ---
window.CockpitAPI = {
    version: "2.0.0",
    _plugins: {},
    _listeners: {
    'promptBuilt': [], 'commandExecuted': [], 'responseParsed': [],
    'fileWritten': [], 'patchApplied': [], 'pluginLoaded': [], 'projectSwitched': []
    },
    _templates: {},
    
    on: function(event, cb) {
    if (!this._listeners[event]) this._listeners[event] = [];
    this._listeners[event].push(cb);
    },
    emit: function(event, data) {
    if (this._listeners[event]) {
        this._listeners[event].forEach(cb => {
        try { cb(data); } catch(e) { this.log('core', `Listener error on ${event}: ${e.message}`); }
        });
    }
    },
    
    log: function(pluginId, msg) {
    const con = $("pluginConsole");
    if (con) {
        const time = new Date().toLocaleTimeString();
        con.textContent += `\n[${time}] [${pluginId}] ${msg}`;
        con.scrollTop = con.scrollHeight;
    }
    },

    registerPlugin: function(def) {
    this._plugins[def.id] = def;
    this.log('core', `Registered plugin: ${def.name} v${def.version}`);
    if (def.onLoad) {
        try { def.onLoad(this); } catch(e) { this.log(def.id, `onLoad failed: ${e.message}`); }
    }
    this.emit('pluginLoaded', def);
    },

    registerTemplate: function(id, label, buildFn) {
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

    getTemplate: function(id) { return this._templates[id]; },

    // Actions
    getField: function(id) { const el = $(id); return el ? el.value : ""; },
    setField: function(id, val) { 
    const el = $(id); 
    if (el) { 
        el.value = val; 
        if (typeof autoGrow === 'function') autoGrow(el);
        scheduleSave();
    } 
    },
    
    runCommand: async function(cmd, opts = {}) {
    const cwd = opts.cwd || $("projectPath").value;
    try {
        const res = await fetch(bridgeSettings.url + "/run", {
        method: "POST",
        headers: bridgeHeaders(),
        body: JSON.stringify({ command: cmd, cwd: cwd })
        });
        return await res.json();
    } catch (e) {
        return { code: -1, error: e.message, stdout: '', stderr: '' };
    }
    },

    readFile: async function(path, cwd) {
        return await fetchFileContent(path, cwd || $("projectPath").value);
    },

    toast: toast,
    getState: () => getGlobalData(),
    getSettings: () => ({ ...bridgeSettings, token: '***REDACTED***' }), // Security: hide token from plugins
    
    getPluginSettings: function(id) {
    try {
        const raw = localStorage.getItem(`cockpit-plugin-${id}`);
        return raw ? JSON.parse(raw) : {};
    } catch(e) { return {}; }
    },
    setPluginSettings: function(id, obj) {
    try { localStorage.setItem(`cockpit-plugin-${id}`, JSON.stringify(obj)); } catch(e) {}
    }
};
// -------------------------------------------------------------------




// Bootstrap interview: capture AI-generated long-term memory
function applyInterviewMemory(parsed) {
    if (!parsed || !parsed.agentState || !parsed.agentState.memory) return false;
    const m = parsed.agentState.memory;
    let filled = 0;
    if (m.project)   { $("project").value = m.project;     autoGrow($("project"));   filled++; }
    if (m.decisions) { $("decisions").value = m.decisions; autoGrow($("decisions")); filled++; }
    if (m.gotchas)   { $("gotchas").value = m.gotchas;     autoGrow($("gotchas"));   filled++; }
    if (m.manifest)  { $("manifest").value = m.manifest;   autoGrow($("manifest"));  filled++; }
    if (filled > 0) {
    scheduleSave();
    toast("🧠 Long-term memory updated (" + filled + " field" + (filled > 1 ? "s" : "") + ")");
    }
    return filled > 0;
}

function renderChecklist(parsed) {
    const container = $("checklist");
    container.innerHTML = "";

    const hasContent =
    parsed.status || parsed.summary || parsed.plan ||
    parsed.manualActions || parsed.verification || parsed.questions ||
    parsed.files.length || parsed.commands.length || parsed.patches.length ||
    (parsed.readFiles && parsed.readFiles.length);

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




function init() {
    setGlobalData(migrateAndLoadGlobal());
    loadCurrentStateToUI();
    populateTemplateSelect();

    for (const id of stateFields) {
    const el = $(id);
    if (!el) continue;
    el.addEventListener("input", scheduleSave);
    el.addEventListener("change", scheduleSave);
    }

    $("projectSelect").addEventListener("change", (e) => {
    switchProject(e.target.value);
    toast(`Switched to ${e.target.value}`);
    });

    $("addProjectBtn").addEventListener("click", () => {
    const name = prompt("Enter new project workspace name:");
    if (name && name.trim()) {
        const trimmed = name.trim();
        if (getGlobalData().projects[trimmed]) {
            alert("Project exists.");
            return;
        }
        getGlobalData().projects[trimmed] = { ...defaultProjectState };
        switchProject(trimmed);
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

    $("buildBtn").addEventListener("click", () => {
    $("promptOut").value = buildPrompt();
    toast("Prompt built");
    });

    $("copyPromptBtn").addEventListener("click", () => {
    const text = $("promptOut").value || buildPrompt();
    $("promptOut").value = text;
    copyText(text);
    });

    $("parseBtn").addEventListener("click", async () => {
    const parsed = parseAgentResponse($("aiResponse").value);
    lastParsed = parsed;
    renderChecklist(parsed);
    applyInterviewMemory(parsed);
    toast("Parsed");
    // Phase 7.5: auto-load any files the AI requested
    if (parsed.readFiles && parsed.readFiles.length) {
        await loadRequestedFiles(parsed.readFiles);
    }
    // Feed into loop if armed
    if (loopState.enabled && loopState.autoParse) {
        await handleResponseReceived();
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
        async function loadPlugins() {
    try {
        const res = await fetch(bridgeSettings.url + "/plugins", { headers: bridgeHeaders() });
        const data = await res.json();
        if (!data.plugins || !data.plugins.length) {
        $("pluginCount").textContent = "(0 loaded)";
        return;
        }
        
        let loaded = 0;
        for (const file of data.plugins) {
        try {
            const codeRes = await fetch(bridgeSettings.url + "/plugin/" + file, { headers: bridgeHeaders() });
            const code = await codeRes.text();
            // Sandboxed execution
            const fn = new Function('CockpitAPI', '$', code);
            fn(window.CockpitAPI, $);
            loaded++;
        } catch (e) {
            window.CockpitAPI.log('core', `Failed to load ${file}: ${e.message}`);
        }
        }
        $("pluginCount").textContent = `(${loaded} loaded)`;
        
        const list = $("pluginList");
        list.innerHTML = "";
        Object.values(window.CockpitAPI._plugins).forEach(p => {
        const div = document.createElement("div");
        div.style.cssText = "background: #071021; padding: 8px 12px; border-radius: 6px; border: 1px solid #28406b; font-size: 13px;";
        div.innerHTML = `<strong>${p.name}</strong> <span class="hint">v${p.version}</span>`;
        list.appendChild(div);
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
        // A Q&A turn (e.g. the bootstrap interview). Stay armed so the loop
        // resumes automatically once you answer in the chat tab.
        updateLoopStatus("AI is asking questions — answer in the chat; loop stays armed.");
        toast("Answer the AI's questions in the chat tab.");
        return;
      }

      if (parsed.readFiles && parsed.readFiles.length) {
        updateLoopStatus("Loading requested files...");
        await loadRequestedFiles(parsed.readFiles);
        if (loopState.autoReport) {
          const msg = $("reportOutput").value;
          buildAndSendReport("success", msg);
          updateLoopStatus("Files sent back. Waiting for AI...");
        }
        return;
      }

      const hasActions = (parsed.files && parsed.files.length) ||
                         (parsed.patches && parsed.patches.length) ||
                         (parsed.commands && parsed.commands.length);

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
    setTransport('Transport: extension v' + d.version + ' attached', '#4ade80');
    pingTransport();
    }

    if (d.action === 'PING_RESULT') {
    if (!d.ok) { setTransport('Transport: ' + (d.error || 'error'), '#f87171'); return; }
    if (d.aiTabs > 0) setTransport('Transport: ready (' + d.aiTabs + ' AI tab' + (d.aiTabs > 1 ? 's' : '') + ')', '#4ade80');
    else setTransport('Transport: no AI tab open', '#facc15');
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

    if (d.action === 'RECEIVE_RESPONSE') {
    $("aiResponse").value = d.text;
    setTransport('Transport: response captured', '#4ade80');
    $("aiResponse").scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (loopState.enabled && loopState.autoParse) {
        handleResponseReceived();
    } else {
        toast('AI response captured. Click Parse response.');
    }
    }
});

$("sendToChatBtn").addEventListener("click", () => {
    const promptText = $("promptOut").value || buildPrompt();
    $("promptOut").value = promptText;
    setTransport('Transport: sending…', '#facc15');
    window.postMessage({ type: 'FROM_COCKPIT', action: 'SEND_PROMPT', prompt: promptText }, '*');
});

setTimeout(() => {
    const el = $("transportStatus");
    if (el && /checking/.test(el.textContent)) {
    setTransport('Transport: extension not attached — enable "Allow access to file URLs"', '#f87171');
    }
}, 1500);

setInterval(pingTransport, 15000);
init();
window.loopState = loopState;