// server/processes
'use strict';
// Generic managed process service. Mechanism only; policy lives in plugins.
// Spawns detached processes, captures output, provides cursor-based reading,
// and kills the whole tree on stop or launcher exit.
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const MAX_PROCESSES = 3;
const HEAD_BYTES = 4096;
const TAIL_BYTES = 60 * 1024;
const READ_MAX = 3000;   // max chars per output() call

const PIDFILE_DIR = path.join(os.homedir(), '.config', 'qwen-cockpit');
const PIDFILE = path.join(PIDFILE_DIR, 'managed-processes.json');

const processes = new Map();   // pid -> { pid, command, dir, script, startedAt, platformStarttime, head, tail, bytes, cursor, alive }
let nextCursor = 1;

function isPosix() { return process.platform !== 'win32'; }

function ensurePidfileDir() {
  try { fs.mkdirSync(PIDFILE_DIR, { recursive: true, mode: 0o700 }); } catch (e) {}
}

function readPidfile() {
  try { return JSON.parse(fs.readFileSync(PIDFILE, 'utf8')); } catch (e) { return []; }
}

function writePidfile(list) {
  ensurePidfileDir();
  try { fs.writeFileSync(PIDFILE, JSON.stringify(list, null, 2), { mode: 0o600 }); } catch (e) {}
}

function syncPidfile() {
  const list = [];
  for (const [pid, p] of processes) {
    if (p.alive) {
      list.push({ pid, command: p.command, dir: p.dir, startedAt: p.startedAt, platformStarttime: p.platformStarttime });
    }
  }
  writePidfile(list);
}

function getLinuxStartTime(pid) {
  try {
    const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8');
    // The comm field (2) can contain spaces and parens, so find the last ')'
    const closeParen = stat.lastIndexOf(')');
    if (closeParen === -1) return null;
    const fields = stat.slice(closeParen + 2).split(' ');
    // field 22 is starttime (0-indexed after the ')' it's index 19)
    return fields[19] || null;
  } catch (e) { return null; }
}

function killTree(pid) {
  try {
    if (isPosix()) {
      process.kill(-pid, 'SIGKILL');
    } else {
      spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }).unref();
    }
  } catch (e) { /* already gone */ }
}

function signal(pid, sig) {
  try {
    if (isPosix()) {
      process.kill(-pid, sig);
    } else {
      // Windows: no SIGINT equivalent, just kill
      if (sig === 'SIGINT') killTree(pid);
    }
  } catch (e) { /* already gone */ }
}

function reapOrphans() {
  const list = readPidfile();
  if (!list.length) return;
  for (const entry of list) {
    if (!entry.pid) continue;
    if (isPosix()) {
      const currentStart = getLinuxStartTime(entry.pid);
      // Only kill if the PID is alive AND its start time matches our record (prevents killing recycled PIDs)
      if (currentStart && currentStart === entry.platformStarttime) {
        try { process.kill(-entry.pid, 'SIGKILL'); } catch (e) { try { process.kill(entry.pid, 'SIGKILL'); } catch (e2) {} }
      }
    } else {
      // Windows best-effort: we can't easily verify PID recycling without WMI, so just try to kill it.
      try { spawn('taskkill', ['/pid', String(entry.pid), '/T', '/F'], { stdio: 'ignore' }).unref(); } catch (e) {}
    }
  }
  writePidfile([]);
}

function start(command, dir, script) {
  if ([...processes.values()].filter((p) => p.alive).length >= MAX_PROCESSES) {
    throw new Error('Maximum ' + MAX_PROCESSES + ' managed processes already running. Stop one first.');
  }
  let child;
  try {
    child = spawn(command, { shell: true, cwd: dir, detached: isPosix(), stdio: ['ignore', 'pipe', 'pipe'] });
  } catch (e) {
    throw new Error('Spawn failed: ' + e.message);
  }
  const pid = child.pid;
  const entry = {
    pid, command, dir, script: script || null, startedAt: Date.now(),
    platformStarttime: isPosix() ? getLinuxStartTime(pid) : null,
    head: '', tail: '', bytes: 0, cursor: nextCursor++, alive: true
  };
  processes.set(pid, entry);
  syncPidfile();

  const capture = (text) => {
    entry.bytes += text.length;
    if (entry.head.length < HEAD_BYTES) {
      const room = HEAD_BYTES - entry.head.length;
      entry.head += text.slice(0, room);
      text = text.slice(room);
    }
    if (text) {
      entry.tail += text;
      if (entry.tail.length > TAIL_BYTES) {
        entry.tail = entry.tail.slice(-TAIL_BYTES);
      }
    }
  };

  child.stdout.on('data', (d) => capture(d.toString()));
  child.stderr.on('data', (d) => capture(d.toString()));
  child.on('exit', () => { entry.alive = false; syncPidfile(); });
  child.on('error', () => { entry.alive = false; syncPidfile(); });

  return { pid, command, dir, script: script || null };
}

function list() {
  const out = [];
  for (const [pid, p] of processes) {
    out.push({
      pid, command: p.command, dir: p.dir, script: p.script,
      startedAt: p.startedAt, alive: p.alive, bytes: p.bytes
    });
  }
  return out;
}

function output(pid, cursor) {
  const p = processes.get(pid);
  if (!p) throw new Error('No such process: ' + pid);
  // cursor = absolute character offset. head covers [0, head.length), tail covers the last tail.length chars.
  const total = p.bytes;
  const tailStart = total - p.tail.length;
  let seen = Math.max(0, Number(cursor) || 0);
  if (seen >= total) return { pid, text: '', cursor: total, dropped: 0, alive: p.alive };
  let dropped = 0, text;
  if (seen < p.head.length) {
    text = p.head.slice(seen, seen + READ_MAX);
  } else {
    if (seen < tailStart) { dropped = tailStart - seen; seen = tailStart; }   // slid out of the tail window
    text = p.tail.slice(seen - tailStart, seen - tailStart + READ_MAX);
  }
  return { pid, text, cursor: seen + text.length, dropped, alive: p.alive };
}

function stop(pid) {
  const p = processes.get(pid);
  if (!p) return { stopped: false, reason: 'not found' };
  signal(pid, 'SIGINT');
  setTimeout(() => killTree(pid), 2000);   // always escalate; the entry is deleted below
  processes.delete(pid);
  syncPidfile();
  return { stopped: true, pid };
}

function stopAll() {
  for (const pid of processes.keys()) {
    killTree(pid);
  }
  processes.clear();
  syncPidfile();
}

// Reap any orphans left by a previous crash before we start managing new ones
reapOrphans();

process.on('exit', stopAll);
process.on('SIGINT', () => { stopAll(); process.exit(); });
process.on('SIGTERM', () => { stopAll(); process.exit(); });

module.exports = { start, list, output, stop, stopAll };