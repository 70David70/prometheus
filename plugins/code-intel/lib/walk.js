// plugins/code-intel/lib/walk.js
'use strict';
const fs = require('fs');
const path = require('path');

const IGNORE_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', 'out', 'target', '.venv', 'venv', '__pycache__',
  '.next', '.cache', 'coverage', '.idea', '.vscode', '.gradle', 'vendor', '.godot', '.import', 'obj']);
const BINARY_EXT = /\.(png|jpe?g|gif|webp|ico|bmp|svgz|pdf|zip|gz|tgz|7z|rar|exe|dll|so|dylib|o|a|class|jar|wasm|ttf|otf|woff2?|mp[34]|wav|ogg|mov|avi|bin|dat|lock|pyc|sqlite3?|db)$/i;
// Files that may hold secrets. They are never mapped, searched, read or syntax-checked.
const DENY = [
  /(^|\/)\.env(\.|$)/, /\.(pem|key|p12|pfx|keystore|jks|kdbx)$/i, /(^|\/)id_(rsa|dsa|ed25519|ecdsa)/,
  /(^|\/)(credentials|secrets?)(\.|$)/i, /(^|\/)\.(npmrc|netrc|pgpass)$/
];
const isDenied = (rel) => DENY.some((r) => r.test(rel));

// Basic .gitignore support (no negation rules).
function makeGitIgnore(root) {
  let lines;
  try { lines = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split(/\r?\n/); } catch (e) { return () => false; }
  const rules = [];
  for (let l of lines) {
    l = l.trim();
    if (!l || l[0] === '#' || l[0] === '!') continue;
    const dirOnly = l.endsWith('/');
    if (dirOnly) l = l.slice(0, -1);
    const anchored = l.startsWith('/') || l.includes('/');
    l = l.replace(/^\//, '');
    const re = l.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]').replace(/\u0000/g, '.*');
    rules.push({ dirOnly, re: new RegExp(anchored ? '^' + re + '(/|$)' : '(^|/)' + re + '(/|$)') });
  }
  return (rel, isDir) => rules.some((r) => (!r.dirOnly || isDir) && r.re.test(rel));
}

const cache = new Map();   // root -> { at, files }

function walk(root, cfg = {}) {
  const now = Date.now();
  const c = cache.get(root);
  if (c && now - c.at < 1000) return c.files;
  const maxBytes = cfg.maxFileBytes || 1000000;
  const maxFiles = cfg.maxFiles || 20000;
  const gitIgnored = makeGitIgnore(root);
  const extra = new Set(cfg.ignoreDirs || []);
  const files = [];
  const stack = [''];
  while (stack.length && files.length < maxFiles) {
    const relDir = stack.pop();
    let entries;
    try { entries = fs.readdirSync(path.join(root, relDir), { withFileTypes: true }); } catch (e) { continue; }
    for (const e of entries) {
      if (e.isSymbolicLink()) continue;
      const rel = relDir ? relDir + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (IGNORE_DIRS.has(e.name) || extra.has(e.name) || gitIgnored(rel, true)) continue;
        stack.push(rel);
      } else if (e.isFile()) {
        if (BINARY_EXT.test(e.name) || isDenied(rel) || gitIgnored(rel, false)) continue;
        let st;
        try { st = fs.statSync(path.join(root, rel)); } catch (err) { continue; }
        if (st.size > maxBytes) continue;
        files.push({ rel, abs: path.join(root, rel), size: st.size, mtimeMs: st.mtimeMs });
      }
    }
  }
  files.sort((a, b) => (a.rel < b.rel ? -1 : 1));
  cache.set(root, { at: now, files });
return files;
}
// HTR-07b: the 1 s TTL is a perf guard only. A successful /write or /run may have
// changed the tree, so the hook in server.js busts the cache explicitly.
function invalidate(root) {
if (root === undefined) cache.clear();
else cache.delete(root);
}
module.exports = { walk, isDenied, invalidate };