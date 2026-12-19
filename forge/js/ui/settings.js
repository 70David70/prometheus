// forge/js/ui/settings.js  —  Settings modal: sections, status lines, visible results.
import { $ } from './dom.js';
import { listThemes, applyTheme, currentThemeId } from '../../themes/index.js';
import { getPrefs, setPref } from './prefs.js';
import { getContextSettings, setContextSetting } from '../context/settings.js';
import { getAdditionalDirs, addDirectory, removeDirectory, getPermissionMode, setPermissionMode, getReadDirs, removeReadDir } from '../core/permissions.js';
import { pickFolderForPermission, getRunTimeout, setRunTimeout } from '../agent/bridge.js';
import { TOKEN_PATH_HINT, CONFIG_DIR_NAME } from '../core/brand.js';
import { getUpdateStatus, saveUpdateConfig, checkForUpdates, showUpdateCard } from './updater.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const stamp = () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
let lastSection = 'appearance';

function setStatus(node, kind, msg) {
  node.className = 'set-status ' + kind;
  node.textContent = '';
  node.append(
    el('span', 'set-ico', kind === 'ok' ? '✓' : kind === 'bad' ? '✕' : kind === 'run' ? '' : '•'),
    el('span', '', kind === 'run' ? msg : msg + '  ·  ' + stamp())
  );
}

function head(pane, title, desc) {
  const h = el('div', 'set-head');
  h.append(el('h3', '', title), el('p', '', desc));
  pane.append(h);
}

function row(parent, title, desc) {
  const r = el('div', 'set-row');
  const text = el('div', 'set-text');
  text.append(el('div', 'set-title', title));
  if (desc) text.append(el('div', 'set-desc', desc));
  const status = el('div', 'set-status');
  text.append(status);
  const ctrl = el('div', 'set-ctrl');
  r.append(text, ctrl);
  parent.append(r);
  return { ctrl, status };
}

// A button with a visible result: spinner while it works, then green check or red cross with the reason.
function actionRow(parent, { title, desc, label, danger, run, after }) {
  const { ctrl, status } = row(parent, title, desc);
  const b = el('button', danger ? 'danger' : '', label);
  ctrl.append(b);
  b.addEventListener('click', async () => {
    b.disabled = true;
    setStatus(status, 'run', 'Working…');
    let res;
    try { res = await run(); } catch (e) { res = { ok: false, msg: e.message }; }
    if (res === undefined || res === true) res = { ok: true, msg: 'Done' };
    if (res === false) res = { ok: false, msg: 'Failed' };
    setStatus(status, res.ok === true ? 'ok' : res.ok === false ? 'bad' : 'info', res.msg || (res.ok ? 'Done' : 'Failed'));
    if (after) after();
    b.disabled = false;
  });
}

function toggleRow(parent, { title, desc, get, set }) {
  const { ctrl } = row(parent, title, desc);
  const lab = el('label', 'switch');
  const cb = el('input');
  cb.type = 'checkbox';
  cb.checked = !!get();
  cb.addEventListener('change', () => set(cb.checked));
  lab.append(cb, el('span', 'knob'));
  ctrl.append(lab);
}

function segRow(parent, { title, desc, options, get, set }) {
  const { ctrl } = row(parent, title, desc);
  const seg = el('div', 'seg');
  for (const [v, l] of options) {
    const b = el('button', String(get()) === String(v) ? 'active' : '', l);
    b.addEventListener('click', () => {
      set(v);
      seg.querySelectorAll('button').forEach((x) => x.classList.toggle('active', x === b));
    });
    seg.append(b);
  }
  ctrl.append(seg);
}

// A text field whose value is mirrored into the hidden legacy input (which does the real saving).
function fieldRow(parent, { title, desc, legacyId, type, placeholder }) {
  const { ctrl } = row(parent, title, desc);
  ctrl.classList.add('wide');
  const input = el('input');
  input.type = type || 'text';
  input.placeholder = placeholder || '';
  const l = $(legacyId);
  if (l) {
    input.value = l.value;
    input.addEventListener('input', () => { l.value = input.value; l.dispatchEvent(new Event('input', { bubbles: true })); });
    input.addEventListener('change', () => { l.value = input.value; l.dispatchEvent(new Event('change', { bubbles: true })); });
  }
  ctrl.append(input);
  if (type === 'password') {
    const eye = el('button', '', 'Show');
    eye.addEventListener('click', () => { input.type = input.type === 'password' ? 'text' : 'password'; eye.textContent = input.type === 'password' ? 'Show' : 'Hide'; });
    ctrl.append(eye);
  }
  return input;
}

function pillCard(parent) {
  const card = el('div', 'set-card');
  const pill = el('span', 'pill');
  const sub = el('div', 'set-desc');
  card.append(pill, sub);
  parent.append(card);
  return (kind, title, msg) => { pill.className = 'pill ' + kind; pill.textContent = title; sub.textContent = msg || ''; };
}

// ---------------- sections ----------------
function buildAppearance(pane) {
  head(pane, 'Appearance', 'Themes change colors, message style, the input box and can add animations.');
  const grid = el('div', 'theme-grid');
  const cur = currentThemeId();
  for (const t of listThemes()) {
    const v = t.vars || {};
    const card = el('button', 'theme-card' + (t.id === cur ? ' active' : ''));
    const prev = el('div', 'theme-prev');
    prev.style.background = v['--bg-primary'] || '#121315';
    for (const [w, c] of [['70%', v['--text-primary'] || '#ccc'], ['45%', v['--accent-blue-light'] || '#8aa9ff']]) {
      const bar = el('i'); bar.style.width = w; bar.style.background = c; prev.append(bar);
    }
    card.append(prev, el('span', '', t.label));
    card.addEventListener('click', () => {
      applyTheme(t.id);
      grid.querySelectorAll('.theme-card').forEach((c) => c.classList.toggle('active', c === card));
    });
    grid.append(card);
  }
  pane.append(grid);
  pane.append(el('p', 'set-desc', 'Make your own: copy forge/themes/_template, rename it, add its id to THEME_IDS in forge/themes/index.js.'));

  const p = getPrefs();
  segRow(pane, { title: 'Text size', options: [[13, 'Small'], [14, 'Normal'], [15, 'Large'], [16, 'XL']], get: () => p.fontSize, set: (v) => setPref('fontSize', Number(v)) });
  segRow(pane, { title: 'Chat width', options: [[680, 'Narrow'], [800, 'Normal'], [960, 'Wide'], [1180, 'XL']], get: () => p.width, set: (v) => setPref('width', Number(v)) });
  segRow(pane, { title: 'Animations', desc: 'Full plays animations even when Windows is set to reduce motion. Reduced turns them off.', options: [['full', 'Full'], ['reduced', 'Reduced']], get: () => p.motion, set: (v) => setPref('motion', v) });
  toggleRow(pane, { title: 'Desktop notifications', desc: 'When the AI needs you or finishes, only while this window is not focused.', get: () => p.notify, set: (v) => setPref('notify', v) });
  toggleRow(pane, { title: 'Notification sound', get: () => p.sound, set: (v) => setPref('sound', v) });
}

function buildConnection(pane, a) {
  head(pane, 'Connection', 'How Forge talks to the local bridge that runs commands and reads files.');
  const show = pillCard(pane);
  const check = async () => {
    show('run', 'Checking…', '');
    const r = await a.testBridge();
    show(r.ok ? 'ok' : 'bad', r.ok ? 'Connected' : 'Not connected', r.msg);
    return r;
  };
  fieldRow(pane, { title: 'Bridge address', desc: 'Normally http://127.0.0.1:4321', legacyId: 'bridgeUrl' });
  fieldRow(pane, { title: 'Bridge token', desc: 'Run  cat ' + TOKEN_PATH_HINT + '  in a terminal and paste the result.', legacyId: 'bridgeToken', type: 'password' });
  actionRow(pane, { title: 'Test connection', desc: 'Checks the address and the token.', label: 'Test', run: check });
  check();
}

function buildProject(pane, a) {
  head(pane, 'Project folder', 'The folder where commands run and files are written. Normally set by "Open folder…" in the sidebar.');
  const show = pillCard(pane);
  const refresh = () => {
    const p = String(($('projectPath') || {}).value || '').trim();
    p ? show('ok', 'Ready: ' + (p.split(/[\\/]+/).filter(Boolean).pop() || p), 'Commands run and files are written in ' + p + '. Linking the browser folder is only a fallback.')
      : show('warn', 'No folder set', 'Pick the project folder (sidebar: Open folder…) or type the path below.');
  };
  refresh();
  const pathInput = fieldRow(pane, { title: 'Path for commands', desc: 'Absolute path, e.g. /home/you/projects/my-app', legacyId: 'projectPath' });
  const syncPath = () => { pathInput.value = ($('projectPath') || {}).value || ''; };
  actionRow(pane, { title: 'Find folder by name', desc: 'Searches your home folder for a directory with that name and fills the path above.', label: 'Find…', run: () => a.findPath(), after: syncPath });
  actionRow(pane, { title: 'Load project tree', desc: 'Puts the file list into the AI context (FILE MANIFEST).', label: 'Load tree', run: () => a.loadTree() });
  actionRow(pane, { title: 'Link folder', desc: 'Pick your project folder. This also sets the command path above automatically.', label: 'Link folder…', run: () => a.linkFolder(), after: () => { refresh(); syncPath(); } });
}

function buildPermissions(pane) {
  head(pane, 'Permissions', 'Extra folders the AI may access besides the project. Read & write folders allow both; read-only folders allow reads only. Dangerous commands are always blocked.');
  segRow(pane, {
    title: 'Permission mode',
    desc: 'Ask me: a card appears when the AI wants to read or write outside the allowed folders, and Allow remembers the folder (a read consent is read-only). Allowed folders only: such access is refused until you add the folder here.',
    options: [['manual', 'Ask me'], ['auto', 'Allowed folders only']],
    get: () => getPermissionMode(),
    set: (v) => setPermissionMode(v)
  });

  const dirRow = (dir, onRemove) => {
    const r = el('div', 'set-row');
    const text = el('div', 'set-text');
    const t = el('div', 'set-title', dir);
    t.style.wordBreak = 'break-all';
    text.append(t);
    const ctrl = el('div', 'set-ctrl');
    const b = el('button', 'danger', 'Remove');
    b.addEventListener('click', onRemove);
    ctrl.append(b);
    r.append(text, ctrl);
    return r;
  };

  const writeLabel = el('div', 'set-title', 'Read & write folders');
  writeLabel.style.margin = '10px 0 4px';
  pane.append(writeLabel);
  const listHost = el('div');
  pane.append(listHost);
  const readLabel = el('div', 'set-title', 'Read-only folders');
  readLabel.style.margin = '14px 0 4px';
  pane.append(readLabel);
  const readListHost = el('div');
  pane.append(readListHost);

  const renderList = () => {
    listHost.textContent = '';
    const dirs = getAdditionalDirs();
    if (!dirs.length) {
      const p = el('p', 'set-desc', 'No read & write folders yet. The AI can only write inside the project folder.');
      p.style.margin = '0 0 6px';
      listHost.append(p);
    } else {
      for (const dir of dirs) listHost.append(dirRow(dir, () => { removeDirectory(dir); renderList(); }));
    }
    readListHost.textContent = '';
    const rdirs = getReadDirs().filter((d) => !dirs.includes(d));
    if (!rdirs.length) {
      const p = el('p', 'set-desc', 'No read-only folders yet. Allowing a read outside the project adds one here.');
      p.style.margin = '0 0 6px';
      readListHost.append(p);
    } else {
      for (const dir of rdirs) readListHost.append(dirRow(dir, () => { removeReadDir(dir); renderList(); }));
    }
  };
  renderList();

  const { ctrl, status } = row(pane, 'Add a read & write folder', 'Pick a folder or type a full path. This grants read AND write; read-only folders are added by the read consent card.');
  ctrl.classList.add('wide');
  const input = el('input');
  input.type = 'text';
  input.placeholder = '/home/you/notes';
  input.style.flex = '1';
  input.style.minWidth = '0';
  const pickBtn = el('button', '', 'Pick folder…');
  pickBtn.title = 'Open the native folder picker';
  const addBtn = el('button', '', 'Add');
  const doAdd = () => {
    const raw = input.value.trim();
    if (!raw) { setStatus(status, 'bad', 'Type a path or click Pick folder…'); return; }
    const clean = raw.replace(/\/+$/, '');
    if (clean && getAdditionalDirs().includes(clean)) {
      setStatus(status, 'info', 'Already allowed: ' + clean);
      return;
    }
    try {
      addDirectory(raw);
      input.value = '';
      setStatus(status, 'ok', 'Added: ' + clean);
      renderList();
    } catch (e) {
      setStatus(status, 'bad', e.message);
    }
  };
  const doPick = async () => {
    pickBtn.disabled = true;
    pickBtn.textContent = 'Picking…';
    try {
      const r = await pickFolderForPermission();
      if (r.ok === true) {
        const clean = r.path.replace(/\/+$/, '');
        if (getAdditionalDirs().includes(clean)) {
          setStatus(status, 'info', 'Already allowed: ' + clean);
          return;
        }
        try {
          addDirectory(r.path);
          setStatus(status, 'ok', 'Added: ' + clean);
          renderList();
        } catch (e) {
          setStatus(status, 'bad', e.message);
        }
      } else if (r.ok === false) {
        setStatus(status, 'bad', r.msg);
      }
      // ok === null (cancelled): do nothing
    } finally {
      pickBtn.disabled = false;
      pickBtn.textContent = 'Pick folder…';
    }
  };
  pickBtn.addEventListener('click', doPick);
  addBtn.addEventListener('click', doAdd);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doAdd(); });
  ctrl.append(input, pickBtn, addBtn);
}

// Updates: repo + optional token are persisted BRIDGE-SIDE via /update/config,
// not in localStorage and not through the legacy-UI mirroring that fieldRow does.
async function buildUpdates(pane) {
  head(pane, 'Updates', 'Checks GitHub releases for a newer Prometheus when it opens (at most once an hour) and shows a card in the chat. When a release includes an update bundle, "Update now" downloads and verifies it, and it installs the next time Prometheus starts. "View release" opens the download page.');
  const show = pillCard(pane);
  show('run', 'Loading…', '');
  let s;
  try { s = await getUpdateStatus(); } catch (e) { show('bad', 'Bridge offline', e.message); return; }
  if (!pane.isConnected) return;   // user switched sections while loading
  const current = s.current;
  let autoCheck = s.config.autoCheck;
  const paint = (last) => {
    if (!last) { show('warn', 'Not checked yet', 'Current version: ' + current); return; }
    if (!last.ok) { show('bad', 'Check failed', last.error); return; }
    if (last.newer === true) show('ok', 'Update available: ' + last.latest, 'Current: ' + current);
    else if (last.newer === false) show('ok', 'Up to date', 'Current: ' + current + ' · latest release: ' + last.latest);
    else show('warn', 'Cannot compare versions', 'Current: ' + current + ' · latest tag: ' + last.latest);
  };
  if (s.pending) show('ok', 'Update staged: v' + s.pending.version, 'Quit Prometheus and start it again to install.');
  else if (s.last) paint(s.last);
  else if (s.lastApply && s.lastApply.ok) show('ok', 'Updated to v' + s.lastApply.version, 'Backup kept in ~/.config/' + CONFIG_DIR_NAME + '/update-backup.');
  else paint(null);

  const repoRow = row(pane, 'Update repository', 'owner/repo or a full GitHub URL. Point this at any repo to change where updates come from.');
  repoRow.ctrl.classList.add('wide');
  const repoInput = el('input');
  repoInput.type = 'text';
  repoInput.placeholder = 'owner/repo';
  repoInput.value = s.config.repo;
  repoInput.addEventListener('change', async () => {
    try {
      const r = await saveUpdateConfig({ repo: repoInput.value });
      repoInput.value = r.config.repo;
      setStatus(repoRow.status, 'ok', 'Saved: ' + r.config.repo);
      paint(null);
    } catch (e) { setStatus(repoRow.status, 'bad', e.message); }
  });
  repoRow.ctrl.append(repoInput);

  const tokRow = row(pane, 'GitHub token (private repos only)', 'Fine-grained token, this repo only, Contents: Read-only. Stored by the bridge; never sent to the AI or kept in the browser.');
  tokRow.ctrl.classList.add('wide');
  const tokInput = el('input');
  tokInput.type = 'password';
  tokInput.placeholder = s.config.hasToken ? '(token saved — type to replace)' : 'github_pat_…';
  const tokSave = el('button', '', 'Save token');
  const tokClear = el('button', 'danger', 'Remove');
  tokClear.style.display = s.config.hasToken ? '' : 'none';
  tokSave.addEventListener('click', async () => {
    const t = tokInput.value.trim();
    if (!t) { setStatus(tokRow.status, 'bad', 'Type a token first.'); return; }
    try {
      await saveUpdateConfig({ token: t });
      tokInput.value = '';
      tokInput.placeholder = '(token saved — type to replace)';
      tokClear.style.display = '';
      setStatus(tokRow.status, 'ok', 'Token saved by the bridge.');
    } catch (e) { setStatus(tokRow.status, 'bad', e.message); }
  });
  tokClear.addEventListener('click', async () => {
    try {
      await saveUpdateConfig({ token: '' });
      tokInput.placeholder = 'github_pat_…';
      tokClear.style.display = 'none';
      setStatus(tokRow.status, 'ok', 'Token removed.');
    } catch (e) { setStatus(tokRow.status, 'bad', e.message); }
  });
  tokRow.ctrl.append(tokInput, tokSave, tokClear);

  toggleRow(pane, {
    title: 'Check when Prometheus opens',
    desc: 'Silent unless an update exists. Reloads within an hour reuse the last result.',
    get: () => autoCheck,
    set: (v) => { autoCheck = v; saveUpdateConfig({ autoCheck: v }).catch((e) => show('bad', 'Could not save', e.message)); }
  });

  actionRow(pane, {
    title: 'Check for updates', desc: 'Asks GitHub right now, ignoring the hourly limit.', label: 'Check now',
    run: async () => {
      const r = await checkForUpdates(true);
      paint(r);
      if (r && r.ok && r.newer === true) { showUpdateCard(r, { force: true }); return { ok: true, msg: 'Update available: ' + r.latest + ' — see the card in the chat.' }; }
      if (r && r.ok && r.newer === false) return { ok: true, msg: 'Up to date (' + r.current + ').' };
      if (r && r.ok) return { ok: null, msg: 'Latest tag ' + r.latest + ' cannot be compared with ' + r.current + '.' };
      return { ok: false, msg: 'No result.' };
    }
  });
}

function buildLoop(pane) {
  head(pane, 'Automation', 'What happens automatically after each AI reply.');
  for (const [id, title, desc] of [
    ['loopAutoParse', 'Read replies automatically', 'Extract files, patches and commands from each reply.'],
    ['loopAutoExecute', 'Run actions automatically', 'Write files, apply patches, run commands.'],
    ['loopRequireApproval', 'Ask me before running', 'Off by default: actions run automatically. On: an approval card appears first. Out-of-project and dangerous actions always ask.'],
    ['loopAutoReport', 'Send results back to the AI', 'Reports command output so the AI can continue.']
  ]) {
    toggleRow(pane, {
      title, desc,
      get: () => ($(id) || {}).checked,
      set: (v) => { const l = $(id); if (l) { l.checked = v; l.dispatchEvent(new Event('change', { bubbles: true })); } }
    });
  }
  fieldRow(pane, { title: 'Max retries', desc: 'After this many failures in a row the loop stops.', legacyId: 'loopMaxRetries' });
const { ctrl: tCtrl } = row(pane, 'Command timeout (seconds)', 'How long a command or project binary may run before it is killed. Saved per project. Default 120.');
const tIn = el('input'); tIn.type = 'number'; tIn.min = '1'; tIn.max = '600';
tIn.value = String(Math.round(getRunTimeout() / 1000));
tIn.addEventListener('change', () => { tIn.value = String(Math.round(setRunTimeout(Number(tIn.value) * 1000) / 1000)); });
tCtrl.append(tIn);
}

function buildData(pane, a) {
  head(pane, 'Memory & data', 'Project memory lives in PROMETHEUS.md inside your project folder.');
  actionRow(pane, { title: 'Load PROMETHEUS.md', desc: 'Replaces the memory fields with the file from the folder.', label: 'Load', run: () => a.loadMd() });
  actionRow(pane, { title: 'Save PROMETHEUS.md', desc: 'Writes the current memory fields to the folder.', label: 'Save', run: () => a.saveMd() });
  actionRow(pane, { title: 'Rebuild context for a new chat', desc: 'Builds a reload prompt and copies it to the clipboard.', label: 'Build', run: () => a.reloadContext() });
  actionRow(pane, { title: 'Sync project in the AI page', desc: 'Makes the AI site open the same project as Forge.', label: 'Sync', run: () => a.dock() });
  actionRow(pane, { title: 'Load starter project', desc: 'Fills the fields with an example. Asks first.', label: 'Load starter', run: () => a.starter() });
  actionRow(pane, { title: 'Export backup', desc: 'Downloads all projects as one JSON file.', label: 'Export', run: () => a.exportData() });
  actionRow(pane, { title: 'Import backup', desc: 'Restores projects from a backup file.', label: 'Import…', run: () => a.importData() });
  const dz = el('div', 'set-head'); dz.style.marginTop = '22px'; dz.append(el('h3', '', 'Danger zone'), el('p', '', 'This cannot be undone. Export a backup first.'));
  pane.append(dz);
  actionRow(pane, { title: 'Clear all data', desc: 'Deletes every project and setting stored in Forge, then reloads.', label: 'Clear all…', danger: true, run: () => a.clearAll() });
}

function buildContext(pane) {
  head(pane, 'AI context', 'Controls what each prompt contains. All of this works automatically; change it only if you see problems.');
  const s = getContextSettings();
  toggleRow(pane, { title: 'Update-only prompts', desc: 'In a continuing chat, do not repeat rules, memory and tools that the chat already has.', get: () => s.delta, set: (v) => setContextSetting('delta', v) });
  segRow(pane, { title: 'Resend everything every', desc: 'Long chats forget their beginning. 0 = never.', options: [[4, '4'], [8, '8'], [16, '16'], [0, 'Never']], get: () => s.refreshEvery, set: (v) => setContextSetting('refreshEvery', Number(v)) });
  segRow(pane, { title: 'Prompt size limit', desc: 'Tokens. The session log and code map are trimmed first.', options: [[12000, '12k'], [24000, '24k'], [48000, '48k']], get: () => s.promptBudget, set: (v) => setContextSetting('promptBudget', Number(v)) });
  segRow(pane, { title: 'Code map size', options: [[800, 'Small'], [1800, 'Normal'], [3500, 'Large']], get: () => s.mapBudget, set: (v) => setContextSetting('mapBudget', Number(v)) });
  segRow(pane, { title: 'Chat window of the AI site', desc: 'Used for the "chat is getting full" warning.', options: [[32000, '32k'], [64000, '64k'], [128000, '128k']], get: () => s.chatWindow, set: (v) => setContextSetting('chatWindow', Number(v)) });
  segRow(pane, { title: 'Show big files as an outline above', desc: 'Lines. Ask for a range with path:START-END or path#function.', options: [[150, '150'], [300, '300'], [500, '500']], get: () => s.readFileLines, set: (v) => setContextSetting('readFileLines', Number(v)) });
  toggleRow(pane, { title: 'Syntax check after writing files', desc: 'JS, JSON, Python and shell files are parsed (not run) and problems go into the report.', get: () => s.diagnostics, set: (v) => setContextSetting('diagnostics', v) });
  segRow(pane, { title: 'Save memory in its own turn when the session log passes', desc: 'Below this size, memory rides your next message and costs no extra turn.', options: [[4000, '4k'], [8000, '8k'], [16000, '16k']], get: () => s.memoryCompactTokens, set: (v) => setContextSetting('memoryCompactTokens', Number(v)) });
  const { ctrl } = row(pane, 'Tools hidden from the prompt', 'Comma-separated names. Only hidden while the Code Intelligence plugin is loaded (it replaces them). They still work if called.');
  ctrl.classList.add('wide');
  const input = el('input');
  input.type = 'text';
  input.value = s.hiddenTools;
  input.addEventListener('change', () => setContextSetting('hiddenTools', input.value));
  ctrl.append(input);
}

export function openSettings({ showModal, actions }) {
  showModal('Settings', '<div id="setRoot"></div>');
  const root = $('setRoot');
  if (!root) return;
  const modal = root.closest('.modal-content');
  if (modal) modal.classList.add('wide');
  root.className = 'set-layout';
  const nav = el('nav', 'set-nav');
  const pane = el('div', 'set-pane');
  root.append(nav, pane);

  const sections = [
    ['appearance', 'Appearance', buildAppearance], ['connection', 'Connection', buildConnection], ['updates', 'Updates', buildUpdates], ['project', 'Project folder', buildProject], ['permissions', 'Permissions', buildPermissions], ['context', 'AI context', buildContext], ['loop', 'Automation', buildLoop], ['data', 'Memory & data', buildData]
  ];
  const buttons = {};
  const show = (id) => {
    lastSection = id;
    pane.textContent = '';
    for (const [k, , build] of sections) if (k === id) build(pane, actions);
    for (const k of Object.keys(buttons)) buttons[k].classList.toggle('active', k === id);
  };
  for (const [id, label] of sections) {
    const b = el('button', '', label);
    b.addEventListener('click', () => show(id));
    buttons[id] = b;
    nav.append(b);
  }
  show(lastSection);
}