// forge/js/main.js
import { $, toast, copyText, downloadText, autoGrow, sleep, setTransport, updateLoopStatus, askUser } from './ui/dom.js';
import { bindElement, workspaceStore, loadLargeFieldsFromIDB, saveLargeFieldsToIDB, clearAllLargeFieldsIDB, loadChatHistoryFromIDB, saveChatHistoryToIDB, renameProjectInIDB } from './core/store.js';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import {
    stateFields, defaultProjectState,
    getGlobalData, setGlobalData, clearAllData, saveGlobal,
    migrateAndLoadGlobal, getCurrentState,
    loadCurrentStateToUI, scheduleSave, switchProject, loadStarter,
    updateLastAgentState, deleteProject
} from './core/state.js';
import { buildPrompt, populateTemplateSelect, newChatNotice } from './core/prompts.js';
import { parseAgentResponse } from './core/parser.js';
import {
    bridgeSettings, loadSettings, saveSettings, bridgeHeaders,
    checkBridgeConnection, executeCommand, findProjectPath,
    loadRequestedFiles, loadProjectTree,
    clearRequestedFilesBlock,
    showTerminal, hideTerminal, interruptActiveCommand,
    newJobId, postRun, fetchTools, executeTool, fetchFileContent
} from './agent/bridge.js';
import {
    getProjectDirHandle, restoreDirectoryHandle, selectProjectDirectory,
    ensureProjectDir, writeFileByPath, applyPatch,
    writeAllFiles, applyAllPatches, readFileByPath
} from './core/filesystem.js';
import {
    loopState, startLoop, stopLoop, buildAndSendReport,
    executeLoopActions, showApprovalGate
} from './agent/loop.js';
import { setPromptSender, sendPrompt } from './agent/transport.js';
import { initWsTransport } from './agent/ws-transport.js';
import { listThemes, applyTheme, currentThemeId } from '../themes/index.js';
import { setupPalette } from './ui/palette.js';
import { initContext, commitPrompt, resetChat, noteReply, forceFullNext } from './context/index.js';
import { setupFolderPanel } from './ui/folder-panel.js';
import { setupChatSearch } from './ui/chat-search.js';
import { setupComposer } from './ui/composer.js';
import { setupContextMeter } from './ui/context-meter.js';
import { getPrefs, setPref, applyPrefs, notify } from './ui/prefs.js';

import { openSettings } from './ui/settings.js';
import { openTools } from './ui/tools-modal.js';
import { setupDrawer } from './ui/drawer.js';
import { setGenerating as themeSetGenerating, emit as themeEmit, themeString } from '../themes/index.js';

let lastParsed = null;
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
            const ok = await checkBridgeConnection(true);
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
        linkFolder: async () => {
            await selectProjectDirectory();
            const h = getProjectDirHandle();
            return h ? { ok: true, msg: 'Linked: ' + h.name } : { ok: false, msg: 'No folder linked (cancelled or permission refused)' };
        },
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

function openSettingsModal() {
    openSettings({ showModal, actions: settingsActions() });
}

// Old version, no longer used. Delete when you are happy with the new one.
function openSettingsModalLegacy() {
    showModal('Settings', `
        <div class="settings-group">
            <div class="section-label">Appearance</div>
            <label class="field-caption" for="setTheme">Theme</label>
            <select id="setTheme"></select>
            <p class="hint">Changes colors, message style and the input box. More themes: see js/themes.js.</p>
            <label class="field-caption" for="setFontSize">Text size</label>
            <select id="setFontSize"><option value="13">Small</option><option value="14">Normal</option><option value="15">Large</option><option value="16">Extra large</option></select>
            <label class="field-caption" for="setWidth">Chat width</label>
            <select id="setWidth"><option value="680">Narrow</option><option value="800">Normal</option><option value="960">Wide</option><option value="1180">Extra wide</option></select>
            <label class="settings-row"><input type="checkbox" id="setNotify"> Desktop notification when the AI needs me (only when this window is not focused)</label>
            <label class="settings-row"><input type="checkbox" id="setSound"> Play a sound with it</label>
        </div>
        <div class="settings-group">
            <div class="section-label">Bridge connection</div>
            <label class="field-caption" for="setBridgeUrl">Bridge URL</label>
            <input id="setBridgeUrl" type="text">
            <label class="field-caption" for="setBridgeToken">Bridge token</label>
            <input id="setBridgeToken" type="password" placeholder="Paste the contents of ~/.config/qwen-cockpit/bridge-token">
            <div class="settings-row">
                <button id="setTestBridge">Test bridge</button>
                <span id="setBridgeStatus" class="hint"></span>
            </div>
        </div>
        <div class="settings-group">
            <div class="section-label">Project folder</div>
            <p class="hint">Prometheus needs the folder twice: a path for running commands, and a linked folder for writing files. Both must be the same folder.</p>
            <label class="field-caption" for="setProjectPath">Path for commands</label>
            <input id="setProjectPath" type="text" placeholder="/home/you/projects/my-app">
            <div class="settings-row">
                <button id="setFindPath">Find by name</button>
                <button id="setLoadTree">Load project tree</button>
            </div>
            <div class="settings-row">
                <button id="setSelectDir">Link folder for writing files…</button>
                <span id="setDirStatus" class="hint"></span>
            </div>
        </div>
        <div class="settings-group">
            <div class="section-label">Auto-loop options</div>
            <label class="settings-row"><input type="checkbox" id="setLoopAutoParse"> Auto-parse replies</label>
            <label class="settings-row"><input type="checkbox" id="setLoopAutoExecute"> Auto-execute actions</label>
            <label class="settings-row"><input type="checkbox" id="setLoopRequireApproval"> Ask me before running</label>
            <label class="settings-row"><input type="checkbox" id="setLoopAutoReport"> Send results back to the AI automatically</label>
            <div class="settings-row"><span class="field-caption">Max retries</span><input id="setLoopMaxRetries" type="text" style="width:60px"></div>
        </div>
        <div class="settings-group">
            <div class="section-label">Memory (PROMETHEUS.md)</div>
            <div class="settings-row">
                <button id="setLoadMd">Load from folder</button>
                <button id="setSaveMd">Save to folder</button>
                <button id="setReloadCtx">Reload context</button>
            </div>
        </div>
        <div class="settings-group">
            <div class="section-label">AI page and starter</div>
            <div class="settings-row">
                <button id="setDock">Dock &amp; sync project</button>
                <button id="setStarter">Load starter</button>
            </div>
        </div>
        <div class="settings-group">
            <div class="section-label">Backup</div>
            <div class="settings-row">
                <button id="setExport">Export</button>
                <button id="setImport">Import</button>
                <button id="setClearAll">Clear all data</button>
            </div>
        </div>
    `);

    const legacy = (id) => $(id);
    const mirrorInput = (modalId, legacyId) => {
        const m = $(modalId), l = legacy(legacyId);
        if (!m || !l) return;
        m.value = l.value;
        m.addEventListener('input', () => {
            l.value = m.value;
            l.dispatchEvent(new Event('input', { bubbles: true }));
        });
        m.addEventListener('change', () => {
            l.value = m.value;
            l.dispatchEvent(new Event('change', { bubbles: true }));
        });
    };
    mirrorInput('setBridgeUrl', 'bridgeUrl');
    mirrorInput('setBridgeToken', 'bridgeToken');
    mirrorInput('setProjectPath', 'projectPath');

    const proxy = (modalId, legacyId) => {
        const m = $(modalId);
        if (m) m.addEventListener('click', () => { const l = legacy(legacyId); if (l) l.click(); });
    };
    proxy('setTestBridge', 'testBridgeBtn');
    proxy('setFindPath', 'findPathBtn');
    proxy('setLoadTree', 'loadTreeBtn');
    proxy('setSelectDir', 'selectDirBtn');
    proxy('setLoadMd', 'loadMdBtn');
    proxy('setSaveMd', 'saveMdBtn');
    proxy('setReloadCtx', 'reloadContextBtn');
    proxy('setDock', 'dockBtn');
    proxy('setStarter', 'starterBtn');
    proxy('setExport', 'exportBtn');
    proxy('setClearAll', 'clearBtn');
    const importBtn = $('setImport');
    if (importBtn) importBtn.addEventListener('click', () => { const f = $('importFile'); if (f) f.click(); });

    for (const [modalId, legacyId] of [
        ['setLoopAutoParse', 'loopAutoParse'],
        ['setLoopAutoExecute', 'loopAutoExecute'],
        ['setLoopRequireApproval', 'loopRequireApproval'],
        ['setLoopAutoReport', 'loopAutoReport']
    ]) {
        const m = $(modalId), l = legacy(legacyId);
        if (!m || !l) continue;
        m.checked = l.checked;
        m.addEventListener('change', () => {
            l.checked = m.checked;
            l.dispatchEvent(new Event('change', { bubbles: true }));
        });
    }
    mirrorInput('setLoopMaxRetries', 'loopMaxRetries');

    const prefsNow = getPrefs();
    const fsSel = $('setFontSize'), wdSel = $('setWidth'), ntBox = $('setNotify'), sdBox = $('setSound');
    if (fsSel) { fsSel.value = String(prefsNow.fontSize); fsSel.addEventListener('change', () => setPref('fontSize', Number(fsSel.value))); }
    if (wdSel) { wdSel.value = String(prefsNow.width); wdSel.addEventListener('change', () => setPref('width', Number(wdSel.value))); }
    if (ntBox) { ntBox.checked = !!prefsNow.notify; ntBox.addEventListener('change', () => setPref('notify', ntBox.checked)); }
    if (sdBox) { sdBox.checked = !!prefsNow.sound; sdBox.addEventListener('change', () => setPref('sound', sdBox.checked)); }

    const themeSel = $('setTheme');
    if (themeSel) {
        for (const t of listThemes()) {
            const o = document.createElement('option');
            o.value = t.id;
            o.textContent = t.label;
            themeSel.appendChild(o);
        }
        themeSel.value = currentThemeId();
        themeSel.addEventListener('change', () => applyTheme(themeSel.value));
    }

    // Keep the status texts live while the modal is open.
    const mirror = setInterval(() => {
        const bs = $('setBridgeStatus');
        if (!bs) { clearInterval(mirror); return; }
        bs.textContent = (legacy('bridgeStatus') || {}).textContent || '';
        $('setDirStatus').textContent = (legacy('dirStatus') || {}).textContent || '';
    }, 400);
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

// Old version, no longer used. Delete when you are happy with the new one.
function openToolsModalLegacy() {
    const cards = Array.from(document.querySelectorAll('#pluginList > div'));
    showModal('Tools & plugins', '<div id="toolsModalBody"></div>');
    const body = $('toolsModalBody');
    if (!body) return;

    if (!cards.length) {
        const p = document.createElement('p');
        p.className = 'placeholder-text';
        p.textContent = 'No tools loaded yet. Open Settings and check that the bridge token is correct.';
        body.appendChild(p);
        return;
    }

    for (const card of cards) {
        const name = ((card.querySelector('strong') || {}).textContent || 'Plugin').trim();
        const desc = ((card.querySelector('p') || {}).textContent || (card.querySelector('.hint') || {}).textContent || '').trim();
        const runBtn = card.querySelector('.run-tool-btn');

        const row = document.createElement('div');
        row.className = 'tool-card';

        const info = document.createElement('div');
        const title = document.createElement('div');
        title.className = 'tool-card-title';
        title.textContent = name;
        info.appendChild(title);
        if (desc) {
            const d = document.createElement('div');
            d.className = 'hint';
            d.textContent = desc;
            info.appendChild(d);
        }
        row.appendChild(info);

        if (runBtn) {
            const b = document.createElement('button');
            b.textContent = 'Run';
            b.addEventListener('click', () => runBtn.click());
            row.appendChild(b);
        }
        body.appendChild(row);
    }

    const con = $('pluginConsole');
    if (con) {
        const label = document.createElement('div');
        label.className = 'section-label';
        label.style.padding = '12px 0 6px';
        label.textContent = 'Plugin log';
        const pre = document.createElement('pre');
        pre.className = 'full-prompt-box';
        pre.textContent = con.textContent;
        body.appendChild(label);
        body.appendChild(pre);
    }
}

function hideModal() {
    const modal = $('activeModal');
    if (modal) modal.remove();
}

// --- Project List Rendering ---
function renderProjectList() {
    const panel = $('projectListPanel');
    if (!panel) return;
    panel.innerHTML = '';

    const data = getGlobalData();
    const projectNames = Object.keys(data.projects || {}).sort();

    const titleHost = $('agentTabsContainer');
    if (titleHost) {
        titleHost.textContent = '';
        const t = document.createElement('button');
        t.className = 'topbar-title';
        t.textContent = welcomeMode ? '' : (data.currentProject || 'Prometheus');
        t.title = 'Close project and go back to the start screen';
        t.style.display = welcomeMode ? 'none' : '';
        t.addEventListener('click', showWelcome);
        titleHost.appendChild(t);
    }

    if (projectNames.length === 0) {
        panel.innerHTML = '<p class="placeholder-text">No projects yet.</p>';
        return;
    }

    for (const name of projectNames) {
        const item = document.createElement('div');
        item.className = 'project-item' + (name === data.currentProject ? ' active' : '');
        item.dataset.project = name;

        const nameEl = document.createElement('span');
        nameEl.className = 'project-item-name';
        nameEl.textContent = name;

        const menuBtn = document.createElement('button');
        menuBtn.className = 'project-item-menu';
        menuBtn.textContent = '⋯';
        menuBtn.title = 'Project options';

        // Click project name to switch
        item.addEventListener('click', () => {
            enterProject();
            if (name !== data.currentProject) {
                switchProject(name);
                toast(`Switched to ${name}`);
            }
        });

        // Click "..." to show context menu
        menuBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            showProjectMenu(name, e);
        });

        item.appendChild(nameEl);
        item.appendChild(menuBtn);
        panel.appendChild(item);
    }
}

// --- Project Context Menu ---
let activeContextMenu = null;

function showProjectMenu(projectName, event) {
    // Remove any existing menu
    hideContextMenu();

    const menu = document.createElement('div');
    menu.className = 'context-menu';
    menu.style.left = event.clientX + 'px';
    menu.style.top = event.clientY + 'px';

    // Rename option
    const renameBtn = document.createElement('button');
    renameBtn.className = 'context-menu-item';
    renameBtn.textContent = '✏️ Rename';
    renameBtn.addEventListener('click', () => {
        hideContextMenu();
        renameProject(projectName);
    });

    // Delete option
    const deleteBtn = document.createElement('button');
    deleteBtn.className = 'context-menu-item danger';
    deleteBtn.textContent = '🗑️ Delete';
    deleteBtn.addEventListener('click', () => {
        hideContextMenu();
        confirmDeleteProject(projectName);
    });

    menu.appendChild(renameBtn);
    menu.appendChild(deleteBtn);
    document.body.appendChild(menu);
    activeContextMenu = menu;

    // Adjust position if menu goes off-screen
    const rect = menu.getBoundingClientRect();
    if (rect.right > window.innerWidth) {
        menu.style.left = (window.innerWidth - rect.width - 8) + 'px';
    }
    if (rect.bottom > window.innerHeight) {
        menu.style.top = (window.innerHeight - rect.height - 8) + 'px';
    }

    // Close on click outside
    setTimeout(() => {
        document.addEventListener('click', hideContextMenu);
    }, 0);
}

function hideContextMenu() {
    if (activeContextMenu) {
        activeContextMenu.remove();
        activeContextMenu = null;
    }
    document.removeEventListener('click', hideContextMenu);
}

// --- Rename Project ---
async function renameProject(oldName) {
    const newName = await askUser(`Rename "${oldName}" to:`, oldName);
    if (!newName || newName.trim() === '' || newName.trim() === oldName) return;

    const trimmed = newName.trim();
    const data = getGlobalData();

    if (data.projects[trimmed]) {
        alert('A project with that name already exists.');
        return;
    }

    // Put the current big fields on disk first, then move them with the name.
    if (data.currentProject === oldName) {
        await saveLargeFieldsToIDB(oldName, getCurrentState());
    }
    await renameProjectInIDB(oldName, trimmed);

    // Move project data to new name
    data.projects[trimmed] = data.projects[oldName];
    delete data.projects[oldName];

    // Update currentProject if it was the renamed one
    if (data.currentProject === oldName) {
        data.currentProject = trimmed;
    }

    saveGlobal(data);
    renderProjectList();
    renderProjectSelect(); // Update the legacy dropdown too
    toast(`Renamed to "${trimmed}"`);
}

// --- Delete Project (with confirmation) ---
async function confirmDeleteProject(name) {
    const data = getGlobalData();
    if (Object.keys(data.projects).length <= 1) {
        alert('Cannot delete the last project.');
        return;
    }
    if (confirm(`Delete project "${name}"? This cannot be undone.`)) {
        await deleteProject(name);
        renderProjectList();
        toast(`Deleted "${name}"`);
    }
}

// --- Create Project (from sidebar or empty state) ---
async function createProjectFromUI() {
    const name = await askUser('Enter new project name:');
    if (!name || !name.trim()) return;
    const trimmed = name.trim();
    const data = getGlobalData();
    if (data.projects[trimmed]) {
        alert('Project already exists.');
        return;
    }
    data.projects[trimmed] = { ...defaultProjectState };
    await switchProject(trimmed);
    renderProjectList();
    renderProjectSelect();
    enterProject();
    toast(`Created "${trimmed}"`);
}

// --- Empty State ---
function showEmptyState() {
    const empty = $('emptyStatePanel');
    const chat = $('chatArea');
    if (empty) empty.style.display = 'flex';
    if (chat) chat.style.display = 'none';
}

function hideEmptyState() {
    if (welcomeMode) return;
    const empty = $('emptyStatePanel');
    const chat = $('chatArea');
    if (empty) empty.style.display = 'none';
    if (chat) chat.style.display = 'flex';
}

// ============================================
// Start screen (welcome mode), file tree, sidebar resizing
// ============================================
let welcomeMode = true;

function showWelcome() {
    welcomeMode = true;
    renderWelcomeRecent();
    showEmptyState();
    for (const id of ['leftSidebar', 'rightSidebar']) {
        const el = $(id);
        if (el) el.classList.add('collapsed');
    }
    renderProjectList();
}

function enterProject() {
    if (!welcomeMode) return;
    welcomeMode = false;
    hideEmptyState();
    const left = $('leftSidebar');
    if (left) left.classList.remove('collapsed');
    renderProjectList();
    refreshFileTree();
}

function openProjectByName(name) {
    enterProject();
    if (name !== getGlobalData().currentProject) switchProject(name);
    else refreshFileTree();
}

function renderWelcomeRecent() {
    const host = $('welcomeRecent');
    if (!host) return;
    host.textContent = '';
    const data = getGlobalData();
    const names = Object.keys(data.projects || {}).sort();
    if (!names.length) return;
    // Last-used project first.
    names.sort((a, b) => (b === data.currentProject) - (a === data.currentProject));

    const label = document.createElement('div');
    label.className = 'section-label';
    label.style.padding = '0 0 4px';
    label.textContent = 'Open a project';
    host.appendChild(label);

    for (const name of names) {
        const b = document.createElement('button');
        b.className = 'welcome-project';
        b.textContent = name + (name === data.currentProject ? '   (last opened)' : '');
        b.addEventListener('click', () => openProjectByName(name));
        host.appendChild(b);
    }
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
    if (!host || welcomeMode) return;

    const cwd = String(workspaceStore.get().projectPath || '').trim();
    lastTreePath = cwd;

    if (!cwd) {
        if (title) title.textContent = 'Files';
        treeMessage(host, 'No folder set for this project yet.', 'Set folder…', openSettingsModal);
        return;
    }
    if (title) title.textContent = cwd.split('/').filter(Boolean).pop() || cwd;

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
            row.className = 'tree-line' + (/\/\s*$/.test(line) ? ' dir' : '');
            row.textContent = line; // textContent: file names are untrusted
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
        });
    } catch (e) { /* no listen(): the refresh button still works */ }
}

// ---- Resizable sidebars, remembered between launches ----
const LAYOUT_KEY = 'prometheus-ui-layout';

function setupLayoutResize() {
    const root = document.documentElement;
    const app = $('appContainer');
    const cssVar = { left: '--sidebar-width', right: '--right-sidebar-width' };
    const limits = { left: [200, 560], right: [280, 720] };

    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LAYOUT_KEY) || '{}') || {}; } catch (e) { saved = {}; }
    const persist = () => { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(saved)); } catch (e) { } };
    const apply = (side, px) => root.style.setProperty(cssVar[side], px + 'px');

    for (const side of ['left', 'right']) {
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
    wire('resizerRight', 'right');
}

// --- Wire up Phase 2 buttons ---
function setupPhase2Buttons() {
    // Sidebar: New Project
    const btnNew = $('btnNewProject');
    if (btnNew) btnNew.addEventListener('click', createProjectFromUI);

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

    // Empty State buttons
    const btnEmptyCreate = $('btnEmptyCreate');
    if (btnEmptyCreate) btnEmptyCreate.addEventListener('click', createProjectFromUI);

    const btnEmptyOpen = $('btnEmptyOpen');
    if (btnEmptyOpen) {
        btnEmptyOpen.addEventListener('click', () => {
            const leftSidebar = $('leftSidebar');
            openSettingsModal();
        });
    }

    // Show empty state if no projects exist
    const data = getGlobalData();
    if (Object.keys(data.projects || {}).length === 0) {
        showEmptyState();
    } else {
        hideEmptyState();
    }
}

// ============================================
// §22 Phase 4: Chat input, template selector, provider picker
// ============================================

function setupChatInput() {
    const input = $('chatInput');
    const sendBtn = $('chatSendBtn');
    const templateHost = $('templateSelectHost');
    const templateSelect = $('template');

    // Move the existing template selector into the new input bar.
    // This keeps all old template logic working unchanged.
    if (templateHost && templateSelect && templateSelect.parentElement !== templateHost) {
        templateHost.appendChild(templateSelect);
    }

    if (input) {
        autoGrow(input);

        input.addEventListener('input', () => {
            autoGrow(input);
        });

        input.addEventListener('keydown', async (e) => {
            if (e.key === 'Enter' && !e.shiftKey) {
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
            const c = $('cancelCaptureBtn');
            if (c) c.click();
        });
    }

    const pasteBtn = $('pasteReplyBtn');
    if (pasteBtn) {
        pasteBtn.addEventListener('click', () => showPasteReplyCard(workspaceStore.get().aiResponse || ''));
    }

    const providerBtn = $('providerPickerBtn');
    if (providerBtn) {
        providerBtn.title = 'Click: choose an agent. Right-click: close the current AI page.';
        providerBtn.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            if (selectedTabId == null) { toast('No AI page is open.'); return; }
            window.postMessage({ type: 'FROM_COCKPIT', action: 'CLOSE_AGENT', tabId: selectedTabId }, '*');
            toast('Closing AI page…');
        });
        providerBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleProviderMenu();
        });
    }

    const providerDot = $('providerStatusDot');
    if (providerDot) {
        providerDot.addEventListener('click', () => {
            if (providerDot.classList.contains('red')) {
                showProviderDebugModal();
            }
        });
    }

    // Close provider menu when clicking anywhere else.
    document.addEventListener('click', () => {
        const menu = $('providerMenu');
        if (menu) menu.classList.remove('open');
    });

    renderProviderPicker();
    renderProviderStatus();
}

async function sendChatInput() {
    if (composerApi && await composerApi.trySlash(($('chatInput') || {}).value || '')) return;
    const input = $('chatInput');
    if (!input) return;

    if (pendingRequestId) {
        toast('The AI is still answering. Wait for it, or press Stop.');
        return;
    }

    const typed = input.value.trim();
    lastTypedForRestore = typed;

    // After the loop sends a report, the template stays on "agent_report" (or
    // "compact"). A new typed task needs the normal start template.
    if (typed) {
        const tpl = workspaceStore.get().template;
        if (tpl === 'agent_report' || tpl === 'compact') {
            workspaceStore.setKey('template', 'agent_start');
        }
    }

    if (typed) {
        // The visible chat message is exactly what the user typed.
        lastUserDisplayText = typed;

        // For now, typed chat messages become the TASK field.
        // Phase 5/6 may introduce a richer message model.
        workspaceStore.setKey('task', typed);
        scheduleSave();
    } else {
        lastUserDisplayText = workspaceStore.get().task || '';
    }

    // Build the real prompt from the existing prompt system.
    let promptText = '';
    if (typed) {
        await loadProjectTree({ silent: true });   // the old Build button did this; keep the manifest fresh
        promptText = await buildPrompt();
    } else {
        promptText = $("promptOut").value || await buildPrompt();
    }

    const sent = await sendPromptGuarded(promptText);

    if (sent && typed && composerApi) composerApi.remember(typed);
    if (sent && typed) {
        input.value = '';
        autoGrow(input);
    }
}

function toggleProviderMenu() {
    const menu = $('providerMenu');
    if (!menu) return;
    menu.classList.toggle('open');
}

function renderProviderPicker() {
    const btn = $('providerPickerBtn');
    const menu = $('providerMenu');
    if (!btn || !menu) return;

    const current = knownTabs.find(t => t.tabId === selectedTabId);

    if (current) {
        const providerMeta = availableProviders.find(p => p.id === current.provider);
        btn.textContent = providerMeta
            ? providerMeta.label
            : `${current.provider || 'agent'} · ${current.title || 'AI tab'}`;
    } else {
        btn.textContent = 'Connect provider';
    }

    menu.innerHTML = '';

    const providers = (availableProviders && availableProviders.length)
        ? availableProviders
        : knownTabs.map(t => ({
            id: t.provider,
            label: t.provider || t.title || 'Agent',
            connected: true
        }));

    if (!providers.length) {
        const item = document.createElement('div');
        item.className = 'context-menu-item';
        item.style.cursor = 'default';
        item.style.opacity = '0.75';
        item.textContent = 'No providers available.';
        menu.appendChild(item);
        renderProviderStatus();
        return;
    }

    for (const p of providers) {
        const connectedAgent = knownTabs.find(t => t.provider === p.id);
        const isSelected = !!(connectedAgent && connectedAgent.tabId === selectedTabId);

        const item = document.createElement('button');
        item.className = 'context-menu-item' + (isSelected ? ' active' : '');

        item.textContent = `${p.label || p.id}${p.note ? ' — ' + p.note : ''}`;

        item.addEventListener('click', (e) => {
            e.stopPropagation();
            menu.classList.remove('open');
            connectProviderFromUI(p.id);
        });

        menu.appendChild(item);
    }

    renderProviderStatus();
}

function connectProviderFromUI(providerId) {
    setTransport('Transport: connecting provider…', '#facc15');
    window.postMessage({
        type: 'FROM_COCKPIT',
        action: 'CONNECT_PROVIDER',
        providerId: providerId
    }, '*');
}

function renderProviderStatus() {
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

function fillAssistantBubble(bubble, text, streaming) {
    bubble.textContent = '';
    const s = summarizeReply(text);

    const metaParts = [s.status, ...s.bits].filter(Boolean);
    if (metaParts.length && !streaming) {
        const meta = document.createElement('div');
        meta.className = 'reply-meta';
        meta.textContent = metaParts.join(' · ');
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
    sum.textContent = 'Show full reply';
    const full = document.createElement('div');
    full.className = 'full-reply-body';
    full.innerHTML = DOMPurify.sanitize(marked.parse(String(text || '')));
    if (openReplies.has(String(text || ''))) { details.open = true; sum.textContent = 'Hide full reply'; }
    details.appendChild(sum);
    details.appendChild(full);
    details.addEventListener('toggle', () => {
        sum.textContent = details.open ? 'Hide full reply' : 'Show full reply';
        if (details.open) openReplies.add(String(text || '')); else openReplies.delete(String(text || ''));
    });
    bubble.appendChild(details);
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
function abandonPendingRequest(reason) {
if (!pendingRequestId) return;
console.warn('[Prometheus] Abandoning pending request:', reason);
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

function getUserDisplayText() {
    if (!(lastUserDisplayText && lastUserDisplayText.trim())) {
        const tpl = workspaceStore.get().template;
        if (tpl === 'agent_report') return 'Action report sent to the AI';
        if (tpl === 'compact') return 'Saving project memory…';
    }
    // Phase 4's chat input will set lastUserDisplayText to exactly what the user typed.
    // Until then, use the current TASK as the human-readable message.
    if (lastUserDisplayText && lastUserDisplayText.trim()) {
        return lastUserDisplayText.trim();
    }

    const task = workspaceStore.get().task || '';
    if (task.trim()) {
        return task.trim();
    }

    // Old prompt-builder workflow: no explicit user chat line exists yet.
    // Show a short label and keep the real generated prompt behind the expander.
    return 'Generated prompt';
}

// §22 Step 3 / Phase 3: Render chat history safely into the new chat panel
function renderChatHistory() {
    const panel = $('chatMessagesPanel');
    if (!panel) return;

    clearStreamingBubble();
    panel.innerHTML = '';

    if (chatHistory.length === 0) {
        panel.innerHTML = '<p class="placeholder-text">No messages yet. Send a prompt to begin.</p>';
        return;
    }

    for (const msg of chatHistory) {
        const row = document.createElement('div');

        if (msg.role === 'user') {
            row.className = 'chat-row user';

            const bubble = document.createElement('div');
            bubble.className = 'chat-bubble user';

            // Show only the user-facing text, not the full generated prompt.
            // For old history entries that stored the full prompt in `text`,
            // collapse them to a short label and expose the full prompt below.
            let userDisplay = msg.text || '';
            if (!msg.fullPrompt && userDisplay.length > 300) {
                userDisplay = 'Generated prompt';
            }
            bubble.textContent = userDisplay;
            attachEditButton(bubble, userDisplay);

            // If we stored the full generated prompt, add an expander button.
            const fullPrompt = msg.fullPrompt || (msg.text && msg.text.length > 300 ? msg.text : '');
            if (fullPrompt && fullPrompt !== userDisplay) {
                const details = document.createElement('details');
                details.className = 'full-prompt-details';

                const summary = document.createElement('summary');
                summary.className = 'full-prompt-summary';
                summary.textContent = '🔍 View full generated prompt';

                const fullBox = document.createElement('pre');
                fullBox.className = 'full-prompt-box';
                fullBox.textContent = fullPrompt; // textContent is safe

                details.appendChild(summary);
                details.appendChild(fullBox);
                bubble.appendChild(details);
            }

            row.appendChild(bubble);

        } else if (msg.role === 'event') {
            row.className = 'chat-row event';
            row.appendChild(buildEventNode(msg));
        } else if (msg.role === 'assistant') {
            row.className = 'chat-row assistant';

            const bubble = document.createElement('div');
            bubble.className = 'chat-bubble assistant';

            // SECURITY: parse markdown, then sanitize.
            fillAssistantBubble(bubble, msg.text || '', false);
            attachCopyButton(bubble, msg.text || '');
            attachReplyActions(bubble, msg);

            row.appendChild(bubble);
        }

        panel.appendChild(row);
    }

    panel.scrollTop = panel.scrollHeight;
}

// Capture completion is separate from transport connectivity and session readiness.
// Manually pasted/edited response text is treated as user-provided input.
let lastCaptureStatus = "unknown";
// Stall watchdog: when the prompt went out, and when text last streamed in.
// Independent of the page's session state, because SETTLING reports "busy".
let watchPendingAt = 0;
let watchLastProgress = 0;

// Correlation: the requestId of the prompt we are currently waiting on.
// Responses carrying any other requestId are ignored, so a stray capture from
// another tab (or a late capture from an abandoned turn) cannot drive the loop.
let pendingRequestId = null;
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
    const projectName = $("projectSelect") ? $("projectSelect").value : '';
    if (!projectName) return;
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
        how.textContent = 'Click the Main tab at the very top to open the AI page, do what it asks (for example pick one of two replies), then come back. Prometheus continues by itself.';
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
            this.emit('commandExecuted', { command: cmd, cwd: cwd, result: data });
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
                <button id="wsTermInterrupt" title="Send Ctrl+C (SIGINT) to the running process" style="background: #7c2d12; border-color: #9a3412; color: #fecaca;">Stop</button>
                <button id="wsTermClear" title="Clear terminal output">Clear</button>
                <button id="wsTermMax" title="Make the terminal big (Esc to restore)">⤢ Maximize</button>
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
    const wsBuildPromptBtn = $('wsBuildPromptBtn');
    const wsParseBtn = $('wsParseBtn');
    const wsWriteFilesBtn = $('wsWriteFilesBtn');
    const wsApplyPatchesBtn = $('wsApplyPatchesBtn');
    const wsLoopToggleBtn = $('wsLoopToggleBtn');
    const wsReportBtn = $('wsReportBtn');
    if (wsReportBtn) {
        wsReportBtn.addEventListener('click', () => showReportCard($('reportOutput') ? $('reportOutput').value : ''));
    }

    if (wsBuildPromptBtn) {
        wsBuildPromptBtn.addEventListener('click', async () => {
            await loadProjectTree({ silent: true });
            $("promptOut").value = await buildPrompt();
            showPromptCard($("promptOut").value);
        });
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

    if (wsLoopToggleBtn) {
        const loopLabel = wsLoopToggleBtn.querySelector('.btn-label');
        const syncLoopButton = () => {
            const on = !!loopState.enabled;
            wsLoopToggleBtn.classList.toggle('on', on);
            if (loopLabel) loopLabel.textContent = on ? 'Auto-loop: ON' : 'Auto-loop';

            const banner = $('loopBanner');
            if (banner) {
                banner.style.display = on ? 'flex' : 'none';
                const bt = $('loopBannerText');
                if (bt) bt.textContent = ($('loopStatus') || {}).textContent || 'Loop: armed';
                const stopBtn = $('loopBannerStop');
                if (stopBtn) stopBtn.onclick = () => { const b = $('loopStopBtn'); if (b) b.click(); };
            }
        };
        wsLoopToggleBtn.addEventListener('click', () => {
            const loopToggleBtn = $('loopToggleBtn');
            if (loopToggleBtn) loopToggleBtn.click();
            syncLoopButton();
        });
        // The loop can also stop by itself (DONE, errors), so watch the legacy loop controls.
        const loopWatch = new MutationObserver(syncLoopButton);
        for (const id of ['loopToggleBtn', 'loopStatus']) {
            const el = $(id);
            if (el) loopWatch.observe(el, { childList: true, characterData: true, subtree: true, attributes: true });
        }
        syncLoopButton();
    }
}

// Right sidebar: three tabs (Reply / Activity / Terminal) so each gets the full height.
function setupWorkspaceTabs() {
    const panel = $('workspacePanel');
    if (!panel || $('wsTabs')) return;

    const prev = panel.previousElementSibling;
    if (prev && prev.classList.contains('section-label')) prev.remove();

    const defs = [
        { id: 'reply', label: 'Reply', nodes: [$('checklist')] },
        { id: 'activity', label: 'Activity', nodes: [$('workspaceFeed')] },
    ];

    const bar = document.createElement('div');
    bar.className = 'ws-tabs';
    bar.id = 'wsTabs';
    panel.before(bar);

    const tabs = {}, panes = {};
    let active = 'reply';

    function show(id) {
        if (!panes[id]) return;
        active = id;
        for (const k of Object.keys(panes)) {
            panes[k].classList.toggle('active', k === id);
            tabs[k].classList.toggle('active', k === id);
        }
        tabs[id].classList.remove('has-new');
    }
    function flag(id) {
        if (id !== active && tabs[id]) tabs[id].classList.add('has-new');
    }

    for (const d of defs) {
        const pane = document.createElement('div');
        pane.className = 'ws-pane';
        d.nodes.forEach(n => { if (n) pane.appendChild(n); });
        panel.appendChild(pane);
        panes[d.id] = pane;

        const tab = document.createElement('button');
        tab.className = 'ws-tab';
        tab.textContent = d.label;
        tab.addEventListener('click', () => show(d.id));
        bar.appendChild(tab);
        tabs[d.id] = tab;
    }
    show('reply');
    window.showWsTab = show;

    // Terminal: docked at the bottom of the sidebar, visible on every tab.
    const term = $('workspaceTerminal');
    if (term) {
        panel.after(term);
        const maxBtn = $('wsTermMax');
        const clearBtn = $('wsTermClear');
        const setMax = (on) => {
            term.classList.toggle('maximized', on);
            if (maxBtn) maxBtn.textContent = on ? '⤡ Restore' : '⤢ Maximize';
        };
        if (maxBtn) maxBtn.addEventListener('click', () => setMax(!term.classList.contains('maximized')));
        if (clearBtn) clearBtn.addEventListener('click', () => { const o = $('wsTerminalOut'); if (o) o.textContent = ''; });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && term.classList.contains('maximized')) setMax(false);
        });
    }

    // Parsed a reply -> jump to it. Other events only light a dot on their tab.
    window.CockpitAPI.on('responseParsed', (p) => {
        show('reply');
        const hasActions = p && ((p.files || []).length || (p.patches || []).length || (p.commands || []).length);
        const rs = $('rightSidebar');
        if (hasActions && rs) rs.classList.remove('collapsed');
    });
    for (const ev of ['fileWritten', 'patchApplied', 'commandExecuted']) {
        window.CockpitAPI.on(ev, () => flag('activity'));
    }
    // A command starts -> show its live output.
    const origShow = window.showWorkspaceTerminal;
    window.showWorkspaceTerminal = function (command) {
        if (origShow) origShow(command);
        const rs = $('rightSidebar');
        if (rs) rs.classList.remove('collapsed');
    };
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
window.CockpitAPI.on('commandExecuted', (data) => {
    if (!loopState.enabled) toast('Command finished. Press "Report results" to send the output to the AI.');
    const status = data.result.code === 0 ? '✅' : '❌';
    addActivity('command', `Command ${status}`, `$ ${data.command}`);
    {
        const r = data.result || {};
        const out = ((r.stdout || '') + (r.stderr ? '\n' + r.stderr : '')).trim();
        pushChatEvent('command', data.command + '   (exit ' + r.code + ')', out.slice(-1500), r.code === 0);
    }
});
// -------------------------------------------------------------------




// --- PHASE 2: PROMETHEUS.md ---
const PROMETHEUS_MD_PATH = 'PROMETHEUS.md';

import { formatPrometheusMd, parsePrometheusMd } from './core/prometheus-md.js';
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
    hint.textContent = 'Click the Main tab at the very top to open the AI page, copy the full answer, paste it here, then continue. Prometheus will treat it as the reply.';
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

        pendingRequestId = null;
        clearStreamingBubble();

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

        // The existing Parse handler also continues the loop when it is armed.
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
    hint.textContent = 'Type your answer after each "A:" line, then send. The loop stays armed.';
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
        const generating = !!pendingRequestId;
        const send = $('chatSendBtn'), stop = $('chatStopBtn'), box = $('chatInputBox');
        if (send) send.style.display = generating ? 'none' : 'grid';
        if (stop) stop.style.display = generating ? 'grid' : 'none';
        if (box) box.classList.toggle('generating', generating);
        updateGenTimer(generating);
        if (!generating) { stallShown = false; }
        else if (!stallShown && watchPendingAt) {
            const waited = Date.now() - watchPendingAt;
            const quiet = Date.now() - (watchLastProgress || watchPendingAt);
            // (a) the page says it is idle while we are still waiting, or
            // (b) nothing has streamed for a long time, whatever the page claims.
            const idleReady = lastSessionState === 'ready' && waited > 20000;
            const silent = waited > 60000 && quiet > 45000;
if (idleReady || silent) {
stallShown = true;
abandonPendingRequest(idleReady ? 'reply lost — the AI page is idle' : 'reply lost — no response is arriving');
toast('No reply is arriving. Paste it by hand to continue.');
showPasteReplyCard('');
}
        }
        themeSetGenerating(generating);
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
    area.appendChild(down);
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
        if (!(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
        const k = e.key.toLowerCase();
        if (k === 'b') { e.preventDefault(); const b = $('btnToggleLeft'); if (b) b.click(); }
        else if (k === 'j') { e.preventDefault(); const b = $('btnToggleRight'); if (b) b.click(); }
    });
}

function paletteCommands() {
    const click = (id) => () => { const el = $(id); if (el) el.click(); };
    const cmds = [
        { label: 'New project', run: createProjectFromUI },
        { label: 'Back to the start screen', run: showWelcome },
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
        { label: loopState.enabled ? 'Stop auto-loop' : 'Start auto-loop', run: click('wsLoopToggleBtn') },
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
    for (const n of names) cmds.push({ label: 'Open project: ' + n, hint: 'project', run: () => openProjectByName(n) });
    for (const p of (availableProviders || [])) cmds.push({ label: 'Connect ' + (p.label || p.id), hint: 'AI', run: () => connectProviderFromUI(p.id) });
    for (const t of listThemes()) cmds.push({ label: 'Theme: ' + t.label, hint: 'appearance', run: () => applyTheme(t.id) });
    return cmds;
}

function setupBannerApproval() {
    const banner = $('loopBanner'), stop = $('loopBannerStop'), legacy = $('loopRequireApproval');
    if (!banner || !stop || !legacy) return;
    const lab = document.createElement('label');
    lab.className = 'banner-ask';
    const cb = document.createElement('input');
    cb.type = 'checkbox';
    cb.checked = legacy.checked;
    lab.append(cb, document.createTextNode(' Ask me before running'));
    banner.insertBefore(lab, stop);
    cb.addEventListener('change', () => { legacy.checked = cb.checked; legacy.dispatchEvent(new Event('change', { bubbles: true })); });
    legacy.addEventListener('change', () => { cb.checked = legacy.checked; });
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
    const ph = panel.querySelector(':scope > .placeholder-text');
    if (ph) ph.remove();
    const row = document.createElement('div');
    row.className = 'chat-row event';
    row.appendChild(buildEventNode(msg));
    panel.appendChild(row);
}

// ---- message actions ----
function attachEditButton(bubble, text) {
    if (!text || text === 'Generated prompt' || /^(Action report|Saving project memory)/.test(text)) return;
    const b = document.createElement('button');
    b.className = 'msg-edit';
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
    bubble.appendChild(b);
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
        if (loopState.enabled && !confirm('The loop is armed: parsing continues the loop with this reply. Continue?')) return;
        workspaceStore.setKey('aiResponse', msg.text || '');
        lastCaptureStatus = 'manual';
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
        if (m.role === 'user') out.push('## You · ' + when, '', m.text || '', '');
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

function setupAppExtras() {
    applyPrefs();
    setupComposerState();

    const slashCommands = {
        preview: { hint: 'Show the prompt that would be sent next', run: previewPrompt },
        paste: { hint: 'Paste the AI reply by hand', run: () => { const b = $('pasteReplyBtn'); if (b) b.click(); } },
        loop: { hint: 'Turn the auto-loop on or off', run: () => { const b = $('wsLoopToggleBtn'); if (b) b.click(); } },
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
        help: { hint: 'Keyboard shortcuts', run: showShortcuts }
    };
    composerApi = setupComposer(slashCommands);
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

    // Populate workspace dropdown
    renderProjectSelect();
    window.addEventListener('project-switched', async (e) => {
        renderProjectSelect();
        renderProjectList(); // §22 Phase 2: Update sidebar highlight
        resetChat('project switched');
        requestDock(false);
        await restoreDirectoryHandle(); // folder handle belongs to the workspace
        await loadPrometheusMd(); // PHASE 2: Load new project's memory
        const newProject = e.detail || getGlobalData().currentProject;
        chatHistory = await loadChatHistoryFromIDB(newProject);
        console.log('[Prometheus] Switched project; loaded chat history:', chatHistory.length, 'messages');
        renderChatHistory();
        hideEmptyState(); // §22 Phase 2: Show chat when a project is active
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
    setupPhase2Buttons();  // §22 Phase 2: Wire up project list, empty state, modals
    renderProjectList();   // §22 Phase 2: Render the sidebar project list
    setupChatInput();      // §22 Phase 4: Wire chat input, template selector, provider picker
    initWorkspacePanel();
    setupDrawer();
    setupLayoutResize();
    setupFileTree();
    initContext({ getChatKey: () => selectedTabId });
    setupFolderPanel({ actions: settingsActions() });
    setupBannerApproval();
    setupAppExtras();
    showWelcome();  // §22 Phase 6: Wire up the right sidebar workspace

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
        {
            const st = ((parsed.agentState && parsed.agentState.status) || parsed.status || '').toUpperCase();
            const loopHandles = loopState.enabled && loopState.autoParse;
            if (!loopHandles && st.indexOf('NEED_INFO') !== -1 && parsed.questions && parsed.questions.trim()) {
                showQuestionsCard(parsed.questions);
            }
        }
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

        showQuestionsCard(parsed.questions);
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
$("loopStopBtn").addEventListener("click", () => {
stopLoop("emergency stop");
abandonPendingRequest('loop stopped');
});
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
            toast('Prompt sent to AI tab');
            themeEmit('send');
            lastTypedForRestore = '';
            if (d.tabId != null) freshSessionTabs.delete(d.tabId);   // the chat is no longer new
            commitPrompt();   // only now does the chat "remember" what this prompt carried

            // §22 Phase 3: Record user message.
            // `text` is what the user sees.
            // `fullPrompt` is the complete generated prompt, hidden behind an expander.
            if (!d.requestId || !chatHistory.some(m => m.role === 'user' && m.requestId === d.requestId)) {
                chatHistory.push({
                    role: 'user',
                    text: getUserDisplayText(),
                    fullPrompt: lastSentPrompt,
                    timestamp: Date.now(),
                    requestId: d.requestId
                });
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
        watchPendingAt = 0;
        watchLastProgress = 0;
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
            toast("Reply captured and parsed.");
            const autoParseBtn = $('parseBtn');
            if (autoParseBtn) autoParseBtn.click();
        }
    }

    // §22 Phase 3: Render streaming progress in the chat panel
    if (d.action === 'RESPONSE_PROGRESS') {
        if (d.tabId === selectedTabId) {
            watchLastProgress = Date.now();
            renderStreamingProgress(d.text || '', d.requestId);
        }
        return;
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
        // First state from a freshly connected agent = its content script is alive.
        // That is the safe moment to dock it to the current project.
        if (autoDockAgentId != null && d.tabId === autoDockAgentId) {
            const agentId = autoDockAgentId;
            autoDockAgentId = null;
            clearTimeout(autoDockTimer);
            autoDockNow(agentId);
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
            pendingSince = 0;
            lastCaptureStatus = 'unknown';
        }
    }

    if (d.action === 'SESSION_INFO') {
        console.log('[Prometheus] Session probe:', d);
        if (d.newSession) {
            freshSessionTabs.add(d.tabId);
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
            if (d.agentId != null) scheduleAutoDock(d.agentId);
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
    await sendPromptGuarded(prompt, { waitMs: 20000, remember: false });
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
    pendingSince = Date.now();
    lastCaptureStatus = "unknown";
    watchPendingAt = Date.now();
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
abandonPendingRequest('capture cancelled');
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