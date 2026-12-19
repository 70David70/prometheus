// plugins/code-intel/lib/project.js
'use strict';
const fs = require('fs');
const path = require('path');
const { walk } = require('./walk');
const { languageFor, byId } = require('./languages');
const { extractSymbols, extractImports } = require('./symbols');

const cache = new Map();   // root -> Map(rel -> { mtimeMs, size, data })

function resolveImport(lang, rel, spec, fileSet) {
  const dir = path.posix.dirname(rel);
  const first = (list) => list.find((c) => fileSet.has(c)) || null;
  if (lang.id === 'javascript') {
    if (!spec.startsWith('.')) return null;
    const base = path.posix.normalize(path.posix.join(dir, spec));
    const c = ['', ...lang.exts].map((e) => base + e);
    for (const e of lang.exts) c.push(base + '/index' + e);
    return first(c);
  }
  if (lang.id === 'python') {
    let dots = 0;
    while (spec[dots] === '.') dots++;
    const mod = spec.slice(dots).replace(/\./g, '/');
    const bases = dots ? [path.posix.join(dir, ...Array(dots - 1).fill('..'), mod)] : [mod, path.posix.join(dir, mod)];
    const c = [];
    for (const b of bases) c.push(path.posix.normalize(b + '.py'), path.posix.normalize(b + '/__init__.py'));
    return first(c);
  }
  if (lang.id === 'c') return first([path.posix.normalize(path.posix.join(dir, spec)), path.posix.normalize(spec)]);
  return null;
}

// Re-parses only files whose size or modification time changed.
function indexProject(root, cfg) {
  const files = walk(root, cfg);
  let rc = cache.get(root);
  if (!rc) { rc = new Map(); cache.set(root, rc); }
  const seen = new Set();
  const out = [];
  for (const f of files) {
    const lang = languageFor(f.rel);
    if (!lang) { out.push({ rel: f.rel, lang: null, lines: null, symbols: [], imports: [], size: f.size }); continue; }
    const hit = rc.get(f.rel);
    let data;
    if (hit && hit.mtimeMs === f.mtimeMs && hit.size === f.size) data = hit.data;
    else {
      let text;
      try { text = fs.readFileSync(f.abs, 'utf8'); } catch (e) { continue; }
      if (text.indexOf('\0') !== -1) continue;
      data = { lines: text.split('\n').length, symbols: extractSymbols(text, lang), rawImports: extractImports(text, lang) };
      rc.set(f.rel, { mtimeMs: f.mtimeMs, size: f.size, data });
    }
    seen.add(f.rel);
    out.push({ rel: f.rel, lang: lang.id, lines: data.lines, symbols: data.symbols, rawImports: data.rawImports, imports: [], size: f.size });
  }
  for (const k of Array.from(rc.keys())) if (!seen.has(k)) rc.delete(k);
  const set = new Set(out.map((o) => o.rel));
  const inDeg = new Map();
  for (const o of out) {
    if (!o.lang) continue;
    const lang = byId.get(o.lang);
    for (const spec of o.rawImports || []) {
      const r = resolveImport(lang, o.rel, spec, set);
      if (r && r !== o.rel) { o.imports.push(r); inDeg.set(r, (inDeg.get(r) || 0) + 1); }
    }
  }
  return { files: out, inDeg };
}

module.exports = { indexProject };