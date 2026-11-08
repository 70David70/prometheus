// forge/js/context/budget.js  —  token estimates and trimming. Pure: no DOM, no imports.
export const CHARS_PER_TOKEN = 3.8;
export const estimateTokens = (s) => Math.ceil(String(s == null ? '' : s).length / CHARS_PER_TOKEN);

export function trimText(text, maxTokens, mode = 'middle') {
  const s = String(text == null ? '' : text);
  const max = Math.max(200, Math.floor(maxTokens * CHARS_PER_TOKEN));
  if (s.length <= max) return s;
  const note = '[… ' + (s.length - max).toLocaleString('en-US') + ' characters clipped …]';
  if (mode === 'tail') return note + '\n' + s.slice(-max);       // keep the end
  if (mode === 'head') return s.slice(0, max) + '\n' + note;     // keep the start
  const h = Math.floor(max * 0.6);
  return s.slice(0, h) + '\n' + note + '\n' + s.slice(s.length - (max - h));
}

// Command output: keep the first lines and the last lines.
export function clipOutput(text, { lines = 120, chars = 8000 } = {}) {
  let s = String(text == null ? '' : text);
  const arr = s.split('\n');
  if (arr.length > lines) {
    s = arr.slice(0, 15).join('\n') + '\n[… ' + (arr.length - lines) + ' lines clipped …]\n' + arr.slice(-(lines - 15)).join('\n');
  }
  if (s.length > chars) {
    const h = Math.floor(chars * 0.3);
    s = s.slice(0, h) + '\n[… clipped …]\n' + s.slice(-(chars - h));
  }
  return s;
}

export function clipToolResult(value, maxTokens = 4500) {
  let s;
  if (typeof value === 'string') s = value;
  else { try { s = JSON.stringify(value); } catch (e) { s = String(value); } }
  if (s.length <= Math.floor(maxTokens * CHARS_PER_TOKEN)) return s;
  return trimText(s, maxTokens, 'middle') + '\n(Result clipped. Narrow it: search_code with a glob, or read_code with start/end or symbol.)';
}

// The session log keeps a short version of each report (the prompt gets the full one once).
export const clipLogEntry = (text) => trimText(text, 500, 'middle');

export const renderBody = (it) => (it.title ? it.title + ':\n' + it.text : it.text);

// items: [{ title, text, tokens, def: { priority, minTokens, trim } }]. Higher priority number = trimmed first.
export function fitToBudget(items, budget) {
  let total = items.reduce((n, i) => n + i.tokens, 0);
  if (total <= budget) return total;
  const order = items.filter((i) => (i.def.priority ?? 5) > 1).sort((a, b) => (b.def.priority ?? 5) - (a.def.priority ?? 5));
  for (const it of order) {
    if (total <= budget) break;
    const min = it.def.minTokens ?? Math.min(it.tokens, 300);
    const target = Math.max(min, it.tokens - (total - budget));
    if (target >= it.tokens) continue;
    it.text = trimText(it.text, target, it.def.trim || 'middle');
    const nt = estimateTokens(renderBody(it));
    total -= it.tokens - nt;
    it.tokens = nt;
    it.trimmed = true;
  }
  return total;
}