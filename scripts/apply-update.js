//scripts/apply-update.js
'use strict';
// Updater stage B: apply a prepared, hash-verified update BEFORE the bridge
// starts. Called by launch-chrome.js (step 0), so it covers npm start and
// prometheus.exe alike. Nothing runs while the server is live: no file locks,
// no job-object problems. All sync on purpose (~100 small files).
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const CFG = path.join(os.homedir(), '.config', 'qwen-cockpit');
const STAGE = path.join(CFG, 'update-stage');
const PENDING = path.join(STAGE, 'pending.json');
const RESULT = path.join(CFG, 'update-result.json');
const BACKUPS = path.join(CFG, 'update-backup');

const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');
// Keep in sync with server/update-check.js.
function safeRel(p) {
  const s = String(p || '');
  if (!s || s.includes('\\') || path.isAbsolute(s) || /^[A-Za-z]:/.test(s)) return false;
  return s.split('/').every(x => x && x !== '.' && x !== '..' && !x.startsWith('.') && x !== 'node_modules');
}
function writeResult(r) {
  try { fs.mkdirSync(CFG, { recursive: true }); fs.writeFileSync(RESULT, JSON.stringify(r, null, 2)); } catch (e) { }
}

function applyPendingUpdate(root) {
  let pending;
  try { pending = JSON.parse(fs.readFileSync(PENDING, 'utf8')); } catch (e) { return; }   // nothing staged
  try {
    // The config dir is shared between the installed copy and a repo checkout:
    // only apply a stage that was prepared for THIS app root.
    if (!pending || pending.appRoot !== fs.realpathSync(root)) return;
    const dir = path.join(STAGE, String(pending.version || ''));
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
    if (manifest.version !== pending.version) throw new Error('staged manifest/pending version mismatch');
    const entries = Object.entries(manifest.files || {});
    if (!entries.length) throw new Error('staged manifest is empty');
    if (fs.existsSync(path.join(root, '.git')) && pending.gitOverride !== true) {
      throw new Error('app folder is a git checkout; update refused (use git pull, or re-approve with the override)');
    }
    // 1. Re-verify every staged file at apply time (tamper/corruption guard).
    for (const [rel, meta] of entries) {
      if (!safeRel(rel)) throw new Error('unsafe path in manifest: ' + rel);
      if (sha256(fs.readFileSync(path.join(dir, 'files', rel))) !== meta.sha256) {
        throw new Error('hash mismatch at apply time: ' + rel);
      }
    }
    const deletions = (pending.deletions || []).filter(safeRel);
    // Deps only when a package.json/lock actually changes on THIS disk.
    let needsDeps = false;
    for (const [rel, meta] of entries) {
      if (!/(^|\/)package(-lock)?\.json$/.test(rel)) continue;
      try { if (sha256(fs.readFileSync(path.join(root, rel))) !== meta.sha256) { needsDeps = true; break; } }
      catch (e) { needsDeps = true; break; }
    }
    // 2. Back up everything we will overwrite or delete.
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const backup = path.join(BACKUPS, (pending.from || 'unknown') + '-' + stamp);
    const backedUp = [], created = [];
    const backupOne = (rel) => {
      const dst = path.join(root, rel);
      if (!fs.existsSync(dst)) return;
      if (fs.lstatSync(dst).isSymbolicLink()) throw new Error('refusing to touch symlink: ' + rel);
      const b = path.join(backup, rel);
      fs.mkdirSync(path.dirname(b), { recursive: true });
      fs.copyFileSync(dst, b);
      backedUp.push(rel);
    };
    for (const [rel] of entries) backupOne(rel);
    for (const rel of deletions) backupOne(rel);
    // 3. Swap (rollback on any failure).
    try {
      for (const [rel] of entries) {
        const dst = path.join(root, rel);
        if (!fs.existsSync(dst)) created.push(rel);
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.copyFileSync(path.join(dir, 'files', rel), dst);
      }
      for (const rel of deletions) fs.rmSync(path.join(root, rel), { force: true });
    } catch (swapErr) {
      for (const rel of created) { try { fs.rmSync(path.join(root, rel), { force: true }); } catch (e) { } }
      for (const rel of backedUp) { try { fs.copyFileSync(path.join(backup, rel), path.join(root, rel)); } catch (e) { } }
      throw new Error('swap failed, rolled back: ' + swapErr.message);
    }
    // 4. Snapshot for the NEXT update's deletion list (dotfile: never shipped, never AI-readable).
    fs.writeFileSync(path.join(root, '.prometheus-release.json'), JSON.stringify({
      version: pending.version,
      files: Object.fromEntries(entries.map(([r, m]) => [r, m.sha256]))
    }, null, 2));
    // 5. Dependencies.
    let depsFailed = false;
    if (needsDeps) {
      console.log('[update] package files changed — running install-deps.js');
      const r = spawnSync(process.execPath, [path.join(root, 'scripts', 'install-deps.js')], { cwd: root, stdio: 'inherit' });
      depsFailed = !!(r.error || r.status !== 0);
      if (depsFailed) console.error('[update] WARNING: dependency install failed. Run: node scripts/install-deps.js');
    }
    writeResult({ ok: true, version: pending.version, from: pending.from || '', at: Date.now(), backup, depsFailed });
    console.log('[update] applied v' + pending.version + ' (backup: ' + backup + ')');
    // 6. Clean stage + marker; keep the 3 newest backups.
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
    try { fs.rmSync(PENDING, { force: true }); } catch (e) { }
    try {
      const olds = fs.readdirSync(BACKUPS)
        .map(n => ({ n, t: fs.statSync(path.join(BACKUPS, n)).mtimeMs }))
        .sort((a, b) => a.t - b.t);
      while (olds.length > 3) fs.rmSync(path.join(BACKUPS, olds.shift().n), { recursive: true, force: true });
    } catch (e) { }
  } catch (e) {
    console.error('[update] APPLY FAILED: ' + e.message);
    writeResult({ ok: false, version: pending && pending.version, at: Date.now(), error: e.message });
    try { fs.rmSync(PENDING, { force: true }); } catch (e2) { }
    // Startup continues with the old (or rolled-back) files.
  }
}

module.exports = { applyPendingUpdate };