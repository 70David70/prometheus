// forge/js/ui/changes-pane.js — the Changes tab: files the agent changed in this chat, each with a diff.
import { withContext } from '../core/diff.js';
import { getChanges, totals, onChanges, clearChanges } from '../core/changes.js';

const el = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const KIND = { new: 'new', edit: 'edited', patch: 'patched' };
const MAX_ROWS = 4000;

function diffView(ops) {
  const box = el('div', 'chg-diff');
  let n = 0;
  for (const o of withContext(ops || [], 3)) {
    if (++n > MAX_ROWS) { box.append(el('div', 'chg-line fold', '… diff cut short')); break; }
    if (o.t === '~') { box.append(el('div', 'chg-line fold', '⋯ ' + o.n + ' unchanged line' + (o.n === 1 ? '' : 's'))); continue; }
    const row = el('div', 'chg-line ' + (o.t === '+' ? 'add' : o.t === '-' ? 'del' : 'ctx'));
    row.append(el('span', 'chg-sign', o.t), el('span', 'chg-text', o.s));   // textContent: file text is untrusted
    box.append(row);
  }
  return box;
}

function bodyOf(c) {
  const body = el('div', 'chg-body');
  if (c.kind === 'patch') {
    c.hunks.forEach((h, i) => {
      if (c.hunks.length > 1) body.append(el('div', 'chg-hunk-label', 'Change ' + (i + 1)));
      body.append(diffView(h.ops));
    });
    return body;
  }
  if (c.known === false) body.append(el('div', 'chg-note', 'The previous version could not be read, so every line is shown as added.'));
  if (!c.ops) { body.append(el('div', 'chg-note', 'Too large to diff: ' + c.add + ' lines now, ' + c.del + ' before.')); return body; }
  body.append(diffView(c.ops));
  return body;
}

export function mountChangesPane(host, opts = {}) {
  const open = new Set();   // paths whose diff is expanded

  function render() {
    host.textContent = '';
    const list = getChanges();
    if (opts.onCount) opts.onCount(list.length);
    if (!list.length) { host.append(el('div', 'chg-empty', 'Files the agent changes in this chat appear here, with a diff.')); return; }

    const t = totals();
    const head = el('div', 'chg-head');
    const clear = el('button', 'mini', 'Clear list');
    clear.title = 'Only clears this list. Files on disk are not touched.';
    clear.addEventListener('click', () => clearChanges());
    head.append(el('span', '', t.files + (t.files === 1 ? ' file changed' : ' files changed')),
      el('span', 'chg-add', '+' + t.add), el('span', 'chg-del', '−' + t.del), el('span', 'dr-sp'), clear);
    host.append(head);

    for (const c of list) {
      const isOpen = open.has(c.path);
      const item = el('div', 'chg-file' + (isOpen ? ' open' : ''));
      const row = el('button', 'chg-row');
      row.type = 'button';
      row.append(el('span', 'chg-caret', '▸'), el('span', 'chg-path', c.path), el('span', 'chg-kind', KIND[c.kind] || c.kind),
        el('span', 'chg-add', '+' + c.add), el('span', 'chg-del', '−' + c.del));
      row.addEventListener('click', () => { if (open.has(c.path)) open.delete(c.path); else open.add(c.path); render(); });
      item.append(row);
      if (isOpen) item.append(bodyOf(c));
      host.append(item);
    }
  }

  onChanges(render);
  render();
}