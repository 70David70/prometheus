// forge/js/agent/bridge.js
// Bridge communication: settings persistence, health checks, command execution,
// path discovery, project tree loading, and file read API calls.
// NOTE: SETTINGS_KEY is a legacy identifier and must NOT be renamed.

import { $, toast, askUser } from '../ui/dom.js';
import { scheduleSave } from '../core/state.js';
import { workspaceStore } from '../core/store.js';
import { getAdditionalDirs, isReadAllowed, getReadAccessDirs, getPermissionMode } from '../core/permissions.js';
import { isAbsolutePath, normalizePath, stripTrailingSlash, pathInside } from '../core/paths.js';
import { askOutsidePermission } from '../ui/consent.js';
import { getProjectPath } from '../core/project.js';
import { TOKEN_PATH_HINT } from '../core/brand.js';

const SETTINGS_KEY = "qwen-cockpit-settings";

export const bridgeSettings = { url: "http://127.0.0.1:4321", token: "" };
let eventSource = null;

// Smart file reading is injected by context/index.js (keeps this file free of context logic).
let fileReader = null;
let fileLimits = () => ({ maxFiles: 12, totalChars: 300000 });
export function setFileReader(fn, getLimits) { fileReader = fn; if (getLimits) fileLimits = getLimits; }

// ---------- Live Terminal ----------
let activeJobId = null;

export function showTerminal(jobId, command) {
    activeJobId = jobId;
    const panel = $("liveTerminal");
    if (typeof window.showWorkspaceTerminal === 'function') window.showWorkspaceTerminal(command);
    const cmdEl = $("terminalCommand");
    const outEl = $("terminalOutput");
    if (!panel || !cmdEl || !outEl) return;

    cmdEl.textContent = "$ " + command;
    outEl.textContent = "";
    panel.style.display = "block";
}

export function appendToTerminal(jobId, stream, chunk) {
    if (jobId !== activeJobId) return;
    chunk = String(chunk).replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]|\x1b\][^\x07]*(?:\x07|\x1b\\)|\x1b[@-_]/g, '');
    if (!chunk) return;
    const outEl = $("terminalOutput");
    if (typeof window.appendWorkspaceTerminal === 'function') window.appendWorkspaceTerminal(stream, chunk);
    if (!outEl) return;

    const span = document.createElement("span");
    span.className = stream; // 'stdout' or 'stderr'
    span.textContent = chunk;
    outEl.appendChild(span);
    while (outEl.childNodes.length > 3000) outEl.removeChild(outEl.firstChild);

    // Auto-scroll to bottom
    outEl.scrollTop = outEl.scrollHeight;
}

export function finalizeTerminal(jobId, code) {
    if (jobId !== activeJobId) return;

    const outEl = $("terminalOutput");

    if (typeof window.appendWorkspaceTerminal === 'function') {
        const stream = code === 0 ? 'stdout' : 'stderr';
        window.appendWorkspaceTerminal(
            stream,
            `\n\n[Process exited with code ${code}]\n`
        );
    }

    if (outEl) {
        const exitLine = document.createElement("span");
        exitLine.style.color = code === 0 ? "#4ade80" : "#f87171";
        exitLine.textContent = "\n\n[Process exited with code " + code + "]";
        outEl.appendChild(exitLine);
        outEl.scrollTop = outEl.scrollHeight;
    }

    // The process has finished; it is no longer interruptible.
    activeJobId = null;

    // Keep terminal visible until the next command runs or user closes it.
}

function rejectTerminalStart(jobId, message) {
    if (jobId !== activeJobId) return;

    appendToTerminal(
        jobId,
        "stderr",
        `\n[Command rejected before execution: ${message}]\n`
    );

    activeJobId = null;
}

export function hideTerminal() {
    const panel = $("liveTerminal");
    if (panel) panel.style.display = "none";
    activeJobId = null;
}

export function interruptActiveCommand() {
    if (!activeJobId) {
        toast("No active command to interrupt.");
        return;
    }
    interruptCommand(activeJobId);
}

export async function interruptCommand(jobId) {
    try {
        const res = await fetch(bridgeSettings.url + "/run/" + encodeURIComponent(jobId) + "/signal", {
            method: "POST",
            headers: bridgeHeaders(),
            body: JSON.stringify({ signal: "SIGINT" })
        });
        if (res.ok) {
            toast("Sent Ctrl+C (SIGINT) to process.");
            if (typeof window.appendWorkspaceTerminal === 'function') {
                window.appendWorkspaceTerminal('stderr', '\n[Prometheus: Sent SIGINT (Ctrl+C)]\n');
            }
            // Also append to legacy terminal
            const outEl = $("terminalOutput");
            if (outEl) {
                const span = document.createElement("span");
                span.className = "stderr";
                span.textContent = "\n[Prometheus: Sent SIGINT (Ctrl+C)]\n";
                outEl.appendChild(span);
                outEl.scrollTop = outEl.scrollHeight;
            }
        } else {
            const data = await res.json().catch(() => ({}));
            const msg = data.error || ("HTTP " + res.status);
            if (/not found|already finished/i.test(msg)) {
                toast("Process already finished.");
            } else {
                toast("Interrupt failed: " + msg);
            }
        }
    } catch (e) {
        toast("Interrupt failed: " + e.message);
    }
}

let sseKey = '';
let authedKey = '';
let authedAt = 0;
const authKey = () => bridgeSettings.url + '|' + bridgeSettings.token;

export function connectBridgeEvents() {
    if (!bridgeSettings.url || !bridgeSettings.token) return;

    // Keep the live stream when nothing changed.
    const key = bridgeSettings.url + '|' + bridgeSettings.token;
    if (eventSource && sseKey === key && eventSource.readyState !== EventSource.CLOSED) return;

    if (eventSource) {
        eventSource.close();
        eventSource = null;
    }
    sseKey = key;

    const url = `${bridgeSettings.url}/events?token=${encodeURIComponent(bridgeSettings.token)}`;
    eventSource = new EventSource(url);

    eventSource.addEventListener('connected', () => {
        console.log('[Prometheus SSE] Connected to bridge push spine');
    });

    // --- LIVE COMMAND STREAMING ---
    eventSource.addEventListener('command_output', (e) => {
        try {
            const data = JSON.parse(e.data);
            appendToTerminal(data.jobId, data.stream, data.chunk);
        } catch (err) { /* ignore parse errors */ }
    });

    eventSource.addEventListener('command_complete', (e) => {
        try {
            const data = JSON.parse(e.data);
            finalizeTerminal(data.jobId, data.code);
        } catch (err) { /* ignore parse errors */ }
    });
    // --------------------------------

    eventSource.onerror = () => {
        console.warn('[Prometheus SSE] Connection dropped. Auto-reconnecting...');
    };
}

export function loadSettings() {
    try {
        const raw = localStorage.getItem(SETTINGS_KEY);
        if (raw) Object.assign(bridgeSettings, JSON.parse(raw));
    } catch (e) { }
    if ($("bridgeUrl")) $("bridgeUrl").value = bridgeSettings.url;
    if ($("bridgeToken")) $("bridgeToken").value = bridgeSettings.token;
}

export function saveSettings() {
    bridgeSettings.url = ($("bridgeUrl").value || "http://127.0.0.1:4321").trim().replace(/\/+$/, "");
    bridgeSettings.token = ($("bridgeToken").value || "").trim();
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(bridgeSettings)); } catch (e) { }
}

export function bridgeHeaders() {
    return { "Content-Type": "application/json", "X-Bridge-Token": bridgeSettings.token };
}

export function newJobId() {
    return 'job_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
}

// POST /run. Returns { res, data } so callers can inspect the HTTP status.
// HTR-04: per-project command timeout (Settings → Automation), default 120 s.
const RUN_TIMEOUT_KEY = 'prometheus-run-timeout';
export function getRunTimeout() {
try {
const map = JSON.parse(localStorage.getItem(RUN_TIMEOUT_KEY) || '{}') || {};
const v = Number(map[getProjectPath()]);
if (Number.isFinite(v) && v >= 1000 && v <= 600000) return v;
} catch (e) { }
return 120000;
}
export function setRunTimeout(ms) {
const v = Math.min(Math.max(Math.round(Number(ms) || 120000), 1000), 600000);
let map = {};
try { map = JSON.parse(localStorage.getItem(RUN_TIMEOUT_KEY) || '{}') || {}; } catch (e) { }
map[getProjectPath()] = v;
try { localStorage.setItem(RUN_TIMEOUT_KEY, JSON.stringify(map)); } catch (e) { }
return v;
}
export async function postRun(command, cwd, jobId, opts) {
const o = opts || {};
const body = { command: command, cwd: cwd, jobId: jobId, additionalDirectories: getAdditionalDirs(), timeoutMs: o.timeoutMs || getRunTimeout() };
if (o.rmRootConsent === true) body.rmRootConsent = true;   // HTR-03: only lifts the project-root ask, never a hard block
const res = await fetch(bridgeSettings.url + "/run", {
method: "POST",
headers: bridgeHeaders(),
body: JSON.stringify(body)
});
const data = await res.json();
return { res, data };
}
// HTR-04: argv run. Arguments never meet the shell character filter.
export async function postRunBinary(argv, workdir, jobId, opts) {
const o = opts || {};
const body = {
argv: argv, workdir: workdir || '.', cwd: getProjectPath(), jobId: jobId,
additionalDirectories: getAdditionalDirs(), timeoutMs: o.timeoutMs || getRunTimeout()
};
const res = await fetch(bridgeSettings.url + "/run", {
method: "POST",
headers: bridgeHeaders(),
body: JSON.stringify(body)
});
const data = await res.json();
return { res, data };
}

export async function fetchTools() {
    const res = await fetch(bridgeSettings.url + "/api/tools", { headers: bridgeHeaders() });
    if (!res.ok) throw new Error("Tools request failed (HTTP " + res.status + ")");
    const data = await res.json();
    return data.tools || [];
}

export async function executeTool(name, args) {
    const res = await fetch(bridgeSettings.url + "/api/tools/" + encodeURIComponent(name) + "/execute", {
        method: "POST",
        headers: bridgeHeaders(),
        body: JSON.stringify(args || {})
    });
    return await res.json();
}

export async function checkBridgeConnection(quiet, force) {
    const el = $("bridgeStatus");

    // Read the latest values from the Forge settings fields.
    saveSettings();

    // Quiet callers (every send, every command) reuse a recent success.
    if (quiet && !force && authedKey === authKey() && Date.now() - authedAt < 15000) return true;

    try {
        // Health confirms that a server is responding, but not that
        // the supplied token is valid.
        const healthRes = await fetch(
            bridgeSettings.url + "/health"
        );

        if (!healthRes.ok) {
            throw new Error(
                `Bridge health check failed (HTTP ${healthRes.status}).`
            );
        }

        const health = await healthRes.json();

        if (health.tokenRequired && !bridgeSettings.token) {
            if (el) {
                el.textContent = "Bridge online, but a token is required.";
            }

            if (!quiet) toast("Enter your bridge token");
            return false;
        }

        // /info is protected by the bridge token gate.
        // A successful response proves that authentication works.
        const authRes = await fetch(
            bridgeSettings.url + "/info",
            { headers: bridgeHeaders() }
        );

        const authData = await authRes.json().catch(() => ({}));

        if (authRes.status === 401) {
            throw new Error(
                "Bridge rejected the token. Copy the current token " +
                "from " + TOKEN_PATH_HINT + " into Forge."
            );
        }

        if (!authRes.ok) {
            throw new Error(
                authData.error ||
                `Bridge authentication check failed (HTTP ${authRes.status}).`
            );
        }

        // Establish the persistent SSE push channel
        connectBridgeEvents();
        const firstAuth = authedKey !== authKey();
        authedKey = authKey();
        authedAt = Date.now();
        if (firstAuth) window.dispatchEvent(new Event('bridge-authenticated'));

        if (el) {
            el.textContent =
                "Connected (authenticated). Default cwd: " +
                (authData.cwd || health.cwd || "?");
        }

        if (!quiet) toast("Bridge authenticated successfully");
        return true;

    } catch (e) {
        if (eventSource) {
            eventSource.close();
            eventSource = null;
        }

        authedKey = '';
        authedAt = 0;
        const message = e?.message || "Unknown bridge error.";

        if (el) {
            el.textContent = /token/i.test(message)
                ? "Bridge online, but token was rejected."
                : "Bridge check failed: " + message;
        }

        if (!quiet) toast(message);
        return false;
    }
}

export async function executeCommand(command) {
    saveSettings();

    if (!(await checkBridgeConnection(true))) {
        alert("Bridge is offline or the token is missing.\n\nPrometheus starts the bridge by itself. Restart the app, then open Settings and click Test bridge. The token must match " + TOKEN_PATH_HINT);
        return;
    }

    const cwd = getProjectPath();
    const jobId = newJobId();

    if (!cwd) {
        toast('Pick the project folder first (sidebar: Open folder…). Without it the command would run inside Prometheus itself.');
        return;
    }

    // Show the live terminal
    showTerminal(jobId, command);
    toast("Running: " + command);

    try {
        const { res, data } = await postRun(command, cwd, jobId);

        if (res.status === 401) {
            rejectTerminalStart(jobId, "Bridge rejected the token.");

            alert("Bridge rejected the token.\n\nGet it with:\ncat " + TOKEN_PATH_HINT);
            return;
        }

        if (res.status === 403) {
            const reason = data.error || "not whitelisted";

            $("reportOutput").value =
                "COMMAND: " + command +
                "\nBLOCKED BY BRIDGE: " + reason;

            const r = document.querySelector(
                'input[name="stepStatus"][value="failed"]'
            );

            if (r) r.checked = true;

            toast("Blocked: " + reason);
            rejectTerminalStart(jobId, "Blocked by bridge: " + reason);
            return;
        }

        if (res.status === 400) {
            const reason = data.error || "bad request";

            $("reportOutput").value =
                "COMMAND: " + command +
                "\nBRIDGE ERROR: " + reason;

            const r2 = document.querySelector(
                'input[name="stepStatus"][value="failed"]'
            );

            if (r2) r2.checked = true;

            toast("Bridge error: " + reason);
            rejectTerminalStart(jobId, "Bridge error: " + reason);
            return;
        }

        // A screen-rewriting program was stopped on purpose. That is a VERIFIED
        // run, not a failure, and its report is capped at 500 characters.
        const isSuccess = data.interactive ? true : data.code === 0;
        const report = data.interactive
            ? String(data.brief || '').slice(0, 400)
            : "COMMAND: " + command +
              "\nWORKING DIR: " + (data.cwd || cwd || "(bridge default)") +
              "\nEXIT CODE: " + data.code +
              "\n\nSTDOUT:\n" + (data.stdout || "(empty)") +
              "\n\nSTDERR:\n" + (data.stderr || "(empty)");

        $("reportOutput").value = report;

        const radio = document.querySelector('input[name="stepStatus"][value="' + (isSuccess ? "success" : "failed") + '"]');
        if (radio) radio.checked = true;

        toast(data.interactive
            ? "Interactive program ran and was stopped automatically."
            : (isSuccess ? "Command succeeded!" : "Command failed (exit " + data.code + ")"));
        $("reportOutput").scrollIntoView({ behavior: "smooth", block: "center" });

        window.CockpitAPI.emit('commandExecuted', { command: command, cwd: cwd, result: data });
    } catch (err) {
        alert("Bridge request failed: " + err.message);
    }
}

export async function findProjectPath(dirNameGuess) {
    saveSettings();

    if (!(await checkBridgeConnection(true))) {
        alert("Bridge is offline. Start it first, then click Test Bridge.");
        return;
    }

    const guess = dirNameGuess || "";
    const name = await askUser("Search your home folder for a directory named:", guess);
    if (!name || !name.trim()) return;

    toast("Searching for " + name.trim() + " ...");

    try {
        const res = await fetch(
            bridgeSettings.url + "/find?name=" + encodeURIComponent(name.trim()),
            { headers: bridgeHeaders() }
        );
        const data = await res.json().catch(() => ({}));

        if (res.status === 401) {
            throw new Error(
                "Bridge rejected the token. Update Bridge token and click Test Bridge."
            );
        }

        if (!res.ok) {
            throw new Error(
                data.error || `Folder search failed (HTTP ${res.status}).`
            );
        }

        const matches = Array.isArray(data.matches) ? data.matches : [];

        if (!matches.length) {
            toast(
                `No directory named "${name.trim()}" was found under ` +
                `${data.searchedRoot || "your home folder"}. ` +
                "Find searches by folder name, not by full path."
            );
            return;
        }

        if (matches.length === 1) {
            workspaceStore.setKey('projectPath', matches[0]);
            scheduleSave();
            toast("Project path set");
            return;
        }

        const list = matches.map(function (m, i) { return (i + 1) + ". " + m; }).join("\n");
        const choice = await askUser("Multiple matches. Type a number:\n\n" + list, "1");
        const idx = parseInt(choice, 10) - 1;

        if (matches[idx]) {
            workspaceStore.setKey('projectPath', matches[idx]);
            scheduleSave();
            toast("Project path set");
        }
    } catch (err) {
        alert("Search failed: " + err.message);
    }
}

// After the user picks a folder, work out its absolute path (the browser only gives us the name).
export async function autoSetProjectPath(name) {
    saveSettings();
    if (!(await checkBridgeConnection(true))) {
        return { ok: false, msg: 'Bridge offline, so the command path was not set. Set it in Settings → Project folder.' };
    }
    try {
        const res = await fetch(
            bridgeSettings.url + "/find?name=" + encodeURIComponent(name),
            { headers: bridgeHeaders() }
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) return { ok: false, msg: data.error || ('Folder search failed (HTTP ' + res.status + ').') };

        const matches = Array.isArray(data.matches) ? data.matches : [];
        const current = String(workspaceStore.get().projectPath || '').trim();
        if (current && matches.includes(current)) return { ok: true, msg: 'Commands already run in ' + current };

        let chosen = '';
        if (matches.length === 1) {
            chosen = matches[0];
        } else if (matches.length > 1) {
            const list = matches.map((m, i) => (i + 1) + ". " + m).join("\n");
            const choice = await askUser('Several folders are named "' + name + '". Type the number of the one you picked:\n\n' + list, "1");
            chosen = matches[parseInt(choice, 10) - 1] || '';
            if (!chosen) return { ok: null, msg: 'Command path not set. Choose one in Settings → Project folder.' };
        } else {
            return { ok: false, msg: 'Could not find "' + name + '" under your home folder, so the command path was not set. Type the full path in Settings → Project folder.' };
        }

        workspaceStore.setKey('projectPath', chosen);
        scheduleSave();
        return { ok: true, msg: 'Commands will run in ' + chosen };
    } catch (e) {
        return { ok: false, msg: 'Path search failed: ' + e.message };
    }
}

// Phase 18 QoL: pick a folder via the native picker and resolve its absolute
// path through the bridge. Returns { ok: true|false|null, path?, msg }.
// ok=null means the user cancelled. Does NOT add the folder — caller decides.
export async function pickFolderForPermission() {
  if (!('showDirectoryPicker' in window)) {
    return { ok: false, msg: 'Folder picker not supported in this browser. Type the path manually.' };
  }
  let handle;
  try {
    handle = await window.showDirectoryPicker({ mode: 'read' });
  } catch (e) {
    if (e && e.name === 'AbortError') return { ok: null, msg: 'Cancelled' };
    return { ok: false, msg: e ? e.message : 'Picker failed' };
  }
  if (!(await checkBridgeConnection(true))) {
    return { ok: false, msg: 'Bridge offline — cannot resolve the folder path. Connect the bridge or type the path manually.' };
  }
  try {
    const res = await fetch(
      bridgeSettings.url + '/find?name=' + encodeURIComponent(handle.name),
      { headers: bridgeHeaders() }
    );
    const data = await res.json().catch(() => ({}));
    if (res.status === 401) return { ok: false, msg: 'Bridge rejected the token.' };
    if (!res.ok || !Array.isArray(data.matches) || !data.matches.length) {
      return { ok: false, msg: 'Could not find "' + handle.name + '" under your home folder. Type the full path manually.' };
    }
    if (data.matches.length === 1) {
      return { ok: true, path: data.matches[0], msg: data.matches[0] };
    }
    const list = data.matches.map((m, i) => (i + 1) + '. ' + m).join('\n');
    const choice = await askUser('Several folders match "' + handle.name + '". Type a number:\n\n' + list, '1');
    const idx = parseInt(choice, 10) - 1;
    const chosen = data.matches[idx];
    if (!chosen) return { ok: null, msg: 'No folder chosen' };
    return { ok: true, path: chosen, msg: chosen };
  } catch (e) {
    return { ok: false, msg: 'Path resolution failed: ' + e.message };
  }
}

export async function fetchFileContent(path, cwd) {
    // Phase 18: an absolute path outside the project needs the allowed-folders list.
    const raw = normalizePath(path);
    const root = stripTrailingSlash(cwd);
    const body = { path: path, cwd: cwd };
    if (isAbsolutePath(raw) && root && !pathInside(raw, root)) {
        body.additionalDirectories = getReadAccessDirs();
    }
    const res = await fetch(bridgeSettings.url + "/read", {
        method: "POST",
        headers: bridgeHeaders(),
        body: JSON.stringify(body)
    });
    const data = await res.json().catch(function () { return {}; });
    if (!res.ok || data.error) {
        return { path: path, ok: false, error: data.error || ("HTTP " + res.status) };
    }
    return { path: data.path || path, ok: true, content: data.content };
}

export async function loadRequestedFiles(paths) {
    const requested = Array.isArray(paths)
        ? [...new Set(
            paths
                .filter(p => typeof p === "string" && p.trim())
                .map(p => p.trim())
        )]
        : [];

    if (!requested.length) {
        return { status: "success", loaded: 0, requested: 0 };
    }

    const MAX_FILES = fileLimits().maxFiles;
    const MAX_TOTAL_CHARS = fileLimits().totalChars;

    const cwd = ($("projectPath").value || "").trim();

    if (!cwd) {
        const message = "Could not load requested files: set a Project path first.";
        $("reportOutput").value = message;
        toast(message);
        return { status: "failed", loaded: 0, requested: requested.length };
    }

    if (!(await checkBridgeConnection(true))) {
        const message = "Could not load requested files: bridge offline.";
        $("reportOutput").value = message;
        toast(message);
        return { status: "failed", loaded: 0, requested: requested.length };
    }

    const toLoad = requested.slice(0, MAX_FILES);
    const blocks = [];
    const loadedPaths = [];
    const failures = [];
    let totalChars = 0;

    toast("Loading requested files...");

    // B3: out-of-project reads need a read-only consent first (never grants write).
    const cwdRoot = stripTrailingSlash(cwd);
    const refusedReads = new Set();
    for (const p of toLoad) {
        const specPath = p.replace(/(#[\w$.]+|:\d+(-\d+)?)$/, '');   // "path:10-20" and "path#fn" name a file, not another path
        if (getPermissionMode() === 'manual' && isAbsolutePath(specPath) && cwdRoot && !pathInside(specPath, cwdRoot) && !isReadAllowed(specPath)) {
            const ok = await askOutsidePermission('read', specPath);
            if (!ok) refusedReads.add(p);
        }
    }

    for (const p of toLoad) {
        if (refusedReads.has(p)) {
            blocks.push("// FILE: " + p + "\n// ERROR: could not read — user refused the out-of-project read consent");
            failures.push(p + ": user refused read consent");
            continue;
        }
        const result = fileReader ? await fileReader(p, cwd) : await fetchFileContent(p, cwd);

        if (!result.ok) {
            const reason = result.error || "Unknown read error";

            blocks.push(
                "// FILE: " + p + "\n// ERROR: could not read — " + reason
            );

            failures.push(p + ": " + reason);
            continue;
        }

        const content = String(result.content || "");
        const block = "// FILE: " + (result.path || p) + "\n" + content;

        if (block.length > MAX_TOTAL_CHARS - totalChars) {
            const reason =
                "Skipped because the total requested-file context limit " +
                "of " + MAX_TOTAL_CHARS + " characters was reached.";

            blocks.push("// FILE: " + p + "\n// ERROR: " + reason);
            failures.push(p + ": " + reason);
            continue;
        }

        blocks.push(block);
        loadedPaths.push(p);
        totalChars += block.length;
    }

    const omittedPaths = requested.slice(MAX_FILES);

    if (omittedPaths.length) {
        blocks.push(
            "// Prometheus: " + omittedPaths.length +
            " additional requested file(s) were skipped because the limit is " +
            MAX_FILES + " files per request."
        );

        failures.push(
            ...omittedPaths.map(p => p + ": skipped by file-count limit")
        );
    }

    // Replace only the previously generated block, preserving user-authored code.
    const startMarker = "----- PROMETHEUS REQUESTED FILES START -----";
    const endMarker = "----- PROMETHEUS REQUESTED FILES END -----";

    const generatedBlock = [
        startMarker,
        blocks.join("\n\n"),
        endMarker
    ].join("\n");

    const existingCode = workspaceStore.get().currentCode || "";
    const startIndex = existingCode.indexOf(startMarker);
    const endIndex = startIndex >= 0
        ? existingCode.indexOf(endMarker, startIndex)
        : -1;

    let combinedCode;

    if (startIndex >= 0 && endIndex >= 0) {
        combinedCode =
            existingCode.slice(0, startIndex) +
            generatedBlock +
            existingCode.slice(endIndex + endMarker.length);
    } else {
        combinedCode = [
            existingCode.trimEnd(),
            generatedBlock
        ].filter(Boolean).join("\n\n");
    }

    // Write via the reactive store, not the DOM. buildPrompt() reads
    // workspaceStore (via getCurrentState()), and only a setKey call reaches
    // it — a direct $("currentCode").value write lands in the textarea but
    // never reaches the next generated prompt. Same fix as loadProjectTree.
    // bindElement's store->DOM listener updates the textarea and calls
    // autoGrow automatically, so no explicit autoGrow here.
    workspaceStore.setKey('currentCode', combinedCode);

    const status =
        failures.length === 0 && loadedPaths.length === requested.length
            ? "success"
            : loadedPaths.length > 0
                ? "partial"
                : "failed";

    const reportLines = [
        "Requested files: " + requested.length,
        "Successfully loaded: " + loadedPaths.length,
        "Status: " + status.toUpperCase()
    ];

    if (failures.length) {
        reportLines.push(
            "",
            "Files not fully loaded:",
            ...failures.slice(0, 20).map(f => "- " + f)
        );

        if (failures.length > 20) {
            reportLines.push(
                "- ... and " + (failures.length - 20) + " more failure(s)"
            );
        }
    }

    $("reportOutput").value = reportLines.join("\n");

    const statusRadio = document.querySelector(
        'input[name="stepStatus"][value="' + status + '"]'
    );

    if (statusRadio) statusRadio.checked = true;

    scheduleSave();

    toast(
        "Loaded " + loadedPaths.length + "/" + requested.length +
        " requested file(s)."
    );

    return {
        status,
        loaded: loadedPaths.length,
        requested: requested.length,
        failures
    };
}

// Remove the auto-loaded REQUESTED FILES block from CURRENT CODE/DATA.
//
// The block (delimited by PROMETHEUS REQUESTED FILES START/END) is a "response
// to the AI's read_files question". Once the report containing it has been sent,
// the file contents are in the AI's conversation history and re-including them
// on subsequent prompts is redundant. User-pasted code outside the markers is
// never touched.
//
// Returns true if a block was removed, false if there was nothing to clear.
export function clearRequestedFilesBlock() {
    const startMarker = "----- PROMETHEUS REQUESTED FILES START -----";
    const endMarker = "----- PROMETHEUS REQUESTED FILES END -----";
    const current = workspaceStore.get().currentCode || '';
    const startIndex = current.indexOf(startMarker);
    if (startIndex === -1) return false;
    const endIndex = current.indexOf(endMarker, startIndex);
    if (endIndex === -1) return false;

    const before = current.slice(0, startIndex).trimEnd();
    const after = current.slice(endIndex + endMarker.length).trimStart();
    const cleaned = [before, after].filter(Boolean).join("\n\n");

    workspaceStore.setKey('currentCode', cleaned);
    scheduleSave();
    return true;
}

export async function loadProjectTree(opts = {}) {
    // opts.silent: skip success toasts (used for automatic refresh before Build).
    // Failures still toast — a stale tree with no warning is worse than one line
    // of noise.
    const silent = !!opts.silent;

    if (!(await checkBridgeConnection(true))) {
        $("treeStatus").textContent = "Bridge offline";
        if (!silent) toast("Bridge offline — cannot load tree");
        return false;
    }
    const cwd = ($("projectPath").value || "").trim();
    if (!cwd) {
        $("treeStatus").textContent = "Set a project path first";
        if (!silent) toast("Set a Project path first");
        return false;
    }
    $("treeStatus").textContent = "Loading...";
    try {
        const res = await fetch(
            bridgeSettings.url + "/tree?cwd=" + encodeURIComponent(cwd) + "&depth=3",
            { headers: bridgeHeaders() }
        );
        const data = await res.json().catch(function () { return {}; });
        if (!res.ok || data.error) {
            $("treeStatus").textContent = data.error || ("HTTP " + res.status);
            toast("Tree failed: " + (data.error || res.status));
            return false;
        }
        const tree = data.tree || "(empty)";
        const startMarker = "----- PROMETHEUS PROJECT TREE START -----";
        const endMarker = "----- PROMETHEUS PROJECT TREE END -----";

        const generatedBlock = [
            startMarker,
            tree,
            endMarker
        ].join("\n");

        // Read and write through the reactive store, not the DOM.
        //
        // Why this matters: buildPrompt() -> getCurrentState() reads
        // workspaceStore, which is only kept in sync with the textarea by
        // bindElement's input-event listener. Writing $("manifest").value
        // directly bypasses that listener, so the DOM would show the fresh
        // tree while the store — and therefore the built prompt — kept the
        // old one. The store -> DOM direction of bindElement updates the
        // textarea as a side effect of setKey().
        const existing = workspaceStore.get().manifest || '';
        const startIndex = existing.indexOf(startMarker);
        const endIndex = startIndex >= 0
            ? existing.indexOf(endMarker, startIndex)
            : -1;

        let nextManifest;

        if (startIndex >= 0 && endIndex >= 0) {
            nextManifest =
                existing.slice(0, startIndex) +
                generatedBlock +
                existing.slice(endIndex + endMarker.length);
        } else {
            // Migrate an older auto-generated section that previously replaced the field.
            const legacyMarker = "PROJECT TREE (auto-generated):";
            const legacyIndex = existing.indexOf(legacyMarker);

            const userNotes = legacyIndex >= 0
                ? existing.slice(0, legacyIndex).trimEnd()
                : existing.trimEnd();

            nextManifest = [
                userNotes,
                generatedBlock
            ].filter(Boolean).join("\n\n");
        }

        workspaceStore.setKey('manifest', nextManifest);
        $("treeStatus").textContent = "Loaded into FILE MANIFEST" + (data.truncated ? " (truncated)" : "");
        scheduleSave();
        if (!silent) toast("Project tree loaded into FILE MANIFEST");
        return true;
    } catch (err) {
        $("treeStatus").textContent = "Error: " + err.message;
        toast("Tree error: " + err.message);
        return false;
    }
}