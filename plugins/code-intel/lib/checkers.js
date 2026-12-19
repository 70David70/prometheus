// plugins/code-intel/lib/checkers.js
'use strict';
// Syntax checkers by file extension. Nothing here runs project code (parse/compile only).
// To add one, push { exts, run(abs) -> { ok, message?, skipped?, note? } }.
const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');

function run(cmd, args, env) {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: 8000, maxBuffer: 1 << 20, env: env || process.env },
      (err, stdout, stderr) => resolve({ err, stderr: String(stderr || '') }));
  });
}
const short = (msg, abs) => msg.split('\n').filter(Boolean).slice(0, 4).join(' | ').split(abs).join(path.basename(abs)).slice(0, 300);

const checkers = [
  {
    exts: ['.js', '.mjs', '.cjs'],
    async run(abs) {
      // Inside Electron, process.execPath is the Electron binary: this flag makes it behave as plain node.
      const r = await run(process.execPath, ['--check', abs], { ...process.env, ELECTRON_RUN_AS_NODE: '1' });
      if (!r.err) return { ok: true };
      if (/Cannot use import statement|Unexpected token 'export'|import\.meta/.test(r.stderr)) return { ok: true, note: 'ES module syntax, not checked' };
      return { ok: false, message: short(r.stderr, abs) };
    }
  },
  {
    exts: ['.json'],
    async run(abs) {
      try { JSON.parse(fs.readFileSync(abs, 'utf8')); return { ok: true }; }
      catch (e) { return { ok: false, message: e.message }; }
    }
  },
  {
    exts: ['.py'],
    async run(abs) {
      const r = await run('python3', ['-c', 'import ast,sys;ast.parse(open(sys.argv[1],encoding="utf-8").read(),sys.argv[1])', abs]);
      if (!r.err) return { ok: true };
      if (r.err.code === 'ENOENT') return { skipped: true, note: 'python3 not found' };
      return { ok: false, message: short(r.stderr.split('\n').slice(-4).join('\n'), abs) };
    }
  },
  {
    exts: ['.sh'],
    async run(abs) {
      const r = await run('bash', ['-n', abs]);
      if (!r.err) return { ok: true };
      if (r.err.code === 'ENOENT') return { skipped: true, note: 'bash not found' };
      return { ok: false, message: short(r.stderr, abs) };
    }
  }
];

const forExt = (ext) => checkers.find((c) => c.exts.includes(ext.toLowerCase())) || null;
module.exports = { checkers, forExt };