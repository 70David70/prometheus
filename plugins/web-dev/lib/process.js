// plugins/web-dev/lib/process.js
'use strict';
// web_process tool: policy layer over the generic processes service.
// Only allows scripts that exist in package.json, refuses install commands,
// screens the script body against dangerous patterns.
const fs = require('fs');
const path = require('path');
const serve = require('./serve');

const DANGEROUS_PATTERNS = [
  { re: /\bsudo\b/i, why: 'privilege escalation (sudo)' },
  { re: /\bsu\s/i, why: 'user switch (su)' },
  { re: /\brm\s+(-\w+\s+)*-\w*r/i, why: 'recursive rm' },
  { re: /\brm\s+(-\w+\s+)*(~|\$HOME)\b/i, why: 'rm of home directory' },
  { re: /\brm\s+(-\w+\s+)*\/(\s|$)/i, why: 'rm of root directory' },
  { re: /\bmkfs/i, why: 'filesystem format (mkfs)' },
  { re: /\bdd\b/i, why: 'raw disk tool (dd)' },
  { re: /\b(shred|wipe|scrub)\b/i, why: 'secure erase tool' },
  { re: /\b(shutdown|reboot|halt|poweroff)\b/i, why: 'power control' },
  { re: /\bchown\b/i, why: 'ownership change (chown)' },
  { re: /\bchmod\s+(-\w+\s+)*\d{3,4}\s+(~|\$HOME|\*|\/)/, why: 'chmod on home/root/star' },
  { re: /\b(useradd|userdel|usermod|passwd)\b/i, why: 'account management' },
  { re: /\bcrontab\b/i, why: 'scheduled task (crontab)' },
  { re: /(iptables|nftables|\bufw\b|firewall-cmd)/i, why: 'firewall modification' },
  { re: /\/dev\/(sd[a-z]|nvme|hd[a-z]|disk|mmcblk|xvd)/i, why: 'raw block device' },
  { re: /\/etc\/(passwd|shadow|sudoers|hosts)\b/i, why: 'critical system file' },
  { re: /\/boot\//i, why: 'boot partition' },
  { re: /\bkill(all)?\s+(-\w+\s+)*1\b/i, why: 'kill PID 1 (init)' },
  { re: /:\(\)\s*\{/, why: 'fork bomb' },
  { re: /\b(curl|wget)\b[^|]*\|\s*(ba|z|da)?sh/i, why: 'piping remote script into a shell' },
  { re: /\bfind\b[^|]*\s-(exec|execdir|ok|okdir|delete)\b/i, why: 'find with -exec/-delete' }
];

const INSTALL_RE = /\b(?:npm|pnpm|yarn|bun)\s+(?:install|i|ci|add)\b/;
const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]/g;
const URL_RE = /https?:\/\/(?:127\.0\.0\.1|localhost|\[::1\]):(\d+)(?:\/[^\s]*)?/;
const BLOCKED_PORTS = new Set([Number(process.env.QWEN_BRIDGE_PORT) || 4321, Number(process.env.WEBDEV_FIXTURE_PORT) || 4322]);

function checkDangerous(command) {
  for (const d of DANGEROUS_PATTERNS) {
    if (d.re.test(command)) {
      return { ok: false, reason: 'BLOCKED: dangerous pattern (' + d.why + ')' };
    }
  }
  return { ok: true };
}

function readPackage(dir) {
  const file = path.join(dir, 'package.json');
  let st;
  try { st = fs.statSync(file); } catch (e) { return null; }
  if (!st.isFile() || st.size > 512 * 1024) return null;
  try {
    const text = fs.readFileSync(file, 'utf8');
    const data = JSON.parse(text.replace(/^\uFEFF/, ''));
    return (data && typeof data === 'object' && !Array.isArray(data)) ? data : null;
  } catch (e) { return null; }
}

function packageManager(dir) {
  const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch (e) { return false; } };
  if (isFile(path.join(dir, 'pnpm-lock.yaml'))) return 'pnpm';
  if (isFile(path.join(dir, 'yarn.lock'))) return 'yarn';
  if (isFile(path.join(dir, 'bun.lockb')) || isFile(path.join(dir, 'bun.lock'))) return 'bun';
  return 'npm';
}

async function processStart(svc, a) {
  const v = serve.validateDir(a && (a.dir || a.cwd));
  if (!v.ok) throw new Error(v.reason);
  const dir = v.real;
  const script = String((a && a.script) || '').trim();
  if (!script) throw new Error('Missing script name.');

  const pkg = readPackage(dir);
  if (!pkg) throw new Error('No package.json found in ' + dir);
  const scripts = (pkg.scripts && typeof pkg.scripts === 'object') ? pkg.scripts : {};
  if (!scripts[script]) throw new Error('Script "' + script + '" not found in package.json. Available: ' + Object.keys(scripts).slice(0, 10).join(', '));

  for (const name of ['pre' + script, script, 'post' + script]) {   // npm also runs the pre and post scripts
    const body = scripts[name];
    if (typeof body !== 'string') continue;
    const where = name === script ? '' : ' (in the "' + name + '" script that runs with it)';
    const dang = checkDangerous(body);
    if (!dang.ok) throw new Error(dang.reason + where);
    if (INSTALL_RE.test(body)) throw new Error('Install commands in script body are not allowed' + where + '.');
  }

  const pm = packageManager(dir);
  const command = pm + ' run ' + script;

  const procs = svc;
  const existing = procs.list().find((p) => p.command === command && p.dir === dir);
  if (existing && existing.alive) {
    const out = await waitForUrl(procs, existing.pid);
    return Object.assign({ reused: true }, existing, out);
  }
  if (existing) procs.stop(existing.pid);   // it exited: drop the dead entry so a fresh start is allowed

  const started = procs.start(command, dir, script);
  const out = await waitForUrl(procs, started.pid);
  return Object.assign(started, out);
}

async function answers(url) {   // any HTTP answer means the server is up
  try { await fetch(url, { signal: AbortSignal.timeout(1500) }); return true; } catch (e) { return false; }
}

async function waitForUrl(procs, pid) {
  const deadline = Date.now() + 30000;
  let cursor = 0, seen = '', candidate = null;
  while (Date.now() < deadline) {
    const o = procs.output(pid, cursor);
    cursor = o.cursor;
    seen = (seen + o.text.replace(ANSI, '')).slice(-4000);   // Vite/Next colour the port: strip codes first
    if (!candidate) {
      const m = seen.match(URL_RE);
      if (m && !BLOCKED_PORTS.has(Number(m[1]))) {
        try { candidate = { url: new URL(m[0]).origin + '/', port: Number(m[1]) }; } catch (e) { }
      }
    }
    if (candidate && await answers(candidate.url)) return Object.assign({ ready: true }, candidate);
    if (!o.alive && o.text === '') {
      return { url: null, exited: true, note: 'The process exited before it printed a reachable URL.', tail: seen.slice(-800) };
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  if (candidate) return Object.assign({ ready: false, note: 'A URL was printed but is not answering yet. The process is still running.' }, candidate);
  return { url: null, note: 'No URL detected in output after 30 s. The process is still running.', tail: seen.slice(-800) };
}

async function processList(svc) {
  return { processes: svc.list() };
}

async function processOutput(svc, a) {
  const pid = Number(a && a.pid);
  const cursor = Number(a && a.cursor) || 0;
  const o = svc.output(pid, cursor);
  return Object.assign({}, o, { text: String(o.text || '').replace(ANSI, '') });   // cursor counts raw characters
}

async function processStop(svc, a) {
  const pid = Number(a && a.pid);
  return svc.stop(pid);
}

function register(registry) {
  registry.registerTool('web-dev', {
    name: 'web_process',
    description: 'Manage long-running dev servers and backend processes. Actions: start (dir + script from package.json), list, output (pid + cursor), stop (pid). Returns the detected URL when the server prints one. Max 3 processes. Refuses install commands and dangerous script bodies. Use this instead of /run for servers that must stay up.',
    parameters: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['start', 'list', 'output', 'stop'] },
        dir: { type: 'string', description: 'Absolute path of the project folder (for start). Defaults to the project root.' },
        cwd: { type: 'string', description: 'Filled in automatically with the project root; used when dir is omitted.' },
        script: { type: 'string', description: 'Script name from package.json (for start).' },
        pid: { type: 'number', description: 'Process ID (for output/stop).' },
        cursor: { type: 'number', description: 'Output cursor from previous call (for output).' }
      }
    },
    annotations: { readOnlyHint: false }
  }, async (args) => {
    const svc = registry.getService('processes');
    if (!svc) throw new Error('The processes service is not available.');
    const action = String((args && args.action) || 'list');
    if (action === 'start') return await processStart(svc, args);
    if (action === 'list') return await processList(svc);
    if (action === 'output') return await processOutput(svc, args);
    if (action === 'stop') return await processStop(svc, args);
    throw new Error('Unknown action: ' + action);
  });
}

module.exports = { register };