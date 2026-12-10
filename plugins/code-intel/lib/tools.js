// plugins/code-intel/lib/tools.js
'use strict';
const fs = require('fs');
const path = require('path');
const { walk, isDenied } = require('./walk');
const { indexProject } = require('./project');
const { languageFor } = require('./languages');
const { extractSymbols, blockEnd } = require('./symbols');
const { forExt } = require('./checkers');

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
const cap = (s, max = 14000) => (s.length > max ? s.slice(0, max) + '\n[output clipped; narrow the request]' : s);
const clipLine = (l) => (l.length > 220 ? l.slice(0, 220) + '…' : l);
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const globToRe = (g) => new RegExp('^' + esc(g).replace(/\\\*\\\*/g, '.*').replace(/\\\*/g, '[^/]*').replace(/\\\?/g, '[^/]') + '$');

function resolveRoot(cwd) {
  if (typeof cwd !== 'string' || !path.isAbsolute(cwd)) throw new Error('cwd must be an absolute path (Forge fills it in from the project path).');
  let real;
  try { real = fs.realpathSync(cwd); } catch (e) { throw new Error('cwd does not exist: ' + cwd); }
  if (!fs.statSync(real).isDirectory()) throw new Error('cwd is not a directory: ' + cwd);
  return real;
}

function safeFile(root, p) {
  if (typeof p !== 'string' || !p.trim()) throw new Error('path is required');
  let real;
  try { real = fs.realpathSync(path.resolve(root, p.trim())); } catch (e) { throw new Error('File not found: ' + p); }
  if (real !== root && !real.startsWith(root + path.sep)) throw new Error('Path is outside the project: ' + p);
  const rel = path.relative(root, real).split(path.sep).join('/');
  if (isDenied(rel) || rel.split('/').includes('.git')) throw new Error('Access blocked (secrets or .git): ' + rel);
  return { abs: real, rel };
}

function readText(abs, cfg) {
  const st = fs.statSync(abs);
  if (!st.isFile()) throw new Error('Not a file');
  if (st.size > (cfg.maxFileBytes || 1000000)) throw new Error('File is too large (' + st.size + ' bytes)');
  const text = fs.readFileSync(abs, 'utf8');
  if (text.indexOf('\0') !== -1) throw new Error('Binary file');
  return text;
}

// ---------- repo_map ----------
const STOP = new Set(['the', 'and', 'for', 'with', 'that', 'this', 'from', 'into', 'add', 'make', 'create', 'fix', 'use', 'new', 'all', 'file', 'files', 'code', 'please', 'should', 'when', 'then', 'have', 'not']);
const terms = (q) => Array.from(new Set(String(q || '').toLowerCase().split(/[^a-z0-9_]+/).filter((w) => w.length >= 3 && !STOP.has(w)))).slice(0, 24);

function repoMap(cfg, a) {
  const root = resolveRoot(a.cwd);
  const { files, inDeg } = indexProject(root, cfg);
  const t = terms(a.query);
  const focus = new Set(Array.isArray(a.focus) ? a.focus.map(String) : []);
  const budget = clamp(Number(a.maxTokens) || 1800, 300, 8000) * 4;
  const scored = files.map((f) => {
    let s = 1 + 2 * Math.log1p(inDeg.get(f.rel) || 0);
    const low = f.rel.toLowerCase();
    if (/(^|\/)(tests?|__tests__|spec)(\/|$)|\.(test|spec)\./.test(low)) s *= 0.6;
    for (const w of t) {
      if (low.includes(w)) s += 4;
      let hits = 0;
      for (const sy of f.symbols) if (sy.name.toLowerCase().includes(w) && hits < 3) { s += 2; hits++; }
    }
    if (focus.has(f.rel)) s += 6;
    if (!f.symbols.length && !focus.has(f.rel)) s *= 0.7;
    return { f, s };
  }).sort((x, y) => y.s - x.s || (x.f.rel < y.f.rel ? -1 : 1));

  const totalLines = files.reduce((n, f) => n + (f.lines || 0), 0);
  const out = [`${files.length} files (${totalLines.toLocaleString('en-US')} lines of recognised source code). Most relevant first; "12  sig" = definition at line 12 (not part of the code).`];
  let used = out[0].length;
  let i = 0;
  for (; i < scored.length; i++) {
    const { f } = scored[i];
    const maxSyms = i < 12 ? 30 : i < 40 ? 10 : 0;
    const block = [`${f.rel}${f.lines ? ' (' + f.lines + 'L)' : ''}`];
    for (const sy of f.symbols.slice(0, maxSyms)) block.push(`  ${'  '.repeat(sy.depth)}${sy.line}  ${sy.sig}`);
    const text = block.join('\n');
    if (used + text.length + 1 > budget * 0.9) break;
    out.push(text);
    used += text.length + 1;
  }
  const rest = scored.slice(i).map((x) => x.f.rel);
  if (rest.length) {
    const room = budget - used - 80;
    const list = [];
    let n = 0;
    for (const p of rest) { if (n + p.length + 2 > room) break; list.push(p); n += p.length + 2; }
    if (list.length) out.push('Other files: ' + list.join(', '));
    if (list.length < rest.length) out.push(`… ${rest.length - list.length} more files not shown (use search_code or find_symbol).`);
  }
  return out.join('\n');
}

// ---------- search_code ----------
function searchCode(cfg, a) {
  const root = resolveRoot(a.cwd);
  const pat = String(a.pattern || '');
  if (!pat) throw new Error('pattern is required');
  let re;
  try { re = new RegExp(a.regex ? pat : esc(pat), a.caseSensitive ? '' : 'i'); } catch (e) { throw new Error('Invalid regex: ' + e.message); }
  const ctxN = clamp(Number(a.context) || 0, 0, 3);
  const max = clamp(Number(a.maxResults) || 40, 1, 200);
  const globRe = a.glob ? globToRe(String(a.glob)) : null;
  const t0 = Date.now();
  let matches = 0, filesHit = 0;
  const out = [];
  outer: for (const f of walk(root, cfg)) {
    if (globRe && !(globRe.test(f.rel) || globRe.test(path.posix.basename(f.rel)))) continue;
    if (Date.now() - t0 > 5000) { out.push('(search stopped after 5 s)'); break; }
    let text;
    try { text = fs.readFileSync(f.abs, 'utf8'); } catch (e) { continue; }
    if (text.indexOf('\0') !== -1) continue;
    const lines = text.split('\n');
    let hit = false;
    for (let i = 0; i < lines.length; i++) {
      if (!re.test(lines[i])) continue;
      if (!hit) { hit = true; filesHit++; }
      for (let j = Math.max(0, i - ctxN); j < i; j++) out.push(`${f.rel}-${j + 1}- ${clipLine(lines[j])}`);
      out.push(`${f.rel}:${i + 1}: ${clipLine(lines[i])}`);
      for (let j = i + 1; j <= Math.min(lines.length - 1, i + ctxN); j++) out.push(`${f.rel}-${j + 1}- ${clipLine(lines[j])}`);
      if (ctxN) out.push('--');
      if (++matches >= max) { out.push(`(stopped at ${max} matches; narrow it with glob or a longer pattern)`); break outer; }
    }
  }
  if (!matches) return 'No matches.';
  return cap(`${matches} match(es) in ${filesHit} file(s). Format path:line: text (the numbers are not part of the code)\n` + out.join('\n'));
}

// ---------- find_symbol ----------
function findSymbol(cfg, a) {
  const root = resolveRoot(a.cwd);
  const name = String(a.name || '').trim();
  if (!name) throw new Error('name is required');
  const { files } = indexProject(root, cfg);
  const low = name.toLowerCase();
  let defs = [];
  for (const f of files) for (const s of f.symbols) if (s.name === name) defs.push({ f, s });
  let fuzzy = false;
  if (!defs.length) {
    fuzzy = true;
    for (const f of files) for (const s of f.symbols) if (s.name.toLowerCase().includes(low)) defs.push({ f, s });
  }
  if (!defs.length) return `No definition found for "${name}". Try search_code.`;
  const out = [fuzzy ? `No exact match; similar names:` : `Definitions of ${name}:`];
  for (const d of defs.slice(0, 25)) out.push(`${d.f.rel}:${d.s.line}  ${d.s.sig}`);
  if (defs.length > 25) out.push(`… ${defs.length - 25} more`);
  if (!fuzzy) {
    const re = new RegExp('\\b' + esc(name) + '\\b');
    const defLines = new Set(defs.map((d) => d.f.rel + ':' + d.s.line));
    const refs = [];
    for (const f of files) {
      if (!f.lang || refs.length >= 15) continue;
      let text;
      try { text = fs.readFileSync(path.join(root, f.rel), 'utf8'); } catch (e) { continue; }
      const lines = text.split('\n');
      for (let i = 0; i < lines.length && refs.length < 15; i++) {
        if (re.test(lines[i]) && !defLines.has(f.rel + ':' + (i + 1))) refs.push(`${f.rel}:${i + 1}: ${clipLine(lines[i].trim())}`);
      }
    }
    if (refs.length) out.push('', 'Uses (first 15):', ...refs);
  }
  return cap(out.join('\n'));
}

// ---------- read_code ----------
function readCode(cfg, a) {
  const root = resolveRoot(a.cwd);
  const { abs, rel } = safeFile(root, a.path);
  const text = readText(abs, cfg);
  const lines = text.split('\n');
  if (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
  const n = lines.length;
  const numbers = a.numbers !== false;
  const maxLines = clamp(Number(a.maxLines) || 300, 50, 400);
  const lang = languageFor(rel);
  let s, e, note = '';

  if (a.symbol) {
    const want = String(a.symbol).split('.').pop();
    const syms = lang ? extractSymbols(text, lang) : [];
    const hit = syms.find((x) => x.name === want);
    if (!hit) throw new Error(`Symbol "${a.symbol}" not found in ${rel}. Symbols here: ` + syms.slice(0, 40).map((x) => x.name).join(', '));
    s = hit.line;
    e = Math.min(n, blockEnd(lines, hit.line - 1, lang.style) + 1);
    note = ` (${hit.sig})`;
  } else if (a.start !== undefined || a.end !== undefined) {
    s = clamp(Number(a.start) || 1, 1, n);
    e = clamp(Number(a.end) || s + maxLines - 1, s, n);
    if (e - s + 1 > 400) { e = s + 399; note = ' (limited to 400 lines per call)'; }
  } else if (n <= maxLines) {
    s = 1; e = n;
  } else {
    const syms = lang ? extractSymbols(text, lang) : [];
    const o = [`[${rel} is ${n} lines: too big to send whole. Outline, then the first 40 lines. Ask for a range (path:START-END) or one function (path#name).]`, 'Outline:'];
    for (const x of syms.slice(0, 80)) o.push(`  ${x.line}  ${x.sig}`);
    if (!syms.length) o.push('  (no definitions recognised)');
    o.push('', 'First 40 lines:', lines.slice(0, 40).join('\n'));
    return cap(o.join('\n'));
  }
  const w = String(e).length;
  const body = lines.slice(s - 1, e).map((l, i) => (numbers ? String(s + i).padStart(w) + '│ ' + l : l)).join('\n');
  const partial = s !== 1 || e !== n;
  const head = numbers
    ? `${rel} lines ${s}-${e} of ${n}${note}. The numbers and │ are NOT part of the file: never put them in FIND text.\n`
    : (partial ? `[${rel} lines ${s}-${e} of ${n}${note}]\n` : '');
  return cap(head + body, 24000);
}

// ---------- check_syntax ----------
async function checkSyntax(cfg, a) {
  const root = resolveRoot(a.cwd);
  const paths = Array.isArray(a.paths) ? a.paths.slice(0, 20) : [];
  if (!paths.length) throw new Error('paths is required (array of file paths)');
  let ok = 0, skipped = 0;
  const bad = [], notes = [];
  for (const p of paths) {
    let f;
    try { f = safeFile(root, String(p)); } catch (e) { skipped++; continue; }
    const c = forExt(path.extname(f.rel));
    if (!c) { skipped++; continue; }
    const r = await c.run(f.abs);
    if (r.skipped) { skipped++; if (r.note) notes.push(r.note); }
    else if (r.ok) { ok++; if (r.note) notes.push(f.rel + ': ' + r.note); }
    else bad.push(`  ✗ ${f.rel}: ${r.message}`);
  }
  const head = `SYNTAX CHECK: ${ok} ok, ${bad.length} error(s), ${skipped} skipped`;
  return [head, ...bad, ...Array.from(new Set(notes)).slice(0, 3).map((n) => '  note: ' + n)].join('\n');
}

function buildTools(cfg) {
  const cwdP = { type: 'string', description: 'Project root (filled in automatically).' };
  return [
    {
      name: 'repo_map',
      description: 'Ranked map of the project: files with their classes and functions (line numbers included).',
      parameters: { type: 'object', properties: { cwd: cwdP, query: { type: 'string', description: 'Words about the task; matching files rank higher.' }, focus: { type: 'array', description: 'Paths to rank higher.' }, maxTokens: { type: 'number' } } },
      handler: async (a) => repoMap(cfg, a || {})
    },
    {
      name: 'search_code',
      description: 'Search project text for a string or regex; returns path:line matches.',
      parameters: { type: 'object', properties: { cwd: cwdP, pattern: { type: 'string' }, regex: { type: 'boolean' }, caseSensitive: { type: 'boolean' }, glob: { type: 'string', description: 'e.g. src/**/*.js or *.py' }, context: { type: 'number', description: 'Lines around each match (0-3).' }, maxResults: { type: 'number' } }, required: ['pattern'] },
      handler: async (a) => searchCode(cfg, a || {})
    },
    {
      name: 'find_symbol',
      description: 'Locate where a function, class or type is defined, and where it is used.',
      parameters: { type: 'object', properties: { cwd: cwdP, name: { type: 'string' } }, required: ['name'] },
      handler: async (a) => findSymbol(cfg, a || {})
    },
    {
      name: 'read_code',
      description: 'Read part of a file: a line range or one function. Big files return an outline first.',
      parameters: { type: 'object', properties: { cwd: cwdP, path: { type: 'string' }, start: { type: 'number' }, end: { type: 'number' }, symbol: { type: 'string', description: 'Function or class name to read.' }, numbers: { type: 'boolean' } }, required: ['path'] },
      handler: async (a) => readCode(cfg, a || {})
    },
    {
      name: 'check_syntax',
      description: 'Check files for syntax errors (JS, JSON, Python, shell) without running them.',
      parameters: { type: 'object', properties: { cwd: cwdP, paths: { type: 'array', description: 'File paths relative to the project root.' } }, required: ['paths'] },
      handler: async (a) => checkSyntax(cfg, a || {})
    }
  ];
}

module.exports = { buildTools };