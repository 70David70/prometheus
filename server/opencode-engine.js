// server/opencode-engine.js
// Which opencode engine this install uses, and whether it is compatible.
// Policy is DATA (opencode-engine.json); this module only resolves and judges.
// It never downloads, installs or launches an engine: acquisition is OCM-07 (FZ).
// An unimplemented mode refuses honestly; it never silently falls back (MIG-D12).
'use strict';

const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const CONTRACT = require('./opencode-engine.json');

const VERSION_RE = /(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?/;
const OUTPUT_CAP = 8192;

function parseVersion(raw) {
  const m = VERSION_RE.exec(String(raw == null ? '' : raw));
  if (!m) return null;
  return { text: m[0], core: [Number(m[1]), Number(m[2]), Number(m[3])], pre: m[4] || '' };
}

// Floor check, not a full semver ordering: numeric segments, and a prerelease of
// the floor itself does not satisfy it. Narrow on purpose (UV-56).
function atLeast(version, floor) {
  const a = parseVersion(version);
  const b = parseVersion(floor);
  if (!a || !b) return false;
  for (let i = 0; i < a.core.length; i++) {
    if (a.core[i] !== b.core[i]) return a.core[i] > b.core[i];
  }
  return !a.pre || a.pre === b.pre;
}

function namesFor(platform) {
  const table = CONTRACT.executableNames || {};
  return table[platform] || table.default || [];
}

// An explicit override first, then PATH. On Windows the .cmd shim must win over
// the extensionless sh script that npm also drops in the same folder.
function candidates(env, platform) {
  const out = [];
  const override = String(env[CONTRACT.binEnvOverride] || '').trim();
  if (override) out.push({ bin: override, source: 'env' });
  for (const dir of String(env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const name of namesFor(platform)) out.push({ bin: path.join(dir, name), source: 'path' });
  }
  return out;
}

function fileExists(p) {
  try { return fs.statSync(p).isFile(); } catch (e) { return false; }
}

function runVersion(bin, args, timeoutMs) {
  return new Promise((resolve) => {
    // A .cmd/.bat shim cannot be spawned without a shell on Windows. The path is
    // quoted and the arguments come from the contract, never from a request.
    const shim = /\.(cmd|bat)$/i.test(bin);
    let child;
    try {
      child = spawn(shim ? '"' + bin + '"' : bin, args, {
        shell: shim, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe']
      });
    } catch (e) { resolve({ code: -1, stdout: '', stderr: String(e.message || e) }); return; }
    let out = '', err = '', done = false;
    const finish = (r) => { if (done) return; done = true; clearTimeout(timer); resolve(r); };
    const timer = setTimeout(() => {
      try { child.kill(); } catch (e) { }
      finish({ code: null, stdout: out, stderr: err, timedOut: true });
    }, timeoutMs);
    const cap = (s, chunk) => (s.length < OUTPUT_CAP ? s + chunk : s);
    child.stdout.on('data', (d) => { out = cap(out, d.toString()); });
    child.stderr.on('data', (d) => { err = cap(err, d.toString()); });
    child.on('error', (e) => finish({ code: -1, stdout: out, stderr: String(e.message || e) }));
    child.on('close', (code) => finish({ code, stdout: out, stderr: err }));
  });
}

// The first existing candidate wins, even if its version cannot be read: an
// honest report about the engine we would actually use beats a quiet hunt.
async function resolve(opts) {
  const o = opts || {};
  const env = o.env || process.env;
  const platform = o.platform || process.platform;
  const exists = o.exists || fileExists;
  const run = o.run || runVersion;
  const mode = String(o.mode || CONTRACT.defaultMode);
  const base = { mode, minimumVersion: CONTRACT.minimumVersion, knownGoodVersion: CONTRACT.knownGoodVersion };
  const spec = CONTRACT.modes[mode];
  if (!spec) return Object.assign(base, { ok: false, compatible: false, reason: 'Unknown engine mode "' + mode + '".' });
  if (!spec.implemented) {
    return Object.assign(base, { ok: false, compatible: false, reason: 'Engine mode "' + mode + '" is not available yet. ' + spec.description });
  }
  for (const c of candidates(env, platform)) {
    if (!exists(c.bin)) continue;
    const found = Object.assign(base, { bin: c.bin, source: c.source });
    const r = await run(c.bin, CONTRACT.versionArgs, CONTRACT.versionTimeoutMs);
    if (r && r.timedOut) return Object.assign(found, { ok: false, compatible: false, reason: 'The engine did not report its version in time.' });
    const v = parseVersion(r && r.stdout) || parseVersion(r && r.stderr);
    if (!v) {
      const detail = String((r && (r.stderr || r.stdout)) || '').trim().slice(-200);
      return Object.assign(found, { ok: false, compatible: false, reason: 'Could not read the engine version' + (detail ? ': ' + detail : '.') });
    }
    const compatible = atLeast(v.text, CONTRACT.minimumVersion);
    return Object.assign(found, {
      ok: true, version: v.text, compatible,
      reason: compatible ? '' : 'opencode ' + v.text + ' is older than the required ' + CONTRACT.minimumVersion + '.'
    });
  }
  return Object.assign(base, {
    ok: false, compatible: false,
    reason: 'No opencode executable was found. Install opencode, or set ' + CONTRACT.binEnvOverride + ' to its full path.'
  });
}

// Read-only. Auth is the existing default-deny hook in server.js.
function register(app, deps) {
  const resolveFn = (deps && deps.resolve) || resolve;
  app.get('/opencode/status', async (request) => {
    const mode = request.query && request.query.mode;
    const verdict = await resolveFn(mode ? { mode: String(mode) } : {});
    return Object.assign({ defaultMode: CONTRACT.defaultMode, modes: Object.keys(CONTRACT.modes) }, verdict);
  });
}

module.exports = { register, resolve, atLeast, parseVersion, CONTRACT };