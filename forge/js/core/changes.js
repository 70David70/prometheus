// forge/js/core/changes.js — what the agent changed in the open chat, with line diffs (Changes pane).
// In memory only: cleared when another chat or project opens.
import { diffLines } from './diff.js';

const MAX_FILES = 200;
const MAX_CHARS = 400000;   // beyond this a file is counted by lines, not diffed
let list = [];
const subs = new Set();
const emit = () => { for (const cb of Array.from(subs)) { try { cb(list); } catch (e) { } } };
const lineCount = (s) => (s ? String(s).replace(/\r\n/g, '\n').split('\n').length : 0);

export const getChanges = () => list;
export function onChanges(cb) { subs.add(cb); return () => subs.delete(cb); }
export function clearChanges() { if (!list.length) return; list = []; emit(); }
export function totals() {
  let add = 0, del = 0;
  for (const c of list) { add += c.add; del += c.del; }
  return { files: list.length, add, del };
}

function hunkOf(find, replace) {
  const d = diffLines(find, replace);
  return { find, replace, ops: d.ops, add: d.add, del: d.del };
}

// c: { path, kind: 'write', before, after, known } or { path, kind: 'patch', find, replace }.
// before === null with known !== false means the file did not exist (a new file).
export function recordChange(c) {
  const path = String((c && c.path) || '').trim();
  if (!path) return;
  const i = list.findIndex((x) => x.path === path);
  const prev = i >= 0 ? list[i] : null;

  if (c.kind === 'patch') {
    const find = String(c.find || ''), replace = String(c.replace || '');
    // A patch on a file this chat already wrote: fold it into that file's diff.
    if (prev && prev.kind !== 'patch' && typeof prev.after === 'string' && find && prev.after.includes(find)) {
      return recordChange({ path, kind: 'write', before: prev.before, known: prev.known, after: prev.after.replace(find, () => replace) });
    }
    const h = hunkOf(find, replace);
    if (prev && prev.kind === 'patch') { prev.hunks.push(h); prev.add += h.add; prev.del += h.del; emit(); return; }
    const entry = { path, kind: 'patch', hunks: [h], add: h.add, del: h.del };
    if (i >= 0) list[i] = entry; else list.push(entry);
    if (list.length > MAX_FILES) list.shift();
    emit();
    return;
  }

  const after = String(c.after == null ? '' : c.after);
  const keepFirst = !!prev && prev.kind !== 'patch';          // the first "before" of this chat stays the baseline
  const known = keepFirst ? prev.known !== false : c.known !== false;
  const before = keepFirst ? prev.before : (c.before == null ? null : String(c.before));
  const isNew = before == null && known;
  const big = (before || '').length > MAX_CHARS || after.length > MAX_CHARS;
  let ops = null, add, del;
  if (big) { add = lineCount(after); del = known ? lineCount(before) : 0; }
  else { const d = diffLines(before || '', after); ops = d.ops; add = d.add; del = d.del; }

  if (!isNew && known && !big && add === 0 && del === 0) {   // same text as the baseline: nothing to review
    if (i >= 0) { list.splice(i, 1); emit(); }
    return;
  }
  const entry = { path, kind: isNew ? 'new' : 'edit', before, after, known, ops, add, del, big };
  if (i >= 0) list[i] = entry; else list.push(entry);
  if (list.length > MAX_FILES) list.shift();
  emit();
}