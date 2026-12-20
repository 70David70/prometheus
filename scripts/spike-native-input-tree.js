//scripts/spike-native-input-tree.js
'use strict';
// HTR-08 follow-up spike: descendant-PID ownership.
// Managed processes spawn through the platform shell (cmd.exe on Windows),
// so a window opened by the launched app belongs to a GRANDCHILD of the
// tracked PID. This spike proves a leaf PID resolves up to the harness-started
// root through the real process tree, with a creation-time ordering check
// that rejects recycled-PID chains. No input is sent.
// Run: node scripts/spike-native-input-tree.js

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function powershellPath() {
  const p = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(p) ? p : 'powershell';
}

// pid -> { ppid, created } for every live process.
function processMap(dir) {
  const map = new Map();
  if (process.platform === 'win32') {
    const ps1 = path.join(dir, 'snapshot.ps1');
    fs.writeFileSync(ps1, [
      'Get-CimInstance Win32_Process | ForEach-Object {',
      '  $t = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks } else { 0 }',
      '  "$($_.ProcessId),$($_.ParentProcessId),$t"',
      '}'
    ].join('\n'));
    const r = spawnSync(powershellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', ps1], { encoding: 'utf8', timeout: 20000 });
    if (r.status !== 0) throw new Error('process snapshot failed: ' + String(r.stderr || '').slice(0, 200));
    for (const line of String(r.stdout || '').split(/\r?\n/)) {
      const m = /^(\d+),(\d+),(\d+)$/.exec(line.trim());
      if (m) map.set(Number(m[1]), { ppid: Number(m[2]), created: BigInt(m[3]) });
    }
    return map;
  }
  for (const entry of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue;
    try {
      const stat = fs.readFileSync('/proc/' + entry + '/stat', 'utf8');
      const close = stat.lastIndexOf(')');
      const fields = stat.slice(close + 2).split(' ');
      map.set(Number(entry), { ppid: Number(fields[1]), created: BigInt(fields[19] || '0') });
    } catch (e) { /* exited mid-read */ }
  }
  return map;
}

// Walk up from target; accept only if the chain reaches an owned root.
// A child created BEFORE its parent indicates a recycled PID: refuse.
function resolvesToRoot(map, target, roots) {
  let pid = Number(target), hops = 0;
  const seen = new Set();
  while (hops < 32 && !seen.has(pid)) {
    if (roots.has(pid)) return { ok: true, chain: [...seen, pid] };
    seen.add(pid);
    const e = map.get(pid);
    if (!e) return { ok: false, why: 'pid ' + pid + ' not in snapshot' };
    const parent = map.get(e.ppid);
    if (parent && e.created > 0n && parent.created > 0n && e.created < parent.created) {
      return { ok: false, why: 'creation-order violation at ' + pid };
    }
    pid = e.ppid; hops++;
  }
  return { ok: false, why: 'no owned root within 32 hops' };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-tree-'));
  const pidFile = path.join(dir, 'leaf.pid');
  const out = { platform: process.platform, tests: {} };
  let root = null;
  const kill = () => {
    try {
      if (!root) return;
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(root), '/T', '/F'], { stdio: 'ignore' });
      else process.kill(-root, 'SIGKILL');
    } catch (e) { /* already gone */ }
  };
  const watchdog = setTimeout(() => { console.log('WATCHDOG: 30 s reached, killing everything.'); kill(); process.exit(1); }, 30000);
  try {
    // Same shape as server/processes.js: the platform shell wraps the app.
    let child;
    if (process.platform === 'win32') {
      const ps1 = path.join(dir, 'leaf.ps1');
      fs.writeFileSync(ps1, "$PID | Out-File -Encoding ascii '" + pidFile.replace(/'/g, "''") + "'; Start-Sleep -Seconds 10\n");
      child = spawn('powershell -NoProfile -ExecutionPolicy Bypass -File "' + ps1 + '"', { shell: true, windowsHide: true, stdio: 'ignore' });
    } else {
      child = spawn('sleep 10 & wait', { shell: true, detached: true, stdio: 'ignore' });
    }
    root = child.pid;

    let leaf = null;
    const deadline = Date.now() + 10000;
    while (Date.now() < deadline && leaf == null) {
      await sleep(250);
      if (process.platform === 'win32') {
        try { const t = fs.readFileSync(pidFile, 'utf8').trim(); if (/^\d+$/.test(t)) leaf = Number(t); } catch (e) { }
      } else {
        for (const [pid, e] of processMap(dir)) {
          if (e.ppid === root && pid !== root) { leaf = pid; break; }
        }
      }
    }
    if (leaf == null) throw new Error('leaf process never appeared');

    const map = processMap(dir);
    out.root = root; out.leaf = leaf;
    out.tests.descendantResolves = resolvesToRoot(map, leaf, new Set([root]));
    // The Node process itself is ABOVE the root: it must never resolve down to it.
    const miss = resolvesToRoot(map, process.pid, new Set([root]));
    out.tests.unrelatedRefused = { ok: miss.ok === false, detail: miss };
    const bogus = resolvesToRoot(map, 999999999, new Set([root]));
    out.tests.bogusRefused = { ok: bogus.ok === false, detail: bogus };
  } catch (e) {
    out.error = e.message;
  } finally {
    clearTimeout(watchdog);
    kill();
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
  }
  console.log(JSON.stringify(out, null, 2));
  const t = out.tests || {};
  const pass = t.descendantResolves && t.descendantResolves.ok &&
    t.unrelatedRefused && t.unrelatedRefused.ok &&
    t.bogusRefused && t.bogusRefused.ok;
  console.log('\nVERDICT: ' + (pass ? 'PASS' : 'FAIL'));
  process.exit(pass ? 0 : 1);
})();