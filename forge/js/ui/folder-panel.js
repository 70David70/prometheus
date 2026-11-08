// forge/js/ui/folder-panel.js  —  project folder controls in the left sidebar.
import { $ } from './dom.js';
import { workspaceStore } from '../core/store.js';

const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

export function setupFolderPanel({ actions }) {
  const header = $('filesTitle') && $('filesTitle').parentElement;
  if (!header || $('folderPanel')) return;
  const box = el('div', 'folder-panel');
  box.id = 'folderPanel';

  const top = el('div', 'fp-top');
  const dot = el('span', 'status-dot');
  const name = el('span', 'fp-name', 'Not linked');
  top.append(dot, name);

  const input = el('input');
  input.type = 'text';
  input.placeholder = '/home/you/projects/app';
  input.title = 'Folder where commands run and files are read';

  const btns = el('div', 'fp-btns');
  const find = el('button', '', 'Find…');
  find.title = 'Search your home folder for a directory by name';
  const link = el('button', '', 'Link folder…');
  btns.append(find, link);
  const msg = el('div', 'fp-msg');
  box.append(top, input, btns, msg);
  header.parentElement.insertBefore(box, header);

  const legacy = $('projectPath');
  input.value = String(workspaceStore.get().projectPath || '');
  input.addEventListener('change', () => {
    if (!legacy) return;
    legacy.value = input.value.trim();
    legacy.dispatchEvent(new Event('input', { bubbles: true }));
  });
  try {
    workspaceStore.listen((v) => {
      const p = String((v && v.projectPath) || '');
      if (document.activeElement !== input && input.value !== p) input.value = p;
    });
  } catch (e) { }

  let timer = null;
  const say = (kind, text) => {
    msg.className = 'fp-msg ' + kind;
    msg.textContent = text;
    clearTimeout(timer);
    if (kind) timer = setTimeout(refresh, 7000);
  };
  function refresh() {
    const n = actions.folderName();
    dot.className = 'status-dot ' + (n ? 'green' : 'orange');
    name.textContent = n || 'Not linked';
    link.textContent = n ? 'Re-link…' : 'Link folder…';
    link.classList.toggle('btn-primary', !n);
    msg.className = 'fp-msg';
    msg.textContent = n ? 'Writing files is allowed.' : 'Link the same folder once per launch so the AI can write files.';
  }
  async function run(btn, fn) {
    btn.disabled = true;
    say('', 'Working…');
    try {
      const r = await fn();
      say(r.ok === true ? 'ok' : r.ok === false ? 'bad' : '', r.msg || (r.ok ? 'Done' : 'Failed'));
    } catch (e) { say('bad', e.message); }
    btn.disabled = false;
    input.value = String(workspaceStore.get().projectPath || '');
    const n = actions.folderName();
    dot.className = 'status-dot ' + (n ? 'green' : 'orange');
    name.textContent = n || 'Not linked';
  }
  find.addEventListener('click', () => run(find, () => actions.findPath()));
  link.addEventListener('click', () => run(link, () => actions.linkFolder()));
  window.addEventListener('project-switched', refresh);
  setInterval(() => { if (!msg.classList.contains('ok') && !msg.classList.contains('bad')) refresh(); }, 4000);
  refresh();
}