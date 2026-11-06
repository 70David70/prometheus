// node scripts/check-forge-imports.js
const fs = require('fs');
const path = require('path');
const FORGE = path.resolve(__dirname, '..', 'forge');
const files = [];
(function walk(d) {
  for (const e of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, e.name);
    if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); }
    else if (/\.(js|html)$/.test(e.name)) files.push(p);
  }
})(FORGE);

const cache = new Map();
function exportsOf(file) {
  if (cache.has(file)) return cache.get(file);
  const s = fs.readFileSync(file, 'utf8'), set = new Set();
  let m;
  const r1 = /export\s+(?:async\s+)?(?:function\*?|const|let|var|class)\s+([A-Za-z_$][\w$]*)/g;
  while ((m = r1.exec(s))) set.add(m[1]);
  const r2 = /export\s*\{([^}]*)\}/g;
  while ((m = r2.exec(s))) for (const part of m[1].split(',')) {
    const t = part.trim(); if (!t) continue;
    const a = t.split(/\s+as\s+/); set.add((a[1] || a[0]).trim());
  }
  if (/export\s+default/.test(s)) set.add('default');
  cache.set(file, set);
  return set;
}

const problems = [];
for (const f of files) {
  const s = fs.readFileSync(f, 'utf8');
  const rel = path.relative(FORGE, f);
  let m;
  const re = /import\s+([\s\S]*?)\s+from\s*['"]([^'"]+)['"]/g;
  while ((m = re.exec(s))) {
    if (!m[2].startsWith('.')) continue;
    const target = path.resolve(path.dirname(f), m[2]);
    if (!fs.existsSync(target)) { problems.push(rel + ': file not found  ' + m[2]); continue; }
    if (!target.endsWith('.js')) continue;
    const have = exportsOf(target);
    const clause = m[1];
    const named = /\{([\s\S]*)\}/.exec(clause);
    if (named) for (const part of named[1].split(',')) {
      const name = part.trim().split(/\s+as\s+/)[0].trim();
      if (name && !have.has(name)) problems.push(rel + ': "' + name + '" is not exported by ' + m[2]);
    }
    if (/^\s*[A-Za-z_$][\w$]*\s*(,|$)/.test(clause) && !have.has('default')) problems.push(rel + ': ' + m[2] + ' has no default export');
  }
  if (f.endsWith('.html')) {
    const re2 = /(?:src|href)="([^"#?:]+)"/g;
    while ((m = re2.exec(s))) if (!fs.existsSync(path.resolve(path.dirname(f), m[1]))) problems.push(rel + ': missing file  ' + m[1]);
  }
}
console.log(problems.length ? 'PROBLEMS:\n' + problems.join('\n') : 'OK: every import resolves and every imported name exists.');