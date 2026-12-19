// forge/js/main.js
import { $, toast, copyText, downloadText, autoGrow, sleep, setTransport, updateLoopStatus, askUser } from './ui/dom.js';
import { bindElement, workspaceStore, loadLargeFieldsFromIDB, saveLargeFieldsToIDB, clearAllLargeFieldsIDB, loadChatHistoryFromIDB, saveChatHistoryToIDB } from './core/store.js';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import {
    stateFields,
    getGlobalData, setGlobalData, clearAllData, saveGlobal,
    migrateAndLoadGlobal, getCurrentState,
    loadCurrentStateToUI, scheduleSave, switchProject, loadStarter,
    updateLastAgentState
} from './core/state.js';
import { buildPrompt, populateTemplateSelect, newChatNotice } from './core/prompts.js';
import { parseAgentResponse } from './core/parser.js';
import {
    bridgeSettings, loadSettings, saveSettings, bridgeHeaders,
    checkBridgeConnection, executeCommand, findProjectPath,
    loadRequestedFiles, loadProjectTree,
    clearRequestedFilesBlock,
    showTerminal, hideTerminal, interruptActiveCommand,
    newJobId, postRun, postRunBinary, fetchTools, executeTool, fetchFileContent,
pickFolderForPermission
} from './agent/bridge.js';
import {
        getProjectDirHandle, hasProjectFiles, restoreDirectoryHandle, selectProjectDirectory,
    ensureProjectDir, writeFileByPath, applyPatch,
    writeAllFiles, applyAllPatches, readFileByPath
} from './core/filesystem.js';
import {
    loopState, startLoop, stopLoop, buildAndSendReport,
    executeLoopActions, showApprovalGate
} from './agent/loop.js';
import { setPromptSender, sendPrompt } from './agent/transport.js';
import { decideTurn, isBusy, memoryPlan, taskJournalEntry, hasExecutableActions, newTaskFields } from './agent/turn.js';
import { isMemoryDue, setMemoryDue, noteMemoryAsked } from './context/flags.js';
import { getProjectPath, getProjectName } from './core/project.js';
import { estimateTokens } from './context/budget.js';
import { getContextSettings } from './context/settings.js';
import { initWsTransport } from './agent/ws-transport.js';
import { listThemes, applyTheme } from '../themes/index.js';
import { setupPalette } from './ui/palette.js';
import { initContext, commitPrompt, resetChat, noteReply, forceFullNext } from './context/index.js';
import { templateForNewMessage } from './context/templates.js';
import { setupChatSearch } from './ui/chat-search.js';
import { setupComposer } from './ui/composer.js';
import { setupContextMeter } from './ui/context-meter.js';
import { applyPrefs, notify, getPrefs, setPref } from './ui/prefs.js';

import { openSettings } from './ui/settings.js';
import { initUpdater } from './ui/updater.js';
import { addDirectory, getAdditionalDirs } from './core/permissions.js';
import { openTools } from './ui/tools-modal.js';
import { setupDrawer } from './ui/drawer.js';
import { setupSidebar, refreshSidebar, showProjectsPage, openProject, newChat, createProjectFlow, chooseProjectFolder } from './ui/sidebar.js';
import { createChat, getActiveChatId, setChatAiUrl, getChatAiUrl, sameAiPage, listChats, setChatAiTitle } from './core/chats.js';
import { clearChanges, onChanges, totals as changeTotals } from './core/changes.js';
import { mountHero, refreshHero } from './ui/hero.js';
import { initModelPicker, updateModelPicker, chooseModel, openModelMenu, wantedModel } from './ui/model-picker.js';
import { setGenerating as themeSetGenerating, emit as themeEmit, themeString } from '../themes/index.js';

let lastParsed = null;
let aiChatStale = true;           // the AI page may still be inside an older conversation
let freshing = false;             // a fresh AI chat is being opened
let sessionSeq = 0;               // counts session reports from the selected AI tab: a new page announces itself with one
let pageModel = '';               // the model the AI page says it is using
let modelJob = null;              // a model switch in progress
let modelWaiter = null;
let selectWaiter = null;          // resolves when the extension finishes opening an earlier AI chat
let dockSeq = 0;                  // counts DOCK_STATE messages, so "the dock answered" can be told apart from "nothing happened"
let lastBusyState = false;        // lets the sidebar show a "working" dot
// One-shot permission for a manual Parse to continue the loop. Only the
// paste-reply card and a confirmed per-message Parse set it; the workspace
// "Parse reply" button must not run actions from an old reply (F-057).
let allowLoopOnParse = false;
let composerApi = null;           // slash commands, history, drafts, file drop (composer.js)
const openReplies = new Set();    // replies whose "Show full reply" is open, so a redraw keeps them open
let lastTypedForRestore = ''; // the text of the last typed message, restored if the send fails
let chatHistory = []; // §22 Step 2: In-memory chat history for the UI, synced to IDB

// ============================================
// §22 Phase 1: Sidebar Toggle Logic
// ============================================
function setupSidebarToggles() {
    const leftSidebar = $('leftSidebar');
    const rightSidebar = $('rightSidebar');

    // Toggle buttons in the top bar
    const btnToggleLeft = $('btnToggleLeft');
    const btnToggleRight = $('btnToggleRight');
    // Collapse buttons inside the sidebars
    const btnCollapseLeft = $('btnCollapseLeft');
    const btnCollapseRight = $('btnCollapseRight');

    if (btnToggleLeft) {
        btnToggleLeft.addEventListener('click', () => {
            leftSidebar.classList.toggle('collapsed');
        });
    }
    if (btnToggleRight) {
        btnToggleRight.addEventListener('click', () => {
            rightSidebar.classList.toggle('collapsed');
        });
    }
    if (btnCollapseLeft) {
        btnCollapseLeft.addEventListener('click', () => {
            leftSidebar.classList.add('collapsed');
        });
    }
    if (btnCollapseRight) {
        btnCollapseRight.addEventListener('click', () => {
            rightSidebar.classList.add('collapsed');
        });
    }
}

// ============================================
// §22 Phase 2: Project List, Context Menu, Empty State, Modals
// ============================================

// --- Modal System ---
function showModal(title, contentHtml) {
    const container = $('modalContainer');
    if (!container) return;
    container.innerHTML = `
        <div class="modal-overlay" id="activeModal">
            <div class="modal-content">
                <div class="modal-header">
                    <h2>${title}</h2>
                    <button class="modal-close" onclick="document.getElementById('activeModal').remove()">✕</button>
                </div>
                <div class="modal-body">${contentHtml}</div>
            </div>
        </div>
    `;
    // Close on overlay click
    container.querySelector('.modal-overlay').addEventListener('click', (e) => {
        if (e.target === e.currentTarget) e.target.remove();
    });
}

// Settings: the real inputs still live in the hidden legacy UI (their existing
// listeners do the saving). These fields copy values in and out of them.
function settingsActions() {
    const txt = (id) => ((($(id) || {}).textContent) || '').trim();
    const press = (id) => { const b = $(id); if (b) b.click(); };
    return {
        folderName: () => { const h = getProjectDirHandle(); return h ? h.name : ''; },
        testBridge: async () => {
            const ok = await checkBridgeConnection(true, true);
            return { ok, msg: txt('bridgeStatus') || (ok ? 'Connected' : 'Could not connect') };
        },
        findPath: async () => {
            const before = String(workspaceStore.get().projectPath || '');
            const h = getProjectDirHandle();
            await findProjectPath(h ? h.name : '');
            const after = String(workspaceStore.get().projectPath || '');
            if (after && after !== before) return { ok: true, msg: 'Path set to ' + after };
            if (after) return { ok: null, msg: 'Path unchanged: ' + after };
            return { ok: false, msg: 'No folder was chosen' };
        },
        loadTree: async () => {
            const ok = await loadProjectTree();
            return { ok, msg: txt('treeStatus') || (ok ? 'Loaded' : 'Failed') };
        },
        linkFolder: async () => chooseProjectFolder(),
        loadMd: async () => {
            if (!await ensureProjectDir()) return { ok: false, msg: 'Folder permission not granted' };
            const ok = await loadPrometheusMd();
            return ok ? { ok: true, msg: 'Memory loaded from PROMETHEUS.md' } : { ok: false, msg: 'No readable PROMETHEUS.md in that folder' };
        },
        saveMd: async () => {
            if (!await ensureProjectDir()) return { ok: false, msg: 'Folder permission not granted' };
            const ok = await savePrometheusMd();
            return ok ? { ok: true, msg: 'Saved to PROMETHEUS.md' } : { ok: false, msg: 'Could not write the file' };
        },
        reloadContext: async () => { press('reloadContextBtn'); return { ok: true, msg: 'Reload prompt built and copied to the clipboard' }; },
        dock: async () => {
            press('dockBtn');
            await sleep(1500);
            const t = txt('dockStatus');
            return { ok: /failed/i.test(t) ? false : (/linked|ready/i.test(t) ? true : null), msg: t || 'Sync requested' };
        },
        starter: async () => {
            if (!confirm('Replace the current fields with the starter example?')) return { ok: null, msg: 'Cancelled' };
            await loadStarter();
            return { ok: true, msg: 'Starter loaded' };
        },
        exportData: async () => { press('exportBtn'); return { ok: true, msg: 'Backup download started, check your downloads folder' }; },
        importData: async () => { const f = $('importFile'); if (f) f.click(); return { ok: null, msg: 'Choose a backup file in the dialog' }; },
        clearAll: async () => { press('clearBtn'); return { ok: null, msg: 'Waiting for your confirmation…' }; }
    };
}

// ---- project folder: the sidebar owns the picker (ui/sidebar.js: chooseProjectFolder) ----
const refreshFolderButton = () => { refreshSidebar(); refreshHero(); };

async function openFolderFromSidebar() {
    const r = await chooseProjectFolder();
    if (r && r.msg) toast(r.msg);
}

function openSettingsModal() {
    openSettings({ showModal, actions: settingsActions() });
}


// Tools & plugins: reads what loadPlugins() already rendered, and "Run"
// presses the matching hidden button so the existing logic is reused.
function openToolsModal() {
    openTools({
        showModal, toast, fetchTools, executeTool,
        getCwd: () => String(workspaceStore.get().projectPath || '').trim(),
        onResult: (name, args, ok, text) => pushChatEvent('tool', name + ' ' + JSON.stringify(args).slice(0, 120), text, ok)
    });
}


// ---- File tree (left sidebar) ----
let treeTimer = null;
let treeBusy = false;
let lastTreePath = '';

function scheduleTreeRefresh() {
    clearTimeout(treeTimer);
    treeTimer = setTimeout(refreshFileTree, 800);
}

function treeMessage(host, text, buttonLabel, onClick) {
    host.textContent = '';
    const p = document.createElement('p');
    p.className = 'placeholder-text';
    p.style.padding = '24px 12px';
    p.textContent = text;
    host.appendChild(p);
    if (buttonLabel) {
        const b = document.createElement('button');
        b.textContent = buttonLabel;
        b.style.display = 'block';
        b.style.margin = '0 auto';
        b.addEventListener('click', onClick);
        host.appendChild(b);
    }
}

async function refreshFileTree() {
    const host = $('fileTree');
    const title = $('filesTitle');
    if (!host) return;

    const cwd = String(workspaceStore.get().projectPath || '').trim();
    lastTreePath = cwd;

    if (!cwd) {
        if (title) title.textContent = 'Files';
        treeMessage(host, 'No folder set for this project yet.', 'Set folder…', openFolderFromSidebar);
        return;
    }
    if (title) title.textContent = cwd.split(/[\\/]+/).filter(Boolean).pop() || cwd;

    if (!bridgeSettings.token) {
        treeMessage(host, 'Add your bridge token to see the files.', 'Open Settings', openSettingsModal);
        return;
    }
    if (treeBusy) { scheduleTreeRefresh(); return; }
    treeBusy = true;

    try {
        const res = await fetch(
            bridgeSettings.url + '/tree?cwd=' + encodeURIComponent(cwd) + '&depth=3',
            { headers: bridgeHeaders() }
        );
        const data = await res.json().catch(() => ({}));
        if (res.status === 401) {
            treeMessage(host, 'The bridge rejected the token.', 'Open Settings', openSettingsModal);
            return;
        }
        if (!res.ok || data.error) {
            treeMessage(host, data.error || ('Could not read the folder (HTTP ' + res.status + ').'));
            return;
        }

        host.textContent = '';
        const box = document.createElement('div');
        box.className = 'tree-lines';
        const lines = String(data.tree || '').split('\n').filter(l => l.trim());
        for (const line of lines.slice(0, 1500)) {
            const row = document.createElement('div');
            const depth = Math.floor(line.match(/^ */)[0].length / 2);   // the tree uses 2 spaces per level
            row.className = 'tree-line' + (/\/\s*$/.test(line) ? ' dir' : '');
            row.style.paddingLeft = (10 + depth * 14) + 'px';
            row.textContent = line.trim(); // textContent: file names are untrusted
            box.appendChild(row);
        }
        if (lines.length > 1500 || data.truncated) {
            const more = document.createElement('div');
            more.className = 'hint';
            more.textContent = '… list cut short';
            box.appendChild(more);
        }
        host.appendChild(box);
    } catch (e) {
        treeMessage(host, 'Could not reach the bridge.');
    } finally {
        treeBusy = false;
    }
}

function setupFileTree() {
    const btn = $('btnRefreshFiles');
    if (btn) btn.addEventListener('click', () => refreshFileTree());

    for (const ev of ['fileWritten', 'patchApplied', 'commandExecuted']) {
        window.CockpitAPI.on(ev, scheduleTreeRefresh);
    }
    window.addEventListener('project-switched', scheduleTreeRefresh);
    window.addEventListener('bridge-authenticated', scheduleTreeRefresh);
    try {
        // Refresh when the project path changes (set in Settings or via "Find by name").
        workspaceStore.listen((value) => {
            if (String((value && value.projectPath) || '').trim() !== lastTreePath) scheduleTreeRefresh();
            refreshFolderButton();
        });
    } catch (e) { /* no listen(): the refresh button still works */ }
}

// ---- Resizable sidebars, remembered between launches ----
const LAYOUT_KEY = 'prometheus-ui-layout';

function setupLayoutResize() {
    const root = document.documentElement;
    const app = $('appContainer');
    const cssVar = { left: '--sidebar-width' };
    const limits = { left: [200, 560] };

    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    const persist = () => { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(saved)); } catch (e) { } };
    const apply = (side, px) => root.style.setProperty(cssVar[side], px + 'px');

    for (const side of ['left']) {
        const px = Number(saved[side]);
        if (px >= limits[side][0] && px <= limits[side][1]) apply(side, px);
    }

    function wire(handleId, side) {
        const h = $(handleId);
        if (!h) return;

        h.addEventListener('pointerdown', (e) => {
            e.preventDefault();
            h.setPointerCapture(e.pointerId);
            app.classList.add('resizing');
            h.classList.add('dragging');

            const move = (ev) => {
                const w = side === 'left'
                    ? ev.clientX - $('leftSidebar').getBoundingClientRect().left
                    : window.innerWidth - ev.clientX;
                const px = Math.max(limits[side][0], Math.min(limits[side][1], Math.round(w)));
                apply(side, px);
                saved[side] = px;
            };
            const up = () => {
                h.removeEventListener('pointermove', move);
                h.removeEventListener('pointerup', up);
                h.removeEventListener('pointercancel', up);
                app.classList.remove('resizing');
                h.classList.remove('dragging');
                persist();
            };
            h.addEventListener('pointermove', move);
            h.addEventListener('pointerup', up);
            h.addEventListener('pointercancel', up);
        });

        h.addEventListener('dblclick', () => {
            root.style.removeProperty(cssVar[side]);
            delete saved[side];
            persist();
        });
    }
    wire('resizerLeft', 'left');
}

// --- Wire up Phase 2 buttons ---
function setupPhase2Buttons() {

    // Sidebar: Settings (placeholder modal)
    const btnSettings = $('btnOpenSettings');
    if (btnSettings) {
        btnSettings.addEventListener('click', () => {
            openSettingsModal();
        });
    }

    // Sidebar: Tools & Plugins (placeholder modal)
    const btnTools = $('btnOpenTools');
    if (btnTools) {
        btnTools.addEventListener('click', () => {
            openToolsModal();
        });
    }

}

// ============================================
// §22 Phase 4: Chat input, template selector, provider picker
// ============================================

function setupChatInput() {
    const input = $('chatInput');
    const sendBtn = $('chatSendBtn');

    if (input) {
        autoGrow(input);

        input.addEventListener('input', () => {
            autoGrow(input);
        });

        input.addEventListener('keydown', async (e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
                e.preventDefault();
                await sendChatInput();
            }
        });
    }

    if (sendBtn) {
        sendBtn.addEventListener('click', async () => {
            await sendChatInput();
        });
    }

    const stopBtn = $('chatStopBtn');
    if (stopBtn) {
        stopBtn.addEventListener('click', () => {
            if (loopState.enabled) { const l = $('loopStopBtn'); if (l) l.click(); }
            if (pendingRequestId) { const c = $('cancelCaptureBtn'); if (c) c.click(); }
        });
    }

    const pasteBtn = $('pasteReplyBtn');
    if (pasteBtn) {
        pasteBtn.addEventListener('click', () => showPasteReplyCard(workspaceStore.get().aiResponse || ''));
    }

    initModelPicker({
        onPick: (providerId, modelId) => connectProviderFromUI(providerId, modelId),
        onDisconnect: () => {
            if (selectedTabId == null) { toast('No AI page is open.'); return; }
            window.postMessage({ type: 'FROM_COCKPIT', action: 'CLOSE_AGENT', tabId: selectedTabId }, '*');
            toast('Closing AI page…');
        }
    });

    const providerDot = $('providerStatusDot');
    if (providerDot) {
        providerDot.addEventListener('click', () => {
            if (providerDot.classList.contains('red')) {
                showProviderDebugModal();
            }
        });
    }


    renderProviderPicker();
    renderProviderStatus();
}

// Make the AI page use the model picked in the menu. A page that already uses it answers "unchanged" at once.
function applyWantedModel() {
    if (modelJob) return modelJob;
    modelJob = (async () => {
        const want = wantedModel();
        if (!want || selectedTabId == null) return true;
        const result = await new Promise((resolve) => {
            // Must outlast the driver's 30 s SELECT_MODEL timeout, so the real ok/error result
      // arrives before this fallback and the user sees the actual reason, not "timed out".
            // Must outlast the driver's 30 s SELECT_MODEL timeout so the real ok/error arrives first.
      const t = setTimeout(() => { modelWaiter = null; resolve({ ok: false, error: 'timed out' }); }, 35000);
            modelWaiter = (r) => { clearTimeout(t); modelWaiter = null; resolve(r); };
            window.postMessage({ type: 'FROM_COCKPIT', action: 'SELECT_MODEL', tabId: selectedTabId, model: want }, '*');
        });
        if (!result.ok) { toast('Could not switch to ' + want + ': ' + (result.error || 'unknown reason')); return false; }
        if (result.model) { pageModel = result.model; renderProviderPicker(); }
        return true;
    })().finally(() => { modelJob = null; });
    return modelJob;
}

// Send the AI tab to the address of this chat's earlier conversation. False = it could not be opened.
async function openAiChat(url) {
    if (selectedTabId == null) return false;
    freshing = true;
    try {
        const seq = sessionSeq;
        const result = await new Promise((resolve) => {
            const t = setTimeout(() => { selectWaiter = null; resolve({ ok: false, error: 'timed out' }); }, 45000);
            selectWaiter = (r) => { clearTimeout(t); selectWaiter = null; resolve(r); };
            setTransport('Transport: opening the earlier AI chat…', '#facc15');
            window.postMessage({ type: 'FROM_COCKPIT', action: 'SELECT_CHAT', tabId: selectedTabId, url }, '*');
        });
        if (!result.ok) return false;
        if (result.finalUrl && !sameAiPage(result.finalUrl, url)) return false;   // the site sent us elsewhere: that chat is gone
        const t0 = Date.now();
        while (sessionSeq === seq && Date.now() - t0 < 10000) await sleep(250);   // wait for the new page to report in
        return true;
    } finally { freshing = false; }
}

// One call before the first send in a new or switched Forge chat: reopen its AI conversation, or start a fresh one.
async function ensureAiChat() {
    if (!aiChatStale) return true;
    const project = getProjectName();
    const url = getChatAiUrl(project, getActiveChatId(project));
    if (url && selectedTabId != null) {
        if (await openAiChat(url)) {
            aiChatStale = false;
            freshSessionTabs.delete(selectedTabId);   // the AI remembers this conversation: no "NEW CHAT" notice
            return true;
        }
        toast('The earlier AI chat could not be opened. Starting a fresh one.');
    }
    return ensureFreshAiChat();
}

// Docking the project again makes Qwen start a new chat inside it. Runs once per new or switched Forge chat.
async function ensureFreshAiChat() {
    if (!aiChatStale) return true;
    if (selectedTabId == null || !selectedDock()) { aiChatStale = false; return true; }   // no dock on this site: nothing to do
    freshing = true;
    try {
        const before = dockSeq;
        setTransport('Transport: opening a fresh chat…', '#facc15');
        window.postMessage({ type: 'FROM_COCKPIT', action: 'DOCK_ENSURE_AND_SYNC', tabId: selectedTabId, projectName: getProjectName(), force: true }, '*');
        const t0 = Date.now();
        while (Date.now() - t0 < 30000) {
            await sleep(400);
            const ds = dockStates.get(selectedTabId);
            if (dockSeq === before) { if (Date.now() - t0 > 4000) { aiChatStale = false; return true; } continue; }   // the dock had nothing to do
            if (ds && ds.stage === 'failed') return false;
            if (ds && ds.stage === 'ready' && ds.project === getProjectName()) { aiChatStale = false; return true; }
        }
        return false;
} finally { freshing = false; }
}
// Move the AI page to the active Forge chat as soon as it is opened (not on first send).
async function syncAiPageToChat() {
if (selectedTabId == null || freshing) return;
const project = getProjectName();
const url = getChatAiUrl(project, getActiveChatId(project));
const docked = await ensureDockReady();          // open the project so its chat list exists
if (!docked) return;
if (url && await openAiChat(url)) {              // existing chat: reopen its exact conversation
aiChatStale = false;
freshSessionTabs.delete(selectedTabId);
return;
}
await ensureFreshAiChat();                        // new/empty chat: forced dock -> fresh landing
}
async function sendChatInput() {
    if (composerApi && await composerApi.trySlash(($('chatInput') || {}).value || '')) return;
    const input = $('chatInput');
    if (!input) return;

    if (pendingRequestId) {
        toast('The AI is still answering. Wait for it, or press Stop.');
        return;
    }
    if (freshing) { toast('Opening a fresh chat on the AI page…'); return; }

    const typed = input.value.trim();
    lastTypedForRestore = typed;

    // After the loop sends a report, the template stays on "agent_report" (or
    // "compact"). A new typed task needs the normal start template.
    if (typed) {
        // A new typed message starts a fresh prompt: the loop may have left the
        // template on agent_report or compact (F-056).
        const tpl = workspaceStore.get().template;
        const nextTpl = templateForNewMessage(tpl);
        if (nextTpl !== tpl) workspaceStore.setKey('template', nextTpl);
        // The visible chat message is exactly what the user typed.
        lastUserDisplayText = typed;
        // For now, typed chat messages become the TASK field.
        // Phase 5/6 may introduce a richer message model.
        const pivot = newTaskFields(typed); workspaceStore.setKey('task', pivot.task); workspaceStore.setKey('errorLog', pivot.errorLog);   // HTR-05: a new task clears the old failure report; the session log stays
        scheduleSave();
        // Structural loop: a new message starts it; it ends when a reply has no actions.
        loopState.autoTurns = 0;
        loopState.taskMutations = 0;
        loopState.taskJournal = [];
        loopState.journalRecorded = false;
        loopState.memorySaved = false;
        loopState.taskFiles = [];
loopState.consecutiveFailures = 0;
loopState.lastErrorSig = null;
    } else {
        toast('Type a message first.');   // an empty Enter used to resend a stale prompt
        return;
    }

    if (!(await ensureAiChat())) {
        toast('Could not open a fresh chat on the AI page. Check the AI tab, then send again.');
        return;
    }

    freshing = true;
    try { await applyWantedModel(); } finally { freshing = false; }   // a failed switch only shows a message; the send goes on

    // Build the real prompt from the existing prompt system.
    await loadProjectTree({ silent: true });   // keep the manifest fresh
    const promptText = await buildPrompt();

    if (!loopState.enabled) startLoop({ silent: true });
    const sent = await sendPromptGuarded(promptText);
    if (!sent) stopLoop();   // nothing went out: do not leave the composer stuck on Stop
    else noteMemoryAsked();

    if (sent && typed && composerApi) composerApi.remember(typed);
    if (sent && typed) {
        input.value = '';
        autoGrow(input);
    }
}

function renderProviderPicker() {
    updateModelPicker({ providers: availableProviders, tabs: knownTabs, selectedTabId, pageModel });
    renderProviderStatus();
}

function connectProviderFromUI(providerId, modelId) {
    chooseModel(providerId, modelId);   // the button shows what was picked right away
    setTransport('Transport: connecting provider…', '#facc15');
    window.postMessage({
        type: 'FROM_COCKPIT',
        action: 'CONNECT_PROVIDER',
        providerId: providerId,
        modelId: modelId || 'default'   // ignored until an adapter implements model selection
    }, '*');
}

function renderProviderStatus() {
    refreshHero();
    const dot = $('providerStatusDot');
    const text = $('providerStatusText');
    if (!dot || !text) return;

    const state = sessionStatus.state;
    const reason = sessionStatus.reason || '';
    const transportText = $('transportStatus') ? $('transportStatus').textContent : '';

    dot.className = 'status-dot';
    dot.title = '';

    if (state === 'ready') {
        dot.classList.add('green');
        text.textContent = 'Agent ready';
        dot.title = 'Agent is ready.';
    } else if (state === 'busy') {
        dot.classList.add('yellow');
        text.textContent = 'Agent busy';
        dot.title = reason || 'Agent is busy.';
    } else if (state === 'needs_input') {
        dot.classList.add('orange');
        text.textContent = 'Agent needs input';
        dot.title = reason || 'The AI page needs your attention.';
    } else if (state === 'unavailable') {
        dot.classList.add('red');
        text.textContent = 'Agent unavailable';
        dot.title = [reason, transportText].filter(Boolean).join('\n');
    } else {
        text.textContent = selectedTabId == null ? 'No agent selected' : 'Agent status unknown';
        dot.title = selectedTabId == null ? 'No agent selected.' : 'Agent has not reported a status yet.';
    }
}

function showProviderDebugModal() {
    const transportText = $('transportStatus') ? $('transportStatus').textContent : '';
    const dockText = $('dockStatus') ? $('dockStatus').textContent : '';

    const details = [
        `State: ${sessionStatus.state}`,
        `Reason: ${sessionStatus.reason || '(none)'}`,
        `Tab ID: ${sessionStatus.tabId == null ? '(none)' : sessionStatus.tabId}`,
        `Tab URL: ${sessionStatus.tabUrl || '(none)'}`,
        ``,
        `Transport: ${transportText || '(none)'}`,
        `Dock: ${dockText || '(none)'}`
    ].join('\n');

    showModal('🔎 Provider Debug', '<pre id="providerDebugPre" style="white-space: pre-wrap; margin:0;"></pre>');
    const dbg = $('providerDebugPre');
    if (dbg) dbg.textContent = details;   // textContent: reason and URL come from the AI page
}

// ============================================
// §22 Phase 3: Chat renderer, streaming bubble, full prompt viewer
// ============================================

let streamingDiv = null;
let streamingRequestId = null;

// Short view of an AI reply: status, counts and the SUMMARY section.
function summarizeReply(text) {
    let p = null;
    try { p = parseAgentResponse(text); } catch (e) { p = null; }

    const rawStatus = p ? ((p.agentState && p.agentState.status) || p.status || '') : '';
    const status = String(rawStatus).split('\n')[0].trim().toUpperCase().slice(0, 24);

    const count = (arr, one, many) =>
        (arr && arr.length) ? arr.length + ' ' + (arr.length === 1 ? one : many) : '';
    const bits = p ? [
        count(p.files, 'file', 'files'),
        count(p.patches, 'patch', 'patches'),
        count(p.commands, 'command', 'commands'),
        count(p.readFiles, 'file to read', 'files to read')
    ].filter(Boolean) : [];

    let summary = (p && p.summary) ? p.summary : '';
    const fromSummary = !!summary;
    if (!summary) {
        const flat = String(text || '').replace(/```[\s\S]*?```/g, '').trim();
        summary = flat.length > 500 ? flat.slice(0, 500).trimEnd() + '…' : flat;
    }
    return { status, bits, summary, fromSummary };
}

function fillAssistantBubble(bubble, text, streaming, label) {
    bubble.textContent = '';
    const s = summarizeReply(text);

    // READY is the normal case and adds no information; DONE / BLOCKED / NEED_INFO do.
    if (!streaming && s.status && s.status !== 'READY') {
        const meta = document.createElement('div');
        meta.className = 'reply-meta';
        meta.textContent = s.status;
        bubble.appendChild(meta);
    }

    if (!streaming || s.fromSummary) {
        const body = document.createElement('div');
        // SECURITY: markdown from the AI page, sanitized before rendering.
        body.innerHTML = DOMPurify.sanitize(marked.parse(s.summary || '*(no summary in this reply)*'));
        bubble.appendChild(body);
    }

    if (streaming) {
        const note = document.createElement('div');
        note.className = 'reply-meta';
        note.classList.add('streaming-note');
        note.textContent = themeString('streaming', 'Receiving reply…') + ' ' + String(text || '').length + ' characters';
        bubble.appendChild(note);
        return;
    }

    const details = document.createElement('details');
    details.className = 'full-reply-details';
    const sum = document.createElement('summary');
    sum.className = 'full-reply-summary';
    sum.textContent = [label || 'Full reply', ...s.bits].join(' · ');
    const full = document.createElement('div');
    full.className = 'full-reply-body';
    full.innerHTML = DOMPurify.sanitize(marked.parse(String(text || '')));
    if (openReplies.has(String(text || ''))) details.open = true;
    details.appendChild(sum);
    details.appendChild(full);
    details.addEventListener('toggle', () => {
        if (details.open) openReplies.add(String(text || '')); else openReplies.delete(String(text || ''));
    });
    bubble.insertBefore(details, bubble.firstChild);   // the header sits above the summary, like the reference
}

function clearStreamingBubble() {
    if (streamingDiv) {
        streamingDiv.remove();
        streamingDiv = null;
        streamingRequestId = null;
    }
}

// A reply that can never arrive (the AI page was reloaded, the capture was
// lost, or the page went idle without answering). Give up on the request so
// the composer leaves the "generating" state. The loop stays ARMED on
// purpose: pasting the reply by hand continues it.
function abandonPendingRequest(reason, opts) {
    // Release the AI page too, or it stays "busy" (settling) and every later send is refused.
    if (pendingRequestId && !(opts && opts.skipCancel)) window.postMessage({ type: 'FROM_COCKPIT', action: 'CANCEL_CAPTURE', noStop: !!(opts && opts.noStop) }, '*');
    if (!pendingRequestId) return;
    console.warn('[Prometheus] Abandoning pending request:', reason);
    rememberAbandoned(pendingRequestId);
    pendingRequestId = null;
    pendingSince = 0;
    watchPendingAt = 0;
    watchLastProgress = 0;
    clearStreamingBubble();
    lastCaptureStatus = 'unknown';
    setTransport('Transport: ' + reason, '#facc15');
}

function renderStreamingProgress(text, requestId) {
    const panel = $('chatMessagesPanel');
    if (!panel) return;

    const hero = panel.querySelector(':scope > .empty-hero');
    if (hero) hero.remove();
    setEmptyMode(false);

    // If a new request started streaming, replace the old streaming bubble.
    if (!streamingDiv || !streamingDiv.isConnected || streamingRequestId !== requestId) {
        clearStreamingBubble();

        const row = document.createElement('div');
        row.className = 'chat-row assistant';

        const bubble = document.createElement('div');
        bubble.className = 'chat-bubble assistant streaming';

        row.appendChild(bubble);
        panel.appendChild(row);

        streamingDiv = bubble;
        streamingRequestId = requestId;
    }

    // SECURITY: progress text is markdown from the AI page; sanitize before rendering.
    fillAssistantBubble(streamingDiv, text || '', true);

    panel.scrollTop = panel.scrollHeight;
}

// Reports and memory prompts the harness sends by itself are not chat messages.
function isMachinePrompt() {
    if (lastUserDisplayText && lastUserDisplayText.trim()) return false;
    const tpl = workspaceStore.get().template;
    return tpl === 'agent_report' || tpl === 'compact';
}

function getUserDisplayText() {
    if (lastUserDisplayText && lastUserDisplayText.trim()) return lastUserDisplayText.trim();
    const task = workspaceStore.get().task || '';
    return task.trim() ? task.trim() : 'Generated prompt';
}

// "Worked for 8s": time from the prompt that went out to the reply that came back.
// It is send-to-capture only; the page's thinking phase is not visible to us, so it is never called "thought".
function replyLabel(msg, sinceTs) {
    if (msg.status === 'manual') return 'Pasted reply';
    if (msg.status === 'late') return 'Late reply';
    const s = Math.round(((msg.timestamp || 0) - (sinceTs || 0)) / 1000);
    if (!sinceTs || s < 1 || s > 6 * 3600) return 'Full reply';
    return 'Worked for ' + (s < 60 ? s + 's' : Math.floor(s / 60) + 'm ' + (s % 60) + 's');
}

function setEmptyMode(on) {
    const area = $('chatArea');
    if (area) area.classList.toggle('is-empty', !!on);
}

// What the empty-chat screen needs to know, and what its buttons do.
function heroOptions() {
    return {
        getSetup: () => ({
            folder: !!String(workspaceStore.get().projectPath || '').trim(),
            bridge: !!bridgeSettings.token,
            agent: selectedTabId != null
        }),
        fill: (text) => {
            const i = $('chatInput');
            if (!i) return;
            i.value = text;
            autoGrow(i);
            i.focus();
            i.setSelectionRange(text.length, text.length);
        },
        getWhere: () => {
            const folder = String(getProjectPath() || '').split(/[\\/]+/).filter(Boolean).pop();
            return getProjectName() + (folder ? ' · ' + folder : '');
        },
        chooseFolder: openFolderFromSidebar,
        openSettings: openSettingsModal,
        pickModel: openModelMenu
    };
}

// §22 Step 3 / Phase 3: Render chat history safely into the new chat panel
// ---- activity groups: consecutive event rows share one line ("Ran 2 commands, wrote 3 files ›") ----
const EVENT_NOUN = { file: ['wrote', 'file', 'files'], patch: ['patched', 'file', 'files'], command: ['ran', 'command', 'commands'], tool: ['used', 'tool', 'tools'] };

function paintChip(chip) {
    const t = changeTotals();
    chip.hidden = t.files === 0;
    chip.textContent = '';
    const a = document.createElement('span'); a.className = 'chg-add'; a.textContent = '+' + t.add;
    const d = document.createElement('span'); d.className = 'chg-del'; d.textContent = '−' + t.del;
    chip.append(document.createTextNode('Review ' + t.files + (t.files === 1 ? ' file ' : ' files ')), a, document.createTextNode(' '), d);
}

function newEventGroup() {
    const row = document.createElement('div');
    row.className = 'chat-row event';
    const wrap = document.createElement('details');
    wrap.className = 'chat-evgroup';
    const sum = document.createElement('summary');
    const dot = document.createElement('span'); dot.className = 'ev-dot';
    const text = document.createElement('span'); text.className = 'evg-text';
    sum.append(dot, text);
    const body = document.createElement('div'); body.className = 'evgroup-body';
    wrap.append(sum, body);
    row.appendChild(wrap);
    row._evs = [];
    return row;
}

function addToEventGroup(row, msg) {
    row._evs.push(msg);
    const wrap = row.firstChild;
    wrap.lastChild.appendChild(buildEventNode(msg));
    const counts = {};
    let bad = 0;
    for (const m of row._evs) { counts[m.kind] = (counts[m.kind] || 0) + 1; if (m.ok === false) bad++; }
    const parts = Object.keys(counts).map((k) => {
        const [verb, one, many] = EVENT_NOUN[k] || ['did', 'action', 'actions'];
        return verb + ' ' + counts[k] + ' ' + (counts[k] === 1 ? one : many);
    });
    let s = parts.join(', ');
    s = s.charAt(0).toUpperCase() + s.slice(1);
    if (bad) s += ' · ' + bad + ' failed';
    wrap.firstChild.querySelector('.evg-text').textContent = s;
    wrap.classList.toggle('bad', bad > 0);
    if ((counts.file || counts.patch) && !row._chip) {
        const chip = document.createElement('button');
        chip.className = 'evg-chip';
        chip.type = 'button';
        chip.title = 'Open the Changes pane';
        chip.addEventListener('click', () => { if (window.openWsTab) window.openWsTab('changes'); });
        row._chip = chip;
        row.appendChild(chip);
    }
    if (row._chip) paintChip(row._chip);
}

function renderChatHistory() {
    const panel = $('chatMessagesPanel');
    if (!panel) return;

    clearStreamingBubble();
    panel.innerHTML = '';

    setEmptyMode(chatHistory.length === 0);
    if (chatHistory.length === 0) {
        mountHero(panel, heroOptions());
        return;
    }

    let lastUserTs = 0;
    let group = null;   // the open activity group
    for (const msg of chatHistory) {
        if (msg.role === 'event') {
            if (!group) { group = newEventGroup(); panel.appendChild(group); }
            addToEventGroup(group, msg);
            continue;
        }
        group = null;

        if (msg.role === 'user') {
            lastUserTs = msg.timestamp || 0;
            if (msg.hidden) continue;   // a report the harness sent on its own: only its time is used
            const row = document.createElement('div');
            row.className = 'chat-row user';
            const bubble = document.createElement('div');
            bubble.className = 'chat-bubble user';
            let userDisplay = msg.text || '';
            if (!msg.fullPrompt && userDisplay.length > 300) userDisplay = 'Generated prompt';
            bubble.textContent = userDisplay;
            const fullPrompt = msg.fullPrompt || (msg.text && msg.text.length > 300 ? msg.text : '');
            attachUserTools(bubble, userDisplay, fullPrompt && fullPrompt !== userDisplay ? fullPrompt : '');
            row.appendChild(bubble);
            panel.appendChild(row);
        } else if (msg.role === 'assistant') {
            const row = document.createElement('div');
            row.className = 'chat-row assistant';
            const bubble = document.createElement('div');
            bubble.className = 'chat-bubble assistant';
            // SECURITY: parse markdown, then sanitize.
            fillAssistantBubble(bubble, msg.text || '', false, replyLabel(msg, lastUserTs));
            attachCopyButton(bubble, msg.text || '');
            attachReplyActions(bubble, msg);
            row.appendChild(bubble);
            panel.appendChild(row);
        }
    }

    const sc = $('chatScroll');
    if (sc) requestAnimationFrame(() => { sc.scrollTop = sc.scrollHeight; });
}
// Capture completion is separate from transport connectivity and session readiness.
// Manually pasted/edited response text is treated as user-provided input.
let lastCaptureStatus = "unknown";
// Stall watchdog: when the prompt went out, and when text last streamed in.
// Independent of the page's session state, because SETTLING reports "busy".
let watchPendingAt = 0;
let watchLastProgress = 0;
let watchLastText = '';
let watchLastAlive = 0;   // last time the page reported it is still busy (heartbeat every ~10 s)

// Correlation: the requestId of the prompt we are currently waiting on.
// Responses carrying any other requestId are ignored, so a stray capture from
// another tab (or a late capture from an abandoned turn) cannot drive the loop.
let pendingRequestId = null;
const abandonedRequestIds = new Set();   // prompts we gave up on: a reply that still arrives for one is shown, never acted on
function rememberAbandoned(id) {
    if (!id) return;
    abandonedRequestIds.add(id);
    if (abandonedRequestIds.size > 20) abandonedRequestIds.delete(abandonedRequestIds.values().next().value);
}
let selectedTabId = null;
let knownTabs = [];
let availableProviders = []; // §22 Phase 4.1: full provider list from transport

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
    trackSessionState(state, reason);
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
    renderProviderStatus(); // §22 Phase 4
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
        renderProviderPicker();   // the provider list must show even when no agent is connected yet
        return;
    }

    sel.disabled = false;
    for (const t of knownTabs) {
        const opt = document.createElement("option");
        opt.value = String(t.tabId);
        // Use the pre-built displayLabel if available, otherwise build it
        const label = t.displayLabel || ((t.title || 'Chat').slice(0, 30) +
            (t.state && t.state !== 'unknown' ? ' [' + t.state + ']' : '') +
            ' (' + (() => { try { return new URL(t.url).pathname.slice(0, 20); } catch (e) { return '/'; } })() + ')');
        opt.textContent = `${t.provider || '?'} · ${label}`;
        opt.title = t.url || '';
        if (t.tabId === selectedTabId) opt.selected = true;
        sel.appendChild(opt);
    }

    if (selectedTabId == null && knownTabs.length) {
        selectedTabId = knownTabs[0].tabId;
        sel.value = String(selectedTabId);
    }

    renderProviderPicker(); // §22 Phase 4
}

// ---------- Dock (dedicated AI window) ----------
// One dock state per agent (agent id = tab id). Only dock-capable agents have one.
const dockStates = new Map();
// Agents whose chat is brand new: their next prompt gets the NEW CHAT notice (Step 2).
const freshSessionTabs = new Set();
let dockRequestedOnce = false;

// Auto-dock on connect: remember which agent still owes a project sync.
// Fired on that agent's first session-state report (content script alive).
let autoDockAgentId = null;
let autoDockTimer = null;

function autoDockNow(agentId) {
    const projectName = getProjectName();
    if (!projectName) { console.warn('[Prometheus] Auto-dock skipped: no project selected'); return; }
    console.log('[Prometheus] Auto-dock: syncing agent', agentId, 'to project', projectName);
    window.postMessage({
        type: 'FROM_COCKPIT',
        action: 'DOCK_ENSURE_AND_SYNC',
        tabId: agentId,
        projectName: projectName,
        force: true
    }, '*');
}

function scheduleAutoDock(agentId) {
    const tab = knownTabs.find(t => t.tabId === agentId);
    const meta = tab ? (availableProviders || []).find(p => p.id === tab.provider) : null;
    // Sites without a project sidebar (DeepSeek) have nothing to dock.
    if (meta && meta.capabilities && meta.capabilities.projects === false) return;
    autoDockAgentId = agentId;
    clearTimeout(autoDockTimer);
    // Safety net: if the page never reports a state, try once anyway.
    autoDockTimer = setTimeout(() => {
        if (autoDockAgentId === agentId) { autoDockAgentId = null; autoDockNow(agentId); }
    }, 15000);
}

function selectedDock() {
    return selectedTabId != null ? (dockStates.get(selectedTabId) || null) : null;
}

function requestDock(force) {
    if (selectedTabId == null) return;
    window.postMessage({
        type: 'FROM_COCKPIT',
        action: 'DOCK_ENSURE',
        tabId: selectedTabId,
        projectName: getProjectName(),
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
    syncDockCard(s);
}

// ---- cards for things the AI page or dock needs from the user ----
let lastSessionState = 'unknown', lastSessionChange = Date.now(), stallShown = false, dockDismissed = '';

function trackSessionState(state, reason) {
    if (state !== lastSessionState) { lastSessionState = state; lastSessionChange = Date.now(); }
    const host = $('chatActionHost');
    if (!host) return;
    let card = $('needsYouCard');
    if (state !== 'needs_input') { if (card) card.remove(); return; }
    if (!card) {
        card = document.createElement('div');
        card.className = 'action-card';
        card.id = 'needsYouCard';
        const title = document.createElement('div');
        title.className = 'action-card-title';
        title.textContent = 'The AI page needs you';
        const why = document.createElement('p');
        why.className = 'hint ny-reason';
        why.style.margin = '0 0 6px';
        const how = document.createElement('p');
        how.className = 'hint';
        how.style.margin = '0';
        how.textContent = 'Switch to the AI site\'s Chrome tab, do what it asks (for example pick one of two replies), then come back to Forge. Prometheus continues by itself.';
        card.append(title, why, how);
        host.insertBefore(card, host.firstChild);
    }
    card.querySelector('.ny-reason').textContent = reason || 'The AI page is waiting for you.';   // text from the page: textContent only
}

function syncDockCard(s) {
    const host = $('chatActionHost');
    if (!host) return;
    let card = $('dockCard');
    const key = s ? (s.project + '|' + s.detail) : '';
    if (!s || s.stage !== 'failed' || key === dockDismissed) { if (card) card.remove(); return; }
    if (!card) {
        card = document.createElement('div');
        card.className = 'action-card';
        card.id = 'dockCard';
        const title = document.createElement('div');
        title.className = 'action-card-title';
        title.textContent = 'Could not open the project in the AI site';
        const why = document.createElement('p');
        why.className = 'hint dk-detail';
        why.style.margin = '0 0 8px';
        const buttons = document.createElement('div');
        buttons.className = 'action-card-buttons';
        const dismiss = document.createElement('button');
        dismiss.textContent = 'Dismiss';
        dismiss.addEventListener('click', () => { dockDismissed = key; card.remove(); });
        const retry = document.createElement('button');
        retry.className = 'btn-primary';
        retry.textContent = 'Retry sync';
        retry.addEventListener('click', () => { card.remove(); const b = $('dockBtn'); if (b) b.click(); });
        buttons.append(dismiss, retry);
        card.append(title, why, buttons);
        host.insertBefore(card, host.firstChild);
    }
    card.querySelector('.dk-detail').textContent = s.detail || 'Unknown reason';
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
        'fileWritten': [], 'patchApplied': [], 'pluginLoaded': [], 'projectSwitched': [],
        'toolExecuted': []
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
        const cwd = opts.cwd || getProjectPath();
        if (!String(cwd || '').trim()) {
            toast('Pick the project folder first (sidebar: Open folder…).');
            return { code: -1, blocked: true, error: 'No project folder is set, so the command was NOT run (it would have run inside Prometheus itself). Ask the user to pick the project folder.', stdout: '', stderr: '' };
        }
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
            const { data } = await postRun(cmd, cwd, jobId, { rmRootConsent: opts.rmRootConsent === true });
            if (!opts.noEvent) {
                this.emit('commandExecuted', { command: cmd, cwd: cwd, result: data });
            }
            return data;
        } catch (e) {
            return { code: -1, error: e.message, stdout: '', stderr: '' };
        }
    },

    runBinary: async function (argv, opts = {}) {
const cwd = opts.cwd || getProjectPath();
if (!String(cwd || '').trim()) {
toast('Pick the project folder first (sidebar: Open folder…).');
return { code: -1, blocked: true, error: 'No project folder is set, so the binary was NOT run.', stdout: '', stderr: '' };
}
const list = Array.isArray(argv) ? argv.map(String) : [];
const display = list.join(' ');
const jobId = newJobId();
if (!opts.hideTerminal) showTerminal(jobId, display);
if (!opts.silent) toast('Running: ' + display);
try {
const { data } = await postRunBinary(list, opts.workdir || '.', jobId, { timeoutMs: opts.timeoutMs });
if (!opts.noEvent) this.emit('commandExecuted', { command: display, cwd: cwd, result: data });
return data;
} catch (e) {
return { code: -1, error: e.message, stdout: '', stderr: '' };
}
},
readFile: async function (path, cwd) {
return await fetchFileContent(path, cwd || getProjectPath());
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

// ============================================
// §22 Phase 1.1: Workspace Activity Feed & Mini-Terminal
// (Must be AFTER window.CockpitAPI is defined)
// ============================================
function initWorkspacePanel() {
    const workspacePanel = $('workspacePanel');
    if (!workspacePanel) return;

    workspacePanel.innerHTML = `
        <div class="workspace-feed" id="workspaceFeed">
            <p class="placeholder-text">Workspace activity will appear here.</p>
        </div>
        <div class="workspace-terminal" id="workspaceTerminal">
            <div class="workspace-terminal-bar">
                <span class="workspace-terminal-header" id="wsTerminalCmd">$ ready</span>
                <button id="wsTermInterrupt" title="Send Ctrl+C (SIGINT) to the running process">Stop</button>
                <button id="wsTermClear" title="Clear terminal output">Clear</button>
            </div>
            <pre class="workspace-terminal-output" id="wsTerminalOut">Waiting for commands...</pre>
        </div>
    `;

    // Parsed-reply details are rendered into #checklist (legacy UI). Show it here.
    const checklistEl = $('checklist');
    const feedEl = $('workspaceFeed');
    if (checklistEl && feedEl) feedEl.after(checklistEl);

    const wsInterruptBtn = $('wsTermInterrupt');
    if (wsInterruptBtn) {
        wsInterruptBtn.addEventListener('click', interruptActiveCommand);
    }

    // Wire up toolbar buttons to existing legacy functions
    const wsParseBtn = $('wsParseBtn');
    const wsWriteFilesBtn = $('wsWriteFilesBtn');
    const wsApplyPatchesBtn = $('wsApplyPatchesBtn');
    const wsReportBtn = $('wsReportBtn');
    if (wsReportBtn) {
        wsReportBtn.addEventListener('click', () => showReportCard($('reportOutput') ? $('reportOutput').value : ''));
    }

    if (wsParseBtn) {
        wsParseBtn.addEventListener('click', async () => {
            // Trigger the legacy parse button
            const parseBtn = $('parseBtn');
            if (parseBtn) parseBtn.click();
        });
    }

    if (wsWriteFilesBtn) {
        wsWriteFilesBtn.addEventListener('click', async () => {
            await writeAllFiles(lastParsed);
        });
    }

    if (wsApplyPatchesBtn) {
        wsApplyPatchesBtn.addEventListener('click', async () => {
            await applyAllPatches(lastParsed);
        });
    }

}


function addActivity(type, title, detail) {
    const feed = $('workspaceFeed');
    if (!feed) return;

    const placeholder = feed.querySelector('.placeholder-text');
    if (placeholder) placeholder.remove();

    const icons = { file: '📄', patch: '🩹', command: '⚙️', tool: '🛠️' };
    const item = document.createElement('div');
    item.className = 'activity-item';
    item.dataset.type = type;
    const time = new Date().toLocaleTimeString();

    // Escape HTML to prevent XSS from AI output
    const safeDetail = detail ? `<div class="activity-detail">${detail.replace(/</g, "&lt;").replace(/>/g, "&gt;")}</div>` : '';

    item.innerHTML = `
        <div class="activity-header">
            <span><span class="activity-icon">${icons[type] || '⚡'}</span><span class="activity-title">${title}</span></span>
            <span>${time}</span>
        </div>
        ${safeDetail}
    `;

    feed.prepend(item);
    while (feed.children.length > 50) feed.removeChild(feed.lastChild);
}

// Expose to window so bridge.js can stream terminal output here
window.showWorkspaceTerminal = function (command) {
    const term = $('workspaceTerminal');
    const cmd = $('wsTerminalCmd');
    const out = $('wsTerminalOut');
    if (!term) return;
    term.style.display = 'flex';
    cmd.textContent = '$ ' + command;
    out.innerHTML = '';
};

window.appendWorkspaceTerminal = function (stream, chunk) {
    const out = $('wsTerminalOut');
    if (!out) return;
    const span = document.createElement('span');
    span.className = stream;
    span.textContent = chunk;
    out.appendChild(span);
    out.scrollTop = out.scrollHeight;
};

// Hook into CockpitAPI events
window.CockpitAPI.on('fileWritten', (data) => {
    addActivity('file', 'File Written', data.path);
    pushChatEvent('file', 'wrote ' + data.path, '', true);
});
window.CockpitAPI.on('patchApplied', (data) => {
    addActivity('patch', 'Patch Applied', data.path);
    pushChatEvent('patch', 'patched ' + data.path, '', true);
});
window.CockpitAPI.on('toolExecuted', (data) => {
    const name = data.name || 'tool';
    const argsStr = JSON.stringify(data.args || {}).slice(0, 120);
    const resultStr = typeof data.result === 'string' ? data.result : JSON.stringify(data.result || '').slice(0, 1500);
    addActivity('tool', `Tool ${data.ok === false ? '❌' : '✅'}`, name);
    pushChatEvent('tool', name + ' ' + argsStr, resultStr, data.ok !== false);
});
window.CockpitAPI.on('commandExecuted', (data) => {
    const r = (data && data.result) || {};
    const notRun = r.code === undefined && !r.interactive;   // blocked/rejected: the server never ran it
    if (!loopState.enabled) toast(notRun ? 'Command not run: ' + (r.error || 'unknown reason') : 'Command finished. Press "Report results" to send the output to the AI.');
    const ok = !!r.interactive || r.code === 0;
    addActivity('command', `Command ${ok ? '✅' : '❌'}`, `$ ${data.command}`);
    const out = r.interactive ? String(r.brief || '') : (notRun ? String(r.error || '') : ((r.stdout || '') + (r.stderr ? '\n' + r.stderr : '')).trim());
    const tag = r.interactive ? '   (stopped automatically)' : (notRun ? '   (not run)' : '   (exit ' + r.code + ')');
    pushChatEvent('command', data.command + tag, out.slice(-1500), ok);
});
// -------------------------------------------------------------------




// --- PHASE 2: PROMETHEUS.md ---
const PROMETHEUS_MD_PATH = 'PROMETHEUS.md';

import { formatPrometheusMd, parsePrometheusMd, clampMemory } from './core/prometheus-md.js';
async function savePrometheusMd() {
    if (!hasProjectFiles()) return false;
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
    if (!hasProjectFiles()) return false;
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

    const clamped = clampMemory(parsed.agentState.memory);
    const m = clamped.memory;
    if (clamped.warnings.length) toast('Memory field longer than its limit: ' + clamped.warnings.join(', ') + '. Ask the AI to prune it.');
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
        loopState.memorySaved = true;   // this reply carried the memory: no extra turn needed
        setMemoryDue(false);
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

// Manual fallback: the user pastes the AI's answer when automatic capture
// failed or only returned part of it. Opens by itself on a bad capture.
function showPasteReplyCard(prefill) {
    const host = $('chatActionHost');
    if (!host) return;
    const old = $('pasteReplyCard');
    if (old) old.remove();

    const card = document.createElement('div');
    card.className = 'action-card';
    card.id = 'pasteReplyCard';

    const title = document.createElement('div');
    title.className = 'action-card-title';
    title.textContent = 'Paste the AI\'s reply';
    card.appendChild(title);

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.style.margin = '0 0 8px';
    hint.textContent = 'Switch to the AI site\'s Chrome tab, copy the full answer, paste it here, then continue. Prometheus will treat it as the reply.';
    card.appendChild(hint);

    const ta = document.createElement('textarea');
    ta.value = prefill || '';
    ta.placeholder = 'Paste the AI answer here…';
    card.appendChild(ta);

    const buttons = document.createElement('div');
    buttons.className = 'action-card-buttons';
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => card.remove());
    const use = document.createElement('button');
    use.className = 'btn-primary';
    use.textContent = 'Use this reply';
    use.addEventListener('click', () => {
        const text = ta.value.trim();
        if (!text) { toast('Paste the reply first.'); return; }
        if (pendingRequestId) rememberAbandoned(pendingRequestId);

        pendingRequestId = null;
        clearStreamingBubble();

        window.postMessage({ type: 'FROM_COCKPIT', action: 'CANCEL_CAPTURE', noStop: true }, '*');   // release the AI page so the next send is accepted
        // Replace a half-captured assistant message instead of adding a duplicate.
        const last = [...chatHistory].reverse().find(m => m.role !== 'event');
        if (last && last.role === 'assistant' && last.status !== 'complete' && last.status !== 'manual') {
            last.text = text;
            last.status = 'manual';
        } else {
            chatHistory.push({ role: 'assistant', text, timestamp: Date.now(), requestId: null, status: 'manual' });
        }
        saveChatHistoryToIDB(getGlobalData().currentProject, chatHistory);
        renderChatHistory();

        workspaceStore.setKey('aiResponse', text);
        lastCaptureStatus = 'manual';
        scheduleSave();
        card.remove();
        // The user supplied this reply deliberately: let the Parse handler continue.
        allowLoopOnParse = true;
        const parseBtn = $('parseBtn');
        if (parseBtn) parseBtn.click();
    });
    buttons.appendChild(cancel);
    buttons.appendChild(use);
    card.appendChild(buttons);

    host.insertBefore(card, host.firstChild);
    card.scrollIntoView({ block: 'nearest' });
    ta.focus();
}

// Shows the built prompt so you can read it, edit it, copy it or send it.
function showPromptCard(text) {
    const host = $('chatActionHost');
    if (!host) return;
    const old = $('promptCard');
    if (old) old.remove();

    const card = document.createElement('div');
    card.className = 'action-card';
    card.id = 'promptCard';

    const title = document.createElement('div');
    title.className = 'action-card-title';
    title.textContent = 'The prompt Prometheus built';
    card.appendChild(title);

    const ta = document.createElement('textarea');
    ta.value = text || '';
    ta.style.minHeight = '200px';
    ta.addEventListener('input', () => { $('promptOut').value = ta.value; });
    card.appendChild(ta);

    const buttons = document.createElement('div');
    buttons.className = 'action-card-buttons';
    const close = document.createElement('button');
    close.textContent = 'Close';
    close.addEventListener('click', () => card.remove());
    const copy = document.createElement('button');
    copy.textContent = 'Copy';
    copy.addEventListener('click', () => copyText(ta.value));
    const send = document.createElement('button');
    send.className = 'btn-primary';
    send.textContent = 'Send this prompt';
    send.addEventListener('click', async () => {
        const ok = await sendPromptGuarded(ta.value);
        if (ok) card.remove();
    });
    buttons.append(close, copy, send);
    card.appendChild(buttons);

    host.insertBefore(card, host.firstChild);
    card.scrollIntoView({ block: 'nearest' });
}

// Manual way to send command output (or notes) back to the AI when the loop is off.
function showReportCard(prefill) {
    const host = $('chatActionHost');
    if (!host) return;
    const old = $('reportCard');
    if (old) old.remove();

    const card = document.createElement('div');
    card.className = 'action-card';
    card.id = 'reportCard';

    const title = document.createElement('div');
    title.className = 'action-card-title';
    title.textContent = 'Send results to the AI';
    card.appendChild(title);

    const select = document.createElement('select');
    for (const [value, label] of [['success', 'Success'], ['failed', 'Failed'], ['partial', 'Partial']]) {
        const o = document.createElement('option');
        o.value = value;
        o.textContent = label;
        select.appendChild(o);
    }
    select.style.marginBottom = '8px';
    card.appendChild(select);

    const ta = document.createElement('textarea');
    ta.value = prefill || '';
    ta.placeholder = 'Paste command output, errors or notes here…';
    card.appendChild(ta);

    const buttons = document.createElement('div');
    buttons.className = 'action-card-buttons';
    const close = document.createElement('button');
    close.textContent = 'Close';
    close.addEventListener('click', () => card.remove());
    const send = document.createElement('button');
    send.className = 'btn-primary';
    send.textContent = 'Send report';
    send.addEventListener('click', async () => {
        if (!ta.value.trim()) { toast('Write or paste something first.'); return; }
        send.disabled = true;
        const ok = await buildAndSendReport(select.value, ta.value);
        if (ok) card.remove();
        else send.disabled = false;
    });
    buttons.append(close, send);
    card.appendChild(buttons);

    host.insertBefore(card, host.firstChild);
    card.scrollIntoView({ block: 'nearest' });
    ta.focus();
}

// Shown in the chat when the AI asks questions. Replaces the old
// "scroll down to Report Results" flow (that lives in the hidden legacy UI).
function showQuestionsCard(questionsText) {
    const host = $('chatActionHost');
    if (!host) return;
    const old = $('questionsCard');
    if (old) old.remove();

    let qLines = String(questionsText || '').split('\n');
    const jsonStart = qLines.findIndex(l => /^\s*[{`]/.test(l));
    if (jsonStart !== -1) qLines = qLines.slice(0, jsonStart);
    const questions = qLines.map(q => q.trim()).filter(Boolean);
    const prefill = questions.map((q, i) => `Q${i + 1}: ${q}\nA${i + 1}: `).join('\n\n');

    const card = document.createElement('div');
    card.className = 'action-card';
    card.id = 'questionsCard';

    const title = document.createElement('div');
    title.className = 'action-card-title';
    title.textContent = `The AI is asking ${questions.length} question${questions.length === 1 ? '' : 's'}`;
    card.appendChild(title);

    const hint = document.createElement('p');
    hint.className = 'hint';
    hint.style.margin = '0 0 8px';
    hint.textContent = 'Type your answer after each "A:" line, then send. The AI continues after your answer.';
    card.appendChild(hint);

    const ta = document.createElement('textarea');
    ta.value = prefill;
    card.appendChild(ta);

    const buttons = document.createElement('div');
    buttons.className = 'action-card-buttons';
    const dismiss = document.createElement('button');
    dismiss.textContent = 'Dismiss';
    dismiss.addEventListener('click', () => card.remove());
    const send = document.createElement('button');
    send.className = 'btn-primary';
    send.textContent = 'Send answers';
    send.addEventListener('click', async () => {
        if (ta.value.trim() === prefill.trim()) {
            toast('Write your answers first.');
            return;
        }
        send.disabled = true;
        if (!loopState.enabled) startLoop({ silent: true });
        lastUserDisplayText = ta.value.trim();   // the user's own answers are a real message: show them
        const ok = await buildAndSendReport('success', ta.value);
        if (ok) card.remove();
        else send.disabled = false;
    });
    buttons.appendChild(dismiss);
    buttons.appendChild(send);
    card.appendChild(buttons);

    host.insertBefore(card, host.firstChild);
    card.scrollIntoView({ block: 'nearest' });
    ta.focus();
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





// ============================================
// UI extras: copy buttons, Send<->Stop, chat scrolling, shortcuts, command palette
// ============================================
function attachCopyButton(bubble, text) {
    const b = document.createElement('button');
    b.className = 'msg-copy';
    b.textContent = 'Copy';
    b.title = 'Copy this reply';
    b.addEventListener('click', () => {
        copyText(text);
        b.textContent = 'Copied';
        setTimeout(() => { b.textContent = 'Copy'; }, 1200);
    });
    bubble.appendChild(b);
}

// Send turns into Stop while a request is pending.
function setupComposerState() {
    const sync = () => {
        // Send when idle, Stop while Prometheus is working: a reply is pending OR the
        // loop is executing actions / sending a report. The stall watchdog below stays
        // keyed on the pending reply only.
        const awaiting = !!pendingRequestId;
        const working = isBusy({ pendingRequestId, loopEnabled: loopState.enabled });
        if (working !== lastBusyState) { lastBusyState = working; window.dispatchEvent(new Event('prometheus-busy')); }
        const send = $('chatSendBtn'), stop = $('chatStopBtn'), box = $('chatInputBox');
        if (send) send.style.display = working ? 'none' : 'grid';
        if (stop) stop.style.display = working ? 'grid' : 'none';
        if (box) box.classList.toggle('generating', working);
        updateGenTimer(working);
        if (!awaiting) { stallShown = false; }
        else if (!stallShown && watchPendingAt) {
            const waited = Date.now() - watchPendingAt;
            const quiet = Date.now() - Math.max(watchLastProgress, watchLastAlive, watchPendingAt);
            // (a) the page says it is idle while we are still waiting, or
            // (b) nothing has streamed for a long time, whatever the page claims.
            const idleReady = lastSessionState === 'ready' && waited > 20000;
            const silent = waited > 60000 && quiet > 60000;
            if (idleReady || silent) {
                stallShown = true;
                abandonPendingRequest(idleReady ? 'reply lost — the AI page is idle' : 'reply lost — no response is arriving', { noStop: true });
                toast('No reply is arriving. Paste it by hand to continue.');
                showPasteReplyCard(watchLastText);
            }
        }
        themeSetGenerating(working);
    };
    sync();
    setInterval(sync, 200);
}

// Keeps the chat pinned to the bottom unless you scrolled up to read.
function setupChatScroll() {
    const sc = $('chatScroll'), area = $('chatArea');
    if (!sc || !area) return;
    let stick = true;

    const down = document.createElement('button');
    down.className = 'scroll-down icon-btn';
    down.title = 'Jump to the latest message';
    down.textContent = '↓';
    ($('chatInputPanel') || area).appendChild(down);
    down.addEventListener('click', () => { stick = true; sc.scrollTo({ top: sc.scrollHeight, behavior: 'smooth' }); });

    sc.addEventListener('scroll', () => {
        stick = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 90;
        down.classList.toggle('show', !stick);
    }, { passive: true });

    new MutationObserver(() => {
        if (stick) requestAnimationFrame(() => { sc.scrollTop = sc.scrollHeight; });
    }).observe(sc, { childList: true, subtree: true, characterData: true });

    // A card that needs the user (approval, questions) always scrolls the chat to the bottom.
    const host = $('chatActionHost');
    if (host) {
        new MutationObserver((muts) => {
            for (const m of muts) for (const n of m.addedNodes) {
                if (n.nodeType === 1 && n.classList.contains('action-card')) {
                    stick = true;
                    setTimeout(() => sc.scrollTo({ top: sc.scrollHeight, behavior: 'smooth' }), 60);
                }
            }
        }).observe(host, { childList: true });
    }
}

function setupShortcuts() {
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') { const m = $('activeModal'); if (m) m.remove(); }
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k === 'b') { e.preventDefault(); const b = $('btnToggleLeft'); if (b) b.click(); }
        else if (k === 'j') { e.preventDefault(); const b = $('btnToggleRight'); if (b) b.click(); }
    });
}

function paletteCommands() {
    const click = (id) => () => { const el = $(id); if (el) el.click(); };
    const cmds = [
        { label: 'New chat', run: newChat },
        { label: 'New project', run: createProjectFlow },
        { label: 'Show all projects', run: showProjectsPage },
        { label: 'Toggle projects sidebar', hint: 'Ctrl+B', run: click('btnToggleLeft') },
        { label: 'Toggle workspace drawer', hint: 'Ctrl+J', run: click('btnToggleRight') },
        { label: 'Open settings', run: openSettingsModal },
        { label: 'Open tools & plugins', run: openToolsModal },
        { label: 'Preview the next prompt', run: previewPrompt },
        { label: 'Paste reply by hand', run: click('pasteReplyBtn') },
        { label: 'Parse last reply', run: click('wsParseBtn') },
        { label: 'Write parsed files', run: click('wsWriteFilesBtn') },
        { label: 'Apply parsed patches', run: click('wsApplyPatchesBtn') },
        { label: 'Send results to the AI', run: click('wsReportBtn') },
        { label: 'Toggle Ask / Auto', run: click('permModeLabel') },
        { label: 'Stop the loop', run: click('loopStopBtn') },
        { label: 'Stop generating', run: click('chatStopBtn') },
        { label: 'Refresh file list', run: click('btnRefreshFiles') },
        { label: 'Export backup', run: click('exportBtn') },
        { label: 'Search in chat', hint: 'Ctrl+F', run: () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'f', ctrlKey: true })) },
        { label: 'Show what is in each prompt (context size)', run: () => openContextPanel && openContextPanel() },
        { label: 'Retry the last prompt', run: retryLastPrompt },
        { label: 'Export chat as Markdown', run: exportChatMarkdown },
        { label: 'Clear this chat', run: clearChat },
        { label: 'Keyboard shortcuts', hint: 'Ctrl+/', run: showShortcuts }
    ];
    const names = Object.keys((getGlobalData().projects) || {}).sort();
    for (const n of names) cmds.push({ label: 'Open project: ' + n, hint: 'project', run: () => openProject(n) });
    for (const p of (availableProviders || [])) cmds.push({ label: 'Connect ' + (p.label || p.id), hint: 'AI', run: () => connectProviderFromUI(p.id) });
    for (const t of listThemes()) cmds.push({ label: 'Theme: ' + t.label, hint: 'appearance', run: () => applyTheme(t.id) });
    return cmds;
}


let openContextPanel = null;
let genStart = 0, genEl = null;

function updateGenTimer(generating) {
    if (!genEl) {
        genEl = document.createElement('span');
        genEl.className = 'gen-timer';
        const slot = document.querySelector('.send-slot');
        if (slot) slot.insertBefore(genEl, slot.firstChild);
    }
    if (generating) {
        if (!genStart) genStart = Date.now();
        const s = Math.floor((Date.now() - genStart) / 1000);
        genEl.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0');
        genEl.style.display = '';
    } else {
        genStart = 0;
        genEl.style.display = 'none';
    }
}

// ---- event rows in the conversation (files, patches, commands) ----
function buildEventNode(msg) {
    const wrap = document.createElement('details');
    wrap.className = 'chat-event' + (msg.ok === false ? ' bad' : '') + (msg.detail ? '' : ' no-detail');
    const sum = document.createElement('summary');
    const dot = document.createElement('span'); dot.className = 'ev-dot';
    const kind = document.createElement('span'); kind.className = 'ev-kind'; kind.textContent = msg.kind || 'event';
    const text = document.createElement('span'); text.className = 'ev-text'; text.textContent = msg.text || '';   // untrusted: textContent
    text.title = msg.text || '';
    const time = document.createElement('span'); time.className = 'ev-time';
    time.textContent = new Date(msg.timestamp || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    sum.append(dot, kind, text, time);
    wrap.appendChild(sum);
    if (msg.detail) {
        const pre = document.createElement('pre');
        pre.className = 'ev-detail';
        pre.textContent = msg.detail;
        wrap.appendChild(pre);
    }
    return wrap;
}

function pushChatEvent(kind, text, detail, ok) {
    const msg = { role: 'event', kind, text: String(text || ''), detail: String(detail || '').slice(0, 1500), ok: ok !== false, timestamp: Date.now() };
    chatHistory.push(msg);
    saveChatHistoryToIDB(getGlobalData().currentProject, chatHistory);
    const panel = $('chatMessagesPanel');
    if (!panel) return;
    const ph = panel.querySelector(':scope > .empty-hero');
    if (ph) ph.remove();
    setEmptyMode(false);
    const last = panel.lastElementChild;
    let group = (last && last._evs) ? last : null;
    if (!group) { group = newEventGroup(); panel.appendChild(group); }
    addToEventGroup(group, msg);
}

// ---- message actions ----
// Hover tools on your own messages: Edit puts the text back in the box, Prompt shows what was really sent.
function attachUserTools(bubble, text, fullPrompt) {
    const editable = !!text && text !== 'Generated prompt';
    if (!editable && !fullPrompt) return;
    const tools = document.createElement('div');
    tools.className = 'msg-tools';
    if (editable) {
        const b = document.createElement('button');
        b.textContent = 'Edit';
        b.title = 'Put this message back in the box';
        b.addEventListener('click', () => {
            const input = $('chatInput');
            if (!input) return;
            input.value = text;
            autoGrow(input);
            input.focus();
            toast('Edit it and press Enter to send it again.');
        });
        tools.appendChild(b);
    }
    if (fullPrompt) {
        const p = document.createElement('button');
        p.textContent = 'Prompt';
        p.title = 'See the full prompt that was sent to the AI';
        p.addEventListener('click', () => {
            showModal('Full prompt', '<pre id="fullPromptPre" class="full-prompt-box"></pre>');
            const pre = $('fullPromptPre');
            if (pre) pre.textContent = fullPrompt;   // textContent: it contains project files
        });
        tools.appendChild(p);
    }
    bubble.appendChild(tools);
}

function attachReplyActions(bubble, msg) {
    const bar = document.createElement('div');
    bar.className = 'msg-actions';
    const mk = (label, title, fn) => {
        const b = document.createElement('button');
        b.textContent = label;
        b.title = title;
        b.addEventListener('click', fn);
        bar.appendChild(b);
    };
    mk('Parse', 'Parse this reply again (files, patches, commands)', () => {
        // An old reply must never run its actions without an explicit yes (F-057).
        let willAct = false;
        try { willAct = loopState.autoParse && hasExecutableActions(parseAgentResponse(msg.text || '')); } catch (e) { }
        if (willAct && !confirm('This reply contains actions. Parsing it will run them' +
            (loopState.enabled ? ' while the loop is running' : '') + '. Continue?')) return;
        workspaceStore.setKey('aiResponse', msg.text || '');
        lastCaptureStatus = 'manual';
        allowLoopOnParse = true;
        const p = $('parseBtn');
        if (p) p.click();
    });
    const lastAi = [...chatHistory].reverse().find(m => m.role === 'assistant');
    if (lastAi === msg) mk('Retry', 'Send the last prompt again', retryLastPrompt);
    bubble.appendChild(bar);
}

async function previewPrompt() {
    const t = await buildPrompt();
    $('promptOut').value = t;
    showPromptCard(t);
}

async function retryLastPrompt() {
    if (pendingRequestId) { toast('The AI is still answering.'); return; }
    if (!lastSentPrompt) { toast('No earlier prompt to resend.'); return; }
    await sendPromptGuarded(lastSentPrompt);
}

function exportChatMarkdown() {
    if (!chatHistory.length) { toast('Nothing to export yet.'); return; }
    const name = getGlobalData().currentProject || 'chat';
    const out = ['# ' + name + ' — chat export', ''];
    for (const m of chatHistory) {
        const when = new Date(m.timestamp || Date.now()).toLocaleString();
        if (m.role === 'user') { if (!m.hidden) out.push('## You · ' + when, '', m.text || '', ''); }
        else if (m.role === 'assistant') out.push('## AI · ' + when, '', m.text || '', '');
        else if (m.role === 'event') out.push('> ' + (m.kind || 'event') + ': ' + (m.text || ''), '');
    }
    downloadText(name + '-chat.md', out.join('\n'));
    toast('Chat exported');
}

function clearChat() {
    if (!chatHistory.length) { toast('The chat is already empty.'); return; }
    if (!confirm("Clear this project's chat history? Project memory is not affected.")) return;
    chatHistory = [];
    saveChatHistoryToIDB(getGlobalData().currentProject, chatHistory);
    renderChatHistory();
}

function showShortcuts() {
    showModal('Keyboard shortcuts', `
        <table class="kbd-table">
            <tr><td><kbd>Enter</kbd></td><td>Send</td></tr>
            <tr><td><kbd>Shift</kbd> <kbd>Enter</kbd></td><td>New line</td></tr>
            <tr><td><kbd>↑</kbd> / <kbd>↓</kbd></td><td>Previous / next prompt (empty box)</td></tr>
            <tr><td><kbd>/</kbd></td><td>Slash commands</td></tr>
            <tr><td><kbd>Ctrl</kbd> <kbd>K</kbd></td><td>Command palette</td></tr>
            <tr><td><kbd>Ctrl</kbd> <kbd>F</kbd></td><td>Search this chat</td></tr>
            <tr><td><kbd>Ctrl</kbd> <kbd>L</kbd></td><td>Focus the message box</td></tr>
            <tr><td><kbd>Ctrl</kbd> <kbd>B</kbd></td><td>Show / hide projects</td></tr>
            <tr><td><kbd>Ctrl</kbd> <kbd>J</kbd></td><td>Show / hide the workspace drawer</td></tr>
            <tr><td><kbd>Ctrl</kbd> <kbd>/</kbd></td><td>This list</td></tr>
            <tr><td><kbd>Esc</kbd></td><td>Close search, palette, menus</td></tr>
        </table>
        <p class="hint" style="margin-top:12px">Drop text files on the chat to add them to your next prompt.</p>`);
}

// The permission mode under the composer: Ask (every action waits for you) or Auto (actions run).
// One value shared with Settings → Automation → "Ask me before running"; kept in prefs across launches.
function syncPermLabel() {
  const el = $('permModeLabel');
  if (!el) return;
  const ask = !!loopState.requireApproval;
  el.textContent = ask ? 'Ask' : 'Auto';
  el.classList.toggle('ask', ask);
  el.setAttribute('aria-pressed', ask ? 'true' : 'false');
  el.title = ask
    ? 'Ask: every action waits for your approval. Click to switch to Auto.'
    : 'Auto: actions run without asking (outside-project and dangerous actions still ask or are blocked). Click to ask first.';
}

function setAskMode(ask) {
  ask = !!ask;
  loopState.requireApproval = ask;
  const legacy = $('loopRequireApproval');
  if (legacy) legacy.checked = ask;   // Settings reads this box
  setPref('askBeforeRun', ask);
  syncPermLabel();
}

function setupAppExtras() {
  applyPrefs();
  setAskMode(getPrefs().askBeforeRun);
    setupComposerState();

    const slashCommands = {
        preview: { hint: 'Show the prompt that would be sent next', run: previewPrompt },
        paste: { hint: 'Paste the AI reply by hand', run: () => { const b = $('pasteReplyBtn'); if (b) b.click(); } },
        loop: { hint: 'Stop the loop', run: () => { const b = $('loopStopBtn'); if (b) b.click(); } },
        stop: { hint: 'Stop the AI', run: () => { if (pendingRequestId) { const b = $('chatStopBtn'); if (b) b.click(); } else toast('Nothing is running.'); } },
        retry: { hint: 'Send the last prompt again', run: retryLastPrompt },
        clear: { hint: "Clear this project's chat", run: clearChat },
        export: { hint: 'Download the chat as Markdown', run: exportChatMarkdown },
        context: { hint: 'What is in each prompt', run: () => { if (openContextPanel) openContextPanel(); } },
        theme: {
            hint: 'Switch theme, e.g. /theme nord', args: true,
            run: (a) => {
                const t = listThemes().find(x => x.id === String(a).toLowerCase());
                if (t) applyTheme(t.id); else toast('Themes: ' + listThemes().map(x => x.id).join(', '));
            }
        },
        template: {
            hint: 'Pick a template, e.g. /template agent_start', args: true,
            run: (a) => {
                const ids = Array.from(($('template') || { options: [] }).options).map(o => o.value);
                if (a && ids.includes(a)) workspaceStore.setKey('template', a);
                else toast('Templates: ' + ids.join(', '));
            }
        },
        fresh: { hint: 'Send the full context in the next prompt (after opening a new chat by hand)', run: () => { forceFullNext(); toast('The next prompt will carry the full context.'); } },
        'add-dir': {
            hint: 'Allow a folder. No path = open picker. E.g. /add-dir /home/you/notes', args: true,
            run: async (a) => {
                const raw = String(a || '').trim();
                if (!raw) {
                    // No path typed: open the native folder picker.
                    const r = await pickFolderForPermission();
                    if (r.ok === true) {
                        const clean = r.path.replace(/\/+$/, '');
                        if (getAdditionalDirs().includes(clean)) { toast('Already allowed: ' + clean); return; }
                        try { addDirectory(r.path); toast('Folder allowed: ' + clean); }
                        catch (e) { toast(e.message); }
                    } else if (r.ok === false) {
                        toast(r.msg);
                    }
                    return;
                }
                const clean = raw.replace(/\/+$/, '');
                if (clean && getAdditionalDirs().includes(clean)) { toast('Already allowed: ' + clean); return; }
                try {
                    addDirectory(raw);
                    toast('Folder allowed: ' + clean);
                } catch (e) {
                    toast(e.message);
                }
            }
        },
        memory: {
  hint: 'Save project memory now (one extra turn)',
  run: async () => {
    if (pendingRequestId || loopState.enabled) { toast('Wait for the current work to finish.'); return; }
    loopState.pendingCompact = true;
    loopState.memorySaved = true;
    lastUserDisplayText = '';
    workspaceStore.setKey('template', 'compact');
    startLoop({ silent: true });
    const sent = await sendPromptGuarded(await buildPrompt(), { waitMs: 20000 });
    if (!sent) {
      loopState.pendingCompact = false; loopState.memorySaved = false;
      workspaceStore.setKey('template', 'agent_start');
      stopLoop();
    }
  }
},
help: { hint: 'Keyboard shortcuts', run: showShortcuts }
    };
      composerApi = setupComposer(slashCommands);
  // "+" button: pick files and add them to the next prompt (same path as drag-drop).
  const attachBtn = $('chatAttachBtn'), attachInput = $('chatAttachInput');
  if (attachBtn && attachInput && composerApi) {
    attachBtn.addEventListener('click', () => attachInput.click());
    attachInput.addEventListener('change', async () => {
      await composerApi.attachFiles(Array.from(attachInput.files || []));
      attachInput.value = '';
    });
  }
  const permLabel = $('permModeLabel');
  if (permLabel) permLabel.addEventListener('click', () => setAskMode(!loopState.requireApproval));
    openContextPanel = setupContextMeter({ getLastPrompt: () => lastSentPrompt, showModal });
    setupChatSearch();

    document.addEventListener('keydown', (e) => {
        if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
        if (!e.shiftKey && e.key.toLowerCase() === 'l') { e.preventDefault(); const i = $('chatInput'); if (i) i.focus(); }
        else if (!e.shiftKey && e.key === '/') { e.preventDefault(); showShortcuts(); }
    });

    // Tell me when a card that needs me appears (approval, questions, paste reply) and I am elsewhere.
    const actionHost = $('chatActionHost');
    if (actionHost) {
        new MutationObserver((muts) => {
            for (const m of muts) for (const n of m.addedNodes) {
                if (n.nodeType !== 1 || !n.classList.contains('action-card')) continue;
                if (n.id === 'promptCard' || n.id === 'reportCard') continue;   // cards I opened myself
                notify('Prometheus needs you', ((n.querySelector('.action-title, .action-card-title') || {}).textContent) || 'An action is waiting.');
            }
        }).observe(actionHost, { childList: true });
    }
    setupChatScroll();
    setupShortcuts();
    const openPalette = setupPalette(paletteCommands);
    const b = $('btnOpenPalette');
    if (b) b.addEventListener('click', openPalette);
}

async function init() {
    // CRITICAL FIX: Actually assign the loaded data to globalData
    setGlobalData(await migrateAndLoadGlobal());
    createChat(getGlobalData().currentProject);   // launch on the starting screen: an empty chat (reused if last time's was never used)

    // A different chat of the same project was opened (sidebar): load its transcript.
    window.addEventListener('chat-switched', async (e) => {
        const project = (e.detail && e.detail.project) || getGlobalData().currentProject;
        clearStreamingBubble();
        chatHistory = await loadChatHistoryFromIDB(project);
        resetChat('chat switched');          // the next prompt carries the full context again
        clearChanges();
        aiChatStale = true;                  // the AI page is not on this chat: the next send opens a fresh one
        lastCaptureStatus = 'unknown';
        const parsedBox = $('checklist');
        if (parsedBox) parsedBox.textContent = '';
        renderChatHistory();
        syncAiPageToChat();
        });
        window.addEventListener('project-switched', async (e) => {
        refreshSidebar();
        resetChat('project switched');
        clearChanges();
        aiChatStale = true;
        setMemoryDue(false);
        await restoreDirectoryHandle(); // folder handle belongs to the workspace
        refreshFolderButton();
        await loadPrometheusMd(); // PHASE 2: Load new project's memory
        const newProject = e.detail || getGlobalData().currentProject;
        chatHistory = await loadChatHistoryFromIDB(newProject);
        console.log('[Prometheus] Switched project; loaded chat history:', chatHistory.length, 'messages');
        renderChatHistory();
        syncAiPageToChat();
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
    chatHistory = await loadChatHistoryFromIDB(getGlobalData().currentProject);
    console.log('[Prometheus] Loaded chat history:', chatHistory.length, 'messages');
    renderChatHistory();

    populateTemplateSelect();
    setupSidebarToggles(); // §22 Phase 1: Wire up sidebar toggles
    setupPhase2Buttons();  // settings and tools buttons
    setupSidebar({
        canSwitch: () => !pendingRequestId && !loopState.enabled,
        isBusy: () => isBusy({ pendingRequestId, loopEnabled: loopState.enabled })
    });
    setupChatInput();      // §22 Phase 4: Wire chat input, template selector, provider picker
    initWorkspacePanel();
    setupDrawer();
    onChanges(() => document.querySelectorAll('.evg-chip').forEach(paintChip));
    setupLayoutResize();
    setupFileTree();
    initContext({ getChatKey: () => selectedTabId });
    refreshFolderButton();
    setupAppExtras();
    refreshSidebar();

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

        // A manual Parse continues the loop only when the caller opted in (F-057).
        const continueLoop = allowLoopOnParse;
        allowLoopOnParse = false;
        const parsed = parseAgentResponse($("aiResponse").value);
        lastParsed = parsed;
        if (parsed.agentState) {
            updateLastAgentState(JSON.stringify(parsed.agentState, null, 2));
        }
        renderChecklist(parsed);
        applyInterviewMemory(parsed);
        {
            const st = ((parsed.agentState && parsed.agentState.status) || parsed.status || '').toUpperCase();
            const loopHandles = loopState.autoParse && continueLoop;
            if (!loopHandles && st.indexOf('NEED_INFO') !== -1 && parsed.questions && parsed.questions.trim()) {
                showQuestionsCard(parsed.questions);
            }
        }
        // The loop handler performs parsing and requested-file loading itself.
        if (loopState.autoParse && continueLoop) {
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
    refreshHero();
    window.addEventListener('bridge-authenticated', refreshHero);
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
    // Terminal interrupt button
    const termInterruptBtn = $("terminalInterruptBtn");
    if (termInterruptBtn) {
        termInterruptBtn.addEventListener("click", interruptActiveCommand);
    }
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
                const nameEl = document.createElement('strong');
                nameEl.textContent = '🛠️ ' + tool.name;
                const descEl = document.createElement('p');
                descEl.className = 'hint';
                descEl.style.margin = '4px 0 8px';
                descEl.textContent = tool.description || '';
                const runEl = document.createElement('button');
                runEl.className = 'run-tool-btn';
                runEl.dataset.tool = tool.name;
                runEl.textContent = 'Run Tool';
                runEl.style.cssText = 'padding: 4px 10px; font-size: 12px; background: #1d4ed8; border-color: #3b82f6;';
                div.append(nameEl, descEl, runEl);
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
                                args[key] = getProjectPath();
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
    initUpdater();   // GitHub update check on the first authenticated bridge connection
    checkBridgeConnection(true);
}




// Turn end (no actions left): record the work, then decide memory from evidence.
// STATUS never drives this (F-055). Memory costs no extra turn unless the log is large (F-059).
async function finishTurn(turn) {
    const mutations = Number(loopState.taskMutations || 0);
    const journal = Array.isArray(loopState.taskJournal) ? loopState.taskJournal : [];
    const files = Array.isArray(loopState.taskFiles) ? loopState.taskFiles : [];
    const entry = taskJournalEntry(journal, files);
    if (entry && !loopState.journalRecorded) {
        loopState.journalRecorded = true;
        const prev = String(workspaceStore.get().sessionLog || '').trim();
        workspaceStore.setKey('sessionLog', prev ? prev + '\n\n' + entry : entry);
        scheduleSave();
    }
    const curTemplate = workspaceStore.get().template;
    const plan = memoryPlan({
        ended: true,
        mutations,
        autoCompact: loopState.autoCompact,
        isMemoryTurn: curTemplate === 'compact' || curTemplate === 'agent_intake',
        memorySaved: loopState.memorySaved,
        pendingCompact: loopState.pendingCompact,
        logTokens: estimateTokens(workspaceStore.get().sessionLog || ''),
        compactAtTokens: getContextSettings().memoryCompactTokens
    });
    if (plan === 'compact') {
        loopState.memorySaved = true;
        loopState.pendingCompact = true;
        workspaceStore.setKey('template', 'compact');
        updateLoopStatus('Saving project memory…');
        const prompt = await buildPrompt();
        const sent = await sendPrompt(prompt, { waitMs: 20000 });
        if (!sent) {
            loopState.pendingCompact = false;
            loopState.memorySaved = false;   // so a later task can retry
            workspaceStore.setKey('template', 'agent_start');
            stopLoop('⚠️ Could not send the memory-compact prompt. Loop stopped.');
        }
        return;
    }
    if (plan === 'defer') setMemoryDue(true);   // rides the next prompt
    loopState.pendingCompact = false;
    workspaceStore.setKey('template', 'agent_start');
    if (turn.kind === 'blocked') { stopLoop('🛑 AI reports BLOCKED. Respond manually.'); return; }
    if (mutations > 0 || journal.length > 0) {
        stopLoop(plan === 'defer' ? '✅ Task complete. Memory is saved with your next message.' : '✅ Task complete.');
        return;
    }
    loopState.enabled = false;   // a plain answer: end quietly
    updateLoopStatus('Reply ready.');
}
// ---------- Phase 7.5: Project Awareness ----------
async function handleResponseReceived() {
    updateLoopStatus("Parsing response...");
    for (const staleId of ['loopApprovalGate', 'questionsCard']) {
        const stale = $(staleId);
        if (stale) stale.remove();
    }
    const parsed = parseAgentResponse($("aiResponse").value);
    lastParsed = parsed;
    if (parsed.agentState) {
        updateLastAgentState(JSON.stringify(parsed.agentState, null, 2));
    }
    renderChecklist(parsed);
    applyInterviewMemory(parsed);

    // The memory-compact turn is the LAST turn of the task: we asked for it
    // ourselves after the AI reported DONE. End the loop here regardless of the
    // status wording in the memory reply, and clear the pending request so the
    // composer cannot stay stuck in "generating".
    if (loopState.pendingCompact) {
        loopState.pendingCompact = false;
        workspaceStore.setKey('template', 'agent_start');
        pendingRequestId = null;
        clearStreamingBubble();
        stopLoop('✅ Task complete. Project memory saved.');
        return;
    }

    // Structural control (Claude Code): actions present => continue; none => stop.
    // STATUS is only a hint (DONE => save memory, BLOCKED => stop), never the driver.
    const turn = decideTurn(parsed);
    if (turn.kind === 'question') {
        if (parsed.readFiles && parsed.readFiles.length) await loadRequestedFiles(parsed.readFiles);
        loopState.enabled = false;   // Send comes back while the AI waits; the card re-arms the loop
updateLoopStatus("The AI is asking questions. Answer in the card below.");
        showQuestionsCard(parsed.questions);
        return;
    }
    // done, stop or blocked: one evidence-based end path (F-055).
    if (turn.kind !== 'continue') { await finishTurn(turn); return; }
    // continue: reads first, then actions.
    if (parsed.readFiles && parsed.readFiles.length) {
        updateLoopStatus("Loading requested files...");
        const loadResult = await loadRequestedFiles(parsed.readFiles);
        if (loopState.autoReport) {
            let msg = $("reportOutput").value;
            const skipped = parsed.files.length || parsed.patches.length || parsed.commands.length ||
                (parsed.agentState && parsed.agentState.tool_calls && parsed.agentState.tool_calls.length);
            if (skipped) {
                msg += "\nNOTE: This response also contained files/patches/commands/tool_calls. " +
                    "They were NOT executed because you requested files first. Re-issue them in your next response if still needed.";
            }
            const sent = await buildAndSendReport(loadResult?.status || "failed", msg);
            if (sent) updateLoopStatus("File-read report sent. Waiting for AI...");
        }
        return;
    }
    if (loopState.autoExecute) {
        if (loopState.requireApproval) {
            updateLoopStatus("Awaiting your approval...");
            showApprovalGate(parsed);
        } else {
            updateLoopStatus("Auto-executing in 1.5s...");
            await sleep(1500);
            if (loopState.enabled) await executeLoopActions(parsed);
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
$("loopStopBtn").addEventListener("click", () => {
    stopLoop("emergency stop");
    abandonPendingRequest('loop stopped');
});
$("loopAutoParse").addEventListener("change", e => loopState.autoParse = e.target.checked);
$("loopAutoExecute").addEventListener("change", e => loopState.autoExecute = e.target.checked);
$("loopRequireApproval").addEventListener("change", e => setAskMode(e.target.checked));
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

    if (d.action === 'TRANSPORT_DOWN') {
        setTransport('Transport: bridge connection lost, reconnecting…', '#f87171');
        if (pendingRequestId) {
            abandonPendingRequest('bridge connection lost', { skipCancel: true });
            toast('Lost the connection to the bridge. Paste the reply by hand if the AI finished.');
        }
    }

    if (d.action === 'PING_RESULT') {
        if (Array.isArray(d.providers)) {
            availableProviders = d.providers;
        }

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
            // no toast: the composer already shows Stop and the timer
            themeEmit('send');
            lastTypedForRestore = '';
            if (d.tabId != null) freshSessionTabs.delete(d.tabId);   // the chat is no longer new
            commitPrompt();   // only now does the chat "remember" what this prompt carried

            // §22 Phase 3: Record user message.
            // `text` is what the user sees.
            // `fullPrompt` is the complete generated prompt, hidden behind an expander.
            if (!d.requestId || !chatHistory.some(m => m.role === 'user' && m.requestId === d.requestId)) {
                chatHistory.push(isMachinePrompt()
                    ? { role: 'user', hidden: true, kind: 'report', text: '', timestamp: Date.now(), requestId: d.requestId }   // kept for the "Worked for" time, never drawn
                    : { role: 'user', text: getUserDisplayText(), fullPrompt: lastSentPrompt, timestamp: Date.now(), requestId: d.requestId });
                saveChatHistoryToIDB(getGlobalData().currentProject, chatHistory);
                renderChatHistory();
            }

            // The typed text has been recorded; clear the one-shot marker.
            lastUserDisplayText = '';
            // The prompt that just went out included whatever was in CURRENT
            // CODE / DATA at build time. If that included an auto-loaded
            // REQUESTED FILES block, the file contents are now in the AI's
            // conversation history — keeping them in CURRENT CODE would
            // re-send the same data on every subsequent prompt. Clear the
            // block now; user-pasted code outside the markers is untouched.
            clearRequestedFilesBlock();
        } else {
            lastUserDisplayText = '';
            setTransport('Transport: ' + (d.error || 'send failed'), '#f87171');
            toast('Send failed: ' + (d.error || 'unknown'));
            themeEmit('error');
            const chatBox = $('chatInput');
            if (chatBox && !chatBox.value.trim() && lastTypedForRestore) {
                chatBox.value = lastTypedForRestore;
                autoGrow(chatBox);
            }
            if (!d.requestId || d.requestId === pendingRequestId) pendingRequestId = null;
            if (loopState.enabled) stopLoop('⚠️ Send failed: ' + (d.error || 'unknown') + '. Loop stopped.');
        }
    }

    if (d.action === "RECEIVE_RESPONSE") {
        const wasPending = !!pendingRequestId;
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
        pendingSince = 0;
        clearStreamingBubble(); // §22 Phase 3: final response replaces streaming bubble
        if (d.requestId && abandonedRequestIds.has(d.requestId)) {
            abandonedRequestIds.delete(d.requestId);
            if (d.captureReason !== 'Cancelled by user.' && typeof d.text === 'string' && d.text.trim() &&
                !chatHistory.some(m => m.role === 'assistant' && m.requestId === d.requestId)) {
                chatHistory.push({ role: 'assistant', text: d.text, timestamp: Date.now(), requestId: d.requestId, status: 'late' });
                saveChatHistoryToIDB(getGlobalData().currentProject, chatHistory);
                renderChatHistory();
                toast('A late reply arrived after you gave up on it. It is in the chat, not acted on: press Parse on it if you want it.');
            }
            return;
        }
        watchPendingAt = 0;
        watchLastProgress = 0;
        if (!wasPending && loopState.enabled && d.captureReason !== 'Cancelled by user.') {
            // Nothing is waiting for this reply but the loop is armed: acting on it could run actions twice (UV-38).
            if (typeof d.text === 'string' && d.text.trim() &&
                !chatHistory.some(m => m.role === 'assistant' && m.requestId === d.requestId)) {
                chatHistory.push({ role: 'assistant', text: d.text, timestamp: Date.now(), requestId: d.requestId, status: 'late' });
                saveChatHistoryToIDB(getGlobalData().currentProject, chatHistory);
                renderChatHistory();
            }
            toast('A reply arrived that nothing was waiting for. It is in the chat, not acted on: press Parse on it if you want it.');
            return;
        }
        if (d.captureReason === 'Cancelled by user.') {
            lastCaptureStatus = 'unknown';
            setTransport('Transport: stopped', '#94a3b8');
            return;
        }

        // §22 Step 2: Record assistant message in chat history
        noteReply(typeof d.text === 'string' ? d.text : '');
        if (typeof d.text === 'string' && d.text.trim()) {
            // Deduplicate: only add if we don't already have this requestId
            if (!d.requestId || !chatHistory.some(m => m.role === 'assistant' && m.requestId === d.requestId)) {
                chatHistory.push({
                    role: 'assistant',
                    text: d.text,
                    timestamp: Date.now(),
                    requestId: d.requestId,
                    status: d.captureStatus
                });
                saveChatHistoryToIDB(getGlobalData().currentProject, chatHistory);
                renderChatHistory();
            }
        }

        // Remember where this conversation lives on the AI site, so clicking the chat later can reopen it.
        if (d.captureStatus === 'complete' && typeof d.pageUrl === 'string' && d.pageUrl) {
            const proj = getGlobalData().currentProject;
            setChatAiUrl(proj, getActiveChatId(proj), d.pageUrl);
        }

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
            workspaceStore.setKey('aiResponse', capturedText);   // via the store: a plain DOM write never reaches it
            scheduleSave();
        }


        if (lastCaptureStatus !== "complete" || !capturedText.trim()) {
            showPasteReplyCard(capturedText);
            const reason = d.captureReason
                ? " " + d.captureReason
                : "";

            setTransport(
                "Transport: response requires review (" +
                lastCaptureStatus +
                ")",
                "#facc15"
            );

            if (loopState.enabled) {
                updateLoopStatus("⚠️ Capture incomplete. Review and parse manually.");
            }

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
        themeEmit('reply');
        if (!loopState.enabled) notify('Prometheus', 'The AI finished replying.');
        // Clean completion means the length-limit trouble is behind us.
        lengthLimitConsecutive = 0;

        if (loopState.enabled && loopState.autoParse) {
            handleResponseReceived().catch(error => {
                console.error("Automatic response handling failed:", error);
                updateLoopStatus("Response handling failed; inspect the console.");
                toast("Response handling failed. No further automatic step was started.");
            });
        } else {
            const autoParseBtn = $('parseBtn');
            if (autoParseBtn) autoParseBtn.click();
        }
    }

    // §22 Phase 3: Render streaming progress in the chat panel
    if (d.action === 'RESPONSE_PROGRESS') {
        if (d.tabId === selectedTabId) {
            watchLastProgress = Date.now();
            watchLastText = d.text || '';
            renderStreamingProgress(d.text || '', d.requestId);
        }
        return;
    }

    if (d.action === 'SESSION_STATE_CHANGED') {
        // Auto-dock is checked FIRST: it concerns the agent that just connected, not
        // which tab owns the session label. The guard below must not swallow it.
        if (autoDockAgentId != null && d.tabId === autoDockAgentId) {
            const agentId = autoDockAgentId;
            autoDockAgentId = null;
            clearTimeout(autoDockTimer);
            console.log('[Prometheus] Auto-dock: agent', agentId, 'reported', d.state);
            autoDockNow(agentId);
        }
        // Only the selected target may drive the session label; otherwise three open
        // chat tabs fight over one indicator.
        if (selectedTabId != null && d.tabId != null && d.tabId !== selectedTabId) return;
        if (d.tabId === selectedTabId) sessionSeq++;
        if (pendingRequestId && (d.state === 'busy' || d.state === 'needs_input')) watchLastAlive = Date.now();
        updateSessionStatus(d.state, d.reason, d.tabUrl, d.tabId);
        // Refresh the dropdown's per-tab [state] badges.
        if (Array.isArray(knownTabs) && knownTabs.length) {
            const t = knownTabs.find(x => x.tabId === d.tabId);
            if (t) { t.state = d.state; t.reason = d.reason; renderTargetTabs(knownTabs, selectedTabId); }
        }
    }

    if (d.action === 'SELECT_MODEL_RESULT') { if (modelWaiter) modelWaiter(d); return; }

    if (d.action === 'PAGE_INFO') {
        if (d.tabId !== selectedTabId) return;
        if (typeof d.model === 'string' && d.model !== pageModel) { pageModel = d.model; renderProviderPicker(); }
        // The chat's title follows the AI site's: only for a chat that already has messages, and only when this page is its conversation.
        if (typeof d.title === 'string' && d.title.trim() && !aiChatStale) {
            const proj = getGlobalData().currentProject, id = getActiveChatId(proj);
            const c = listChats(proj).find((x) => x.id === id);
            if (c && c.n > 0 && (!c.aiUrl || sameAiPage(c.aiUrl, d.url))) {
                if (!c.aiUrl && d.url) setChatAiUrl(proj, id, d.url);
                setChatAiTitle(proj, id, d.title);
            }
        }
        return;
    }

    if (d.action === 'SELECT_CHAT_RESULT') {
        if (selectWaiter) selectWaiter(d);
        return;
    }

    if (d.action === 'DOCK_STATE') {
        dockSeq++;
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

    if (d.action === 'DOCK_STATE' && !d.removed && d.stage === 'ready' && d.tabId === selectedTabId) {
        applyWantedModel().catch(() => { });   // the project page is open: make it use the picked model now
    }

    if (d.action === 'TARGET_CHANGED') {
        const previousSelectedTabId = selectedTabId;
        // selectedTabId may be explicitly null (all agents closed). Clear our
        // copy so the picker/guard do not keep referring to a dead agent.
        if (d.selectedTabId == null) { selectedTabId = null; pageModel = ''; }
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
            pendingSince = 0;
            lastCaptureStatus = 'unknown';
        }
    }

    if (d.action === 'SESSION_INFO') {
        console.log('[Prometheus] Session probe:', d);
        if (d.newSession) {
            freshSessionTabs.add(d.tabId);
            if (d.tabId === selectedTabId) aiChatStale = false;   // the AI page is already on a new chat
            resetChat('new chat detected');
            if (d.tabId === selectedTabId) loadPrometheusMd();   // disk -> store, before the next prompt
        } else {
            freshSessionTabs.delete(d.tabId);
        }
    }

    if (d.action === 'CONNECT_PROVIDER_RESULT') {
        if (!d.ok) {
            toast('Provider connect failed: ' + (d.error || 'unknown'));
            setTransport('Transport: provider connect failed', '#f87171');
        } else {
            setTransport('Transport: provider connected', '#4ade80');
            pingTransport();
            if (d.reused) applyWantedModel().catch(() => { });   // already connected: just switch the model, keep the conversation
            else if (d.agentId != null) scheduleAutoDock(d.agentId);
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
    resetChat('length-limit recovery');
    lastSentPrompt = await buildPrompt();   // the new chat needs the FULL context, not an update

    const prompt = buildLengthLimitReloadPrompt(pendingThinkingTail, pendingPartialAnswer);
    pendingThinkingTail = null;
    pendingPartialAnswer = null;

    $("promptOut").value = prompt;
    pendingRequestId = 'forge_ll_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    lastCaptureStatus = 'unknown';

    setTransport('Transport: sending resume prompt…', '#facc15');
    const sentOk = await sendPromptGuarded(prompt, { waitMs: 20000, remember: false });
    if (!sentOk) {   // nothing went out: do not leave the composer stuck on the placeholder request id
        pendingRequestId = null;
        setTransport('Transport: resume prompt not sent. Click Send to retry.', '#f87171');
    }
}
// ---------- End length-limit recovery ----------

// The ONE place that sends a prompt to the target agent. Used by the Send
// button, by loop.js (via transport.js) and by length-limit recovery, so the
// session check, dock guard and requestId correlation always apply.
// opts.waitMs: how long to wait for the session to become sendable.
// opts.remember: false for recovery prompts, so lastSentPrompt stays the original.
let lastSentPrompt = '';
let lastUserDisplayText = ''; // §22 Phase 3: exact text typed by the user; Phase 4 input will fill this
let pendingSince = 0;          // when the current prompt was dispatched (stall watchdog base)

async function sendPromptGuarded(promptText, opts = {}) {
    const deadline = Date.now() + Math.max(opts.waitMs || 0, 6000);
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

    const staleGate = $('loopApprovalGate');
    if (staleGate) staleGate.remove();   // actions from an older reply must not run after a new prompt
    if (opts.remember !== false) lastSentPrompt = promptText;
    let outgoing = promptText;
    if (freshSessionTabs.has(selectedTabId) &&
        !outgoing.includes('=== NEW CHAT ===') &&
        !outgoing.includes('=== INTERRUPTED SESSION RECOVERY ===')) {
        outgoing = newChatNotice() + outgoing;
    }
    pendingRequestId = 'forge_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
    pendingSince = Date.now();
    lastCaptureStatus = "unknown";
    watchPendingAt = Date.now();
    watchLastText = '';
    watchLastProgress = 0;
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
    const projectName = getProjectName();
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
    const currentProject = getProjectName();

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
        for (let i = 0; i < 120; i++) {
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
    abandonPendingRequest('capture cancelled', { skipCancel: true });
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
// If the first ping was missed, retry quickly until the provider list is known.
[300, 1200, 3000, 6000].forEach((ms) => setTimeout(() => { if (!availableProviders.length) pingTransport(); }, ms));
initWsTransport();
init();
window.loopState = loopState;