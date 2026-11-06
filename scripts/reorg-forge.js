// scripts/reorg-forge.js  —  moves forge/js/* into core/ agent/ ui/ and rewrites EVERY import.
// Dry run:  node scripts/reorg-forge.js          Apply:  node scripts/reorg-forge.js --apply
const fs = require('fs');
const path = require('path');

const APPLY = process.argv.includes('--apply');
const FORGE = path.resolve(__dirname, '..', 'forge');
const JS = path.join(FORGE, 'js');

const GROUPS = {
  'core': ['state', 'store', 'prompts', 'parser', 'prometheus-md', 'filesystem'],
  'agent': ['loop', 'transport', 'bridge'],
  'ui': ['dom', 'palette', 'composer', 'chat-search', 'context-meter', 'prefs'],
  'ui/registries': ['panels', 'tabs', 'components']
};
const dest = { 'main.js': 'main.js', 'themes.js': null };   // null = replaced by forge/themes/index.js
for (const [dir, names] of Object.entries(GROUPS)) for (const n of names) dest[n + '.js'] = dir + '/' + n + '.js';

if (!fs.existsSync(path.join(FORGE, 'themes', 'index.js'))) {
  console.error('Create forge/themes/index.js (and the theme folders) first.');
  process.exit(1);
}

const files = fs.readdirSync(JS).filter((f) => f.endsWith('.js'));
const newAbs = new Map();
for (const f of files) {
  if (!(f in dest)) { console.warn('SKIPPED (not in the plan):', f); continue; }
  newAbs.set(path.join(JS, f), dest[f] === null ? path.join(FORGE, 'themes', 'index.js') : path.join(JS, dest[f]));
}

const IMPORT_RE = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(['"])(\.{1,2}\/[^'"]+)\2/g;
const rel = (fromDir, target) => {
  const r = path.relative(fromDir, target).split(path.sep).join('/');
  return r.startsWith('.') ? r : './' + r;
};

for (const f of files) {
  const oldPath = path.join(JS, f);
  if (!newAbs.has(oldPath)) continue;
  const newPath = newAbs.get(oldPath);
  if (dest[f] === null) {
    console.log((APPLY ? 'DELETE ' : 'WOULD DELETE ') + 'js/' + f + '  (replaced by themes/index.js)');
    if (APPLY) fs.unlinkSync(oldPath);
    continue;
  }
  const src = fs.readFileSync(oldPath, 'utf8').replace(IMPORT_RE, (m, pre, q, spec) => {
    const target = path.resolve(path.dirname(oldPath), spec);
    return pre + q + rel(path.dirname(newPath), newAbs.get(target) || target) + q;
  });
  console.log((APPLY ? 'MOVE   ' : 'WOULD MOVE ') + 'js/' + f + '  ->  ' + path.relative(FORGE, newPath));
  if (APPLY) {
    fs.mkdirSync(path.dirname(newPath), { recursive: true });
    fs.writeFileSync(newPath, src);
    if (newPath !== oldPath) fs.unlinkSync(oldPath);
  }
}

for (const h of ['index.html', 'tests.html']) {
  const p = path.join(FORGE, h);
  if (!fs.existsSync(p)) continue;
  const before = fs.readFileSync(p, 'utf8');
  const after = before.replace(/\bjs\/([\w-]+)\.js/g, (m, n) => (n !== 'main' && dest[n + '.js']) ? 'js/' + dest[n + '.js'] : m);
  if (after !== before) { console.log((APPLY ? 'EDIT   ' : 'WOULD EDIT ') + h); if (APPLY) fs.writeFileSync(p, after); }
}

if (APPLY) {   // check that every relative import now points at a real file
  const bad = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) { if (e.name !== 'node_modules') walk(p); continue; }
      if (!e.name.endsWith('.js')) continue;
      const re = new RegExp(IMPORT_RE.source, 'g');
      const s = fs.readFileSync(p, 'utf8');
      let m;
      while ((m = re.exec(s))) if (!fs.existsSync(path.resolve(path.dirname(p), m[3]))) bad.push(path.relative(FORGE, p) + '  ->  ' + m[3]);
    }
  })(FORGE);
  console.log(bad.length ? '\nBROKEN IMPORTS:\n' + bad.join('\n') : '\nAll relative imports resolve.');
}