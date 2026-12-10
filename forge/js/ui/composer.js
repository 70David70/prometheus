// forge/js/composer.js  —  slash commands, prompt history, drafts, file drop
import { $, toast, autoGrow } from './dom.js';
import { workspaceStore } from '../core/store.js';
import { getGlobalData, scheduleSave } from '../core/state.js';

const HIST_KEY = 'prometheus-prompt-history';
const START = '----- PROMETHEUS REQUESTED FILES START -----';
const END = '----- PROMETHEUS REQUESTED FILES END -----';

// commands: { name: { hint, args?: true, run(argsText) } }
export function setupComposer(commands) {
  const input = $('chatInput'), area = $('chatArea'), box = $('chatInputBox');
  if (!input || !box || !area) return null;

  // ---------- drafts ----------
  const keyFor = () => 'prometheus-draft:' + (getGlobalData().currentProject || '');
  let activeKey = keyFor();
  let saveTimer = null;
  const saveDraft = () => {
    try {
      if (input.value) localStorage.setItem(activeKey, input.value);
      else localStorage.removeItem(activeKey);
    } catch (e) { }
  };
  const restoreDraft = () => {
    try { input.value = localStorage.getItem(activeKey) || ''; } catch (e) { input.value = ''; }
    autoGrow(input);
  };
  restoreDraft();
  window.addEventListener('project-switched', () => {
    // Keep the draft of the project we're leaving only if it still exists.
    // deleteProject removes the draft key and THEN fires this event; saving
    // again here would resurrect the deleted project's stale draft.
    const oldName = activeKey.slice('prometheus-draft:'.length);
    if (getGlobalData().projects[oldName]) saveDraft();   // under the OLD key
    else { try { localStorage.removeItem(activeKey); } catch (e) { } }
    activeKey = keyFor();
    restoreDraft();
  });

  // ---------- prompt history ----------
  let history = [];
  try { history = JSON.parse(localStorage.getItem(HIST_KEY) || '[]') || []; } catch (e) { history = []; }
  let hIdx = -1, hDraft = '';

  function remember(text) {
    const t = String(text || '').trim();
    if (!t) return;
    if (history[history.length - 1] !== t) history.push(t);
    history = history.slice(-50);
    try { localStorage.setItem(HIST_KEY, JSON.stringify(history)); } catch (e) { }
    hIdx = -1;
    try { localStorage.removeItem(activeKey); } catch (e) { }
  }

  // ---------- slash menu ----------
  const menu = document.createElement('div');
  menu.className = 'slash-menu';
  box.appendChild(menu);
  let items = [], idx = 0;

  function complete(name) {
    input.value = '/' + name + (commands[name].args ? ' ' : '');
    autoGrow(input);
    input.focus();
    updateMenu();
  }

  function updateMenu() {
    const m = /^\/([a-z-]*)$/.exec(input.value);
    if (!m) { menu.classList.remove('open'); items = []; return; }
    items = Object.keys(commands).filter((n) => n.startsWith(m[1]));
    if (!items.length) { menu.classList.remove('open'); return; }
    idx = Math.min(idx, items.length - 1);
    menu.textContent = '';
    items.forEach((n, i) => {
      const row = document.createElement('div');
      row.className = 'slash-item' + (i === idx ? ' active' : '');
      const a = document.createElement('span'); a.className = 'nm'; a.textContent = '/' + n;
      const b = document.createElement('span'); b.className = 'hn'; b.textContent = commands[n].hint || '';
      row.append(a, b);
      row.addEventListener('mousedown', (e) => { e.preventDefault(); complete(n); });
      menu.appendChild(row);
    });
    menu.classList.add('open');
  }

  async function trySlash(text) {
    const m = /^\/([a-z-]+)(?:\s+([\s\S]*))?$/.exec(String(text || '').trim());
    if (!m || !commands[m[1]]) return false;
    if (m[2] && !commands[m[1]].args) return false;   // "/clear the cache" is a task, not the command      // unknown "/something" is sent as normal text
    input.value = '';
    autoGrow(input);
    saveDraft();
    updateMenu();
    try { await commands[m[1]].run((m[2] || '').trim()); }
    catch (e) { toast('Command failed: ' + e.message); }
    return true;
  }

  input.addEventListener('input', () => {
    hIdx = -1;
    idx = 0;
    updateMenu();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveDraft, 300);
  });
  input.addEventListener('blur', () => setTimeout(() => menu.classList.remove('open'), 120));

  // Capture phase: runs before the Enter handler that sends the message.
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const open = menu.classList.contains('open') && items.length;
    if (open) {
      if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); idx = (idx + 1) % items.length; updateMenu(); return; }
      if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); idx = (idx - 1 + items.length) % items.length; updateMenu(); return; }
      if (e.key === 'Escape') { e.preventDefault(); menu.classList.remove('open'); return; }
      const typed = input.value.slice(1);
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && items[idx] !== typed)) {
        e.preventDefault(); e.stopImmediatePropagation();
        complete(items[idx]);
        return;
      }
    }
    // History: only when the box is empty (or already browsing) and the caret is on the first/last line.
    if (e.key === 'ArrowUp' && !e.shiftKey && history.length) {
      const before = input.value.slice(0, input.selectionStart);
      if (input.value === '' || (hIdx !== -1 && !before.includes('\n'))) {
        e.preventDefault();
        if (hIdx === -1) { hDraft = input.value; hIdx = history.length - 1; }
        else hIdx = Math.max(0, hIdx - 1);
        input.value = history[hIdx];
        autoGrow(input);
      }
    } else if (e.key === 'ArrowDown' && !e.shiftKey && hIdx !== -1) {
      const after = input.value.slice(input.selectionEnd);
      if (!after.includes('\n')) {
        e.preventDefault();
        hIdx++;
        if (hIdx >= history.length) { hIdx = -1; input.value = hDraft; }
        else input.value = history[hIdx];
        autoGrow(input);
      }
    }
  }, true);

  // ---------- drop files into the next prompt ----------
  function addToBlock(text) {
    const cur = workspaceStore.get().currentCode || '';
    const s = cur.indexOf(START);
    const e = s >= 0 ? cur.indexOf(END, s) : -1;
    const next = (s >= 0 && e >= 0)
      ? cur.slice(0, e).trimEnd() + '\n\n' + text + '\n' + cur.slice(e)
      : [cur.trimEnd(), [START, text, END].join('\n')].filter(Boolean).join('\n\n');
    workspaceStore.setKey('currentCode', next);
    scheduleSave();
  }

  async function attachFiles(files) {
    const blocks = [], skipped = [];
    for (const f of files.slice(0, 12)) {
      if (f.size > 300000) { skipped.push(f.name + ' (over 300 KB)'); continue; }
      let text = '';
      try { text = await f.text(); } catch (e) { skipped.push(f.name); continue; }
      if (text.includes('\u0000')) { skipped.push(f.name + ' (binary)'); continue; }
      blocks.push('// FILE: ' + f.name + '\n' + text);
    }
    if (blocks.length) addToBlock(blocks.join('\n\n'));
    toast((blocks.length ? 'Added ' + blocks.length + ' file(s) to your next prompt.' : 'Nothing was added.') +
      (skipped.length ? ' Skipped: ' + skipped.join(', ') : ''));
  }

  const hint = document.createElement('div');
  hint.className = 'drop-hint';
  hint.textContent = 'Drop files to add them to your next prompt';
  area.appendChild(hint);
  let depth = 0;
  const isFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  area.addEventListener('dragenter', (e) => { if (!isFiles(e)) return; e.preventDefault(); depth++; hint.classList.add('show'); });
  area.addEventListener('dragover', (e) => { if (isFiles(e)) e.preventDefault(); });
  area.addEventListener('dragleave', (e) => { if (!isFiles(e)) return; depth = Math.max(0, depth - 1); if (!depth) hint.classList.remove('show'); });
  area.addEventListener('drop', async (e) => {
    if (!isFiles(e)) return;
    e.preventDefault();
    depth = 0;
    hint.classList.remove('show');
    await attachFiles(Array.from(e.dataTransfer.files));
  });

  return { trySlash, remember, attachFiles };
}