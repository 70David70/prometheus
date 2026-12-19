// plugins/code-intel/lib/symbols.js
'use strict';

const indentOf = (l) => { const m = /^[ \t]*/.exec(l)[0]; return m.replace(/\t/g, '  ').length; };

function extractSymbols(text, lang) {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim() || line.length > 400) continue;
    const t = line.trim();
    if (t.startsWith('//') || t.startsWith('*') || t.startsWith('/*') || (t[0] === '#' && lang.id !== 'c')) continue;
    for (const p of lang.symbols) {
      const m = p.re.exec(line);
      if (!m) continue;
      const name = m[p.name || 1];
      if (!name) break;
      const indent = indentOf(line);
      if (indent > (lang.maxIndent || 4) && p.kind !== 'method') break;
      out.push({
        name, kind: p.kind, line: i + 1, depth: indent > 0 ? 1 : 0,
        sig: t.replace(/\s*\{\s*$/, '').replace(/\s*:\s*$/, '').slice(0, 110)
      });
      break;
    }
  }
  return out;
}

const stripStrings = (l) => l.replace(/(["'`])(?:\\.|(?!\1)[^\\])*\1/g, '').replace(/\/\/.*$/, '');

// 0-based index of the last line of the block that starts at startIdx (approximate, capped at 400 lines).
function blockEnd(lines, startIdx, style) {
  const cap = Math.min(lines.length - 1, startIdx + 400);
  if (style === 'indent') {
    const base = indentOf(lines[startIdx]);
    let last = startIdx;
    for (let i = startIdx + 1; i <= cap; i++) {
      const l = lines[i];
      if (!l.trim()) continue;
      if (indentOf(l) <= base) { if (indentOf(l) === base && /^\s*(end|\}|\)|esac|fi)\b/.test(l)) last = i; break; }
      last = i;
    }
    return last;
  }
  let depth = 0, started = false;
  for (let i = startIdx; i <= cap; i++) {
    for (const ch of stripStrings(lines[i])) {
      if (ch === '{') { depth++; started = true; } else if (ch === '}') depth--;
    }
    if (started && depth <= 0) return i;
    if (!started && i >= startIdx + 3) return i;
  }
  return started ? cap : startIdx;
}

function extractImports(text, lang) {
  const out = [];
  for (const re of lang.imports || []) {
    for (const m of text.matchAll(re)) if (m[1]) out.push(m[1]);
  }
  return out;
}

module.exports = { extractSymbols, extractImports, blockEnd };