// forge/js/ui/drawer.js  —  the workspace drawer: Reply / Activity / Terminal tabs.
// Rebuilds the layout from the existing elements, so every id the old code writes into keeps working.
import { $, toast } from './dom.js';
import { mountChangesPane } from './changes-pane.js';

const H_KEY = 'prometheus-drawer-h';
const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};

export function setupDrawer() {
  const side = $('rightSidebar');
  if (!side || side.dataset.drawer) return;
  side.dataset.drawer = '1';
  const API = window.CockpitAPI;

  // Stand as a vertical right sidebar: move out of the main column into the app row.
  const app = $('appContainer');
  if (app && side.parentElement !== app) app.appendChild(side);

  const refs = {
    close: $('btnCollapseRight'), parse: $('wsParseBtn'), write: $('wsWriteFilesBtn'), apply: $('wsApplyPatchesBtn'),
    report: $('wsReportBtn'), feed: $('workspaceFeed'), checklist: $('checklist'), term: $('workspaceTerminal')
  };
  side.textContent = '';   // the nodes above are kept in `refs` and re-inserted below

  // ---- resize handle ----
  const handle = el('div', 'dr-resize');
  handle.title = 'Drag to resize, double-click to maximize';
  side.append(handle);
  try {
    const saved = parseInt(localStorage.getItem(H_KEY), 10);
    if (saved >= 280) document.documentElement.style.setProperty('--right-sidebar-width', saved + 'px');
  } catch (e) { }
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    handle.classList.add('dragging');
    side.classList.remove('max');
    side.style.transition = 'none';
    const right = side.getBoundingClientRect().right;
    const move = (ev) => {
      const w = Math.max(280, Math.min(window.innerWidth - 320, Math.round(right - ev.clientX)));
      document.documentElement.style.setProperty('--right-sidebar-width', w + 'px');
    };
    const up = () => {
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.classList.remove('dragging');
      side.style.transition = '';
      try { localStorage.setItem(H_KEY, String(Math.round(side.getBoundingClientRect().width))); } catch (e) { }
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
  });
  handle.addEventListener('dblclick', () => side.classList.toggle('max'));

  // ---- header: tabs + action buttons + window buttons ----
  const head = el('div', 'dr-head');
  const tabs = el('div', 'dr-tabs');
  const actions = el('div', 'dr-actions');
  head.append(tabs);   // the manual action buttons live in the Details tab
  side.append(head);

  const body = el('div', 'dr-body');
  side.append(body);



  const defs = [['changes', 'Changes'], ['terminal', 'Terminal'], ['activity', 'Activity'], ['reply', 'Details']];
  const tab = {}, pane = {}, badge = {};
  let active = 'changes';
  let unseen = 0;

  function show(id) {
    if (!pane[id]) return;
    active = id;
    for (const k of Object.keys(pane)) { pane[k].classList.toggle('active', k === id); tab[k].classList.toggle('active', k === id); }
    if (id === 'activity') { unseen = 0; badge.activity.textContent = ''; }
  }
  const open = () => side.classList.remove('collapsed');
  window.showWsTab = show;

  for (const [id, label] of defs) {
    const b = el('button', 'dr-tab');
    const bg = el('span', 'dr-badge');
    b.append(el('span', '', label), bg);
    if (id === 'terminal') b.append(el('span', 'dr-dot'));
    b.addEventListener('click', () => show(id));
    tabs.append(b);
    tab[id] = b; badge[id] = bg;
    const p = el('div', 'dr-pane' + (id === 'terminal' ? ' term' : ''));
    body.append(p);
    pane[id] = p;
  }

  // ---- action buttons (the existing elements, so their handlers still work) ----
  for (const b of [refs.parse, refs.write, refs.apply, refs.report]) {
    if (!b) continue;
    if (b === refs.write || b === refs.apply) b.append(el('span', 'dr-count'));
    actions.append(b);
  }
  if (refs.write) refs.write.disabled = true;
  if (refs.apply) refs.apply.disabled = true;

  const maxBtn = el('button', 'icon-btn', '⤢');
  maxBtn.title = 'Maximize / restore (double-click the top edge)';
  maxBtn.addEventListener('click', () => side.classList.toggle('max'));
  head.append(maxBtn);
  if (refs.close) { refs.close.title = 'Close (Ctrl+J)'; head.append(refs.close); }

  // ---- Changes pane ----
  mountChangesPane(pane.changes, { onCount: (n) => { badge.changes.textContent = n ? String(n) : ''; } });
  window.openWsTab = (id) => { open(); show(id); };   // the "Review changes" chip in the chat uses this
  pane.reply.prepend(actions);

  // ---- Reply pane ----
  const summary = el('div', 'dr-summary');
  const sp = el('span', 'dr-sp');
  const collapse = el('button', 'mini', 'Collapse all');
  const expand = el('button', 'mini', 'Expand all');
  const sections = () => Array.from((refs.checklist || document).querySelectorAll('.checklist-section'));
  collapse.addEventListener('click', () => sections().forEach((s) => s.classList.add('collapsed')));
  expand.addEventListener('click', () => sections().forEach((s) => s.classList.remove('collapsed')));
  summary.append(sp, collapse, expand);
  pane.reply.append(summary);
  if (refs.checklist) {
    pane.reply.append(refs.checklist);
    refs.checklist.addEventListener('click', (e) => {
      const h = e.target.closest('.checklist-section > h3');
      if (h) h.parentElement.classList.toggle('collapsed');
    });
  }

  function chip(text, cls) { const c = el('span', 'dr-chip' + (cls ? ' ' + cls : ''), text); summary.insertBefore(c, sp); }
  function onParsed(p) {
    summary.querySelectorAll('.dr-chip').forEach((c) => c.remove());
    const files = (p.files || []).length, patches = (p.patches || []).length, commands = (p.commands || []).length;
    const toolCalls = ((p.agentState && p.agentState.tool_calls) || []).length;
    const status = String((p.agentState && p.agentState.status) || p.status || '').split('\n')[0].trim().toUpperCase().slice(0, 24);
    if (status) chip(status, /DONE/.test(status) ? 'done' : /NEED_INFO/.test(status) ? 'need' : /BLOCKED/.test(status) ? 'blocked' : '');
    if (files) chip(files + (files === 1 ? ' file' : ' files'));
    if (patches) chip(patches + (patches === 1 ? ' patch' : ' patches'));
    if (commands) chip(commands + (commands === 1 ? ' command' : ' commands'));
    if (toolCalls) chip(toolCalls + (toolCalls === 1 ? ' tool call' : ' tool calls'));
    const setCount = (btn, n) => { if (!btn) return; btn.disabled = !n; const c = btn.querySelector('.dr-count'); if (c) c.textContent = n ? String(n) : ''; };
    setCount(refs.write, files);
    setCount(refs.apply, patches);
    const total = files + patches + commands + toolCalls;
    badge.reply.textContent = total ? String(total) : '';
    // Long, rarely needed sections start folded.
    sections().forEach((s) => {
      const h = s.querySelector('h3');
      if (h && /MACHINE BLOCK|ASSUMPTIONS|VERIFICATION|PLAN STEP/i.test(h.textContent)) s.classList.add('collapsed');
    });
    return total;
  }

  // ---- Activity pane ----
  const bar = el('div', 'dr-bar');
  const filters = [['all', 'All'], ['file', 'Files'], ['patch', 'Patches'], ['command', 'Commands']];
  const fbtn = {};
  for (const [id, label] of filters) {
    const b = el('button', 'mini' + (id === 'all' ? ' active' : ''), label);
    b.addEventListener('click', () => {
      pane.activity.dataset.filter = id;
      for (const k of Object.keys(fbtn)) fbtn[k].classList.toggle('active', k === id);
    });
    fbtn[id] = b; bar.append(b);
  }
  const clear = el('button', 'mini', 'Clear');
  clear.addEventListener('click', () => {
    if (!refs.feed) return;
    refs.feed.textContent = '';
    refs.feed.append(el('p', 'placeholder-text', 'Workspace activity will appear here.'));
  });
  bar.append(el('span', 'dr-sp'), clear);
  pane.activity.append(bar);
  if (refs.feed) {
    pane.activity.append(refs.feed);
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) {
        if (n.nodeType !== 1 || !n.classList.contains('activity-item') || n.dataset.type !== 'command') continue;
        const det = n.querySelector('.activity-detail');
        const cmd = det ? det.textContent.replace(/^\$\s*/, '').trim() : '';
        if (!cmd) continue;
        const again = el('button', 'rerun', 'Run again');
        again.addEventListener('click', () => { open(); API.runCommand(cmd, { silent: true }); });
        n.append(again);
      }
    }).observe(refs.feed, { childList: true });
  }
  for (const ev of ['fileWritten', 'patchApplied', 'commandExecuted']) {
    API.on(ev, () => {
      if (active !== 'activity') { unseen++; badge.activity.textContent = String(unseen); }
    });
  }

  // ---- Terminal pane ----
  if (refs.term) {
    pane.terminal.append(refs.term);
    const clr = $('wsTermClear');
    if (clr) clr.addEventListener('click', () => { const o = $('wsTerminalOut'); if (o) o.textContent = ''; setTerm('', ''); });
    const barEl = refs.term.querySelector('.workspace-terminal-bar');
    const status = el('span', 'term-status');
    const copyBtn = el('button', '', 'Copy');
    copyBtn.title = 'Copy the terminal output';
    copyBtn.addEventListener('click', async () => {
      const o = $('wsTerminalOut');
      try { await navigator.clipboard.writeText(o ? o.textContent : ''); toast('Terminal output copied'); } catch (e) { toast('Copy failed'); }
    });
    if (barEl) { const header = barEl.querySelector('.workspace-terminal-header'); if (header) header.after(status); if (clr) barEl.insertBefore(copyBtn, clr); }

    function setTerm(kind, text) {
      status.className = 'term-status ' + kind;
      status.textContent = text;
      tab.terminal.classList.toggle('running', kind === 'run');
    }
    const out = $('wsTerminalOut');
    if (out) {
      new MutationObserver(() => {
        const last = out.lastChild ? out.lastChild.textContent : '';
        const m = /Process exited with code (-?\d+)/.exec(last);
        if (m) setTerm(m[1] === '0' ? 'ok' : 'bad', 'Exit ' + m[1]);
        else if (/rejected before execution/.test(last)) setTerm('bad', 'Rejected');
      }).observe(out, { childList: true });
    }
    const orig = window.showWorkspaceTerminal;
    window.showWorkspaceTerminal = function (command) {
      if (orig) orig(command);
      setTerm('run', 'Running…');   // the tab's dot pulses; the drawer stays where it is
    };
  }

  // ---- reacting to replies ----
  API.on('responseParsed', (p) => { onParsed(p || {}); });   // badge only: the drawer never opens or switches by itself
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && side.classList.contains('max')) side.classList.remove('max');
  });

  show('changes');
  return { show, open };
}