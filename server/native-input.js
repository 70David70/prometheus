//server/native-input
'use strict';
// HTR-08 native input (SZ, HTR-D3) — mechanism, policy and state.
// Windows: foreground-verified SendInput, proven by scripts/spike-native-input-sendinput.js.
// Linux: honest refusal. Wayland refuses synthetic input from other clients by design;
// X11 window-scoped injection is not implemented. Deferred (UV-47).
// Rules: input only to windows owned by harness-started processes (strict PID equality);
// consent per session unless a saved project rule exists; never auto-approved;
// kill switch always available, no consent needed.
// Honest limits: ownership accepts descendants of harness-started roots (creation-order
// checked, snapshot-based); a click must land inside the target window's rectangle;
// foreground is acquired via AttachThreadInput (F-117) and verified before the action,
// with one bounded retry; failure refuses before any input.
// The kill flag is in-memory: a restart has no in-flight input and no session grants.
// Saved project rules persist in <configDir>/native-input.json (same pattern as processes.js).

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');
const { configDir } = require('./config-home');

const STATE_FILE = path.join(configDir(), 'native-input.json');
const MAX_HOLD_MS = 10000;
const SENDER_TIMEOUT_MS = 15000;

const VK = {
  space: 0x20, enter: 0x0d, tab: 0x09, escape: 0x1b, esc: 0x1b, backspace: 0x08,
  delete: 0x2e, up: 0x26, down: 0x28, left: 0x25, right: 0x27,
  shift: 0x10, ctrl: 0x11, control: 0x11, alt: 0x12,
  home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22
};
for (let i = 0; i < 26; i++) VK[String.fromCharCode(97 + i)] = 0x41 + i;
for (let i = 0; i < 10; i++) VK[String(i)] = 0x30 + i;
for (let i = 1; i <= 12; i++) VK['f' + i] = 0x6f + i;

const sessionGrants = new Map();   // session -> { cwd, ts }
let saved = new Set();             // realpath of projects with a durable rule
let killed = false;
let inFlight = false;
let senderDir = null;

function loadState() {
  try {
    const j = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    if (Array.isArray(j.saved)) saved = new Set(j.saved.filter((s) => typeof s === 'string'));
  } catch (e) { /* first run */ }
}
function persist() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true, mode: 0o700 });
    fs.writeFileSync(STATE_FILE, JSON.stringify({ saved: [...saved] }, null, 2), { mode: 0o600 });
  } catch (e) { /* consent still works in memory; a restart forgets saved rules */ }
}
function realpathOrResolve(p) { try { return fs.realpathSync(p); } catch (e) { return path.resolve(p); } }
function validSession(s) { return typeof s === 'string' && s.length >= 1 && s.length <= 128 && !/[\x00-\x1f]/.test(s); }
function normHwnd(h) {
  if (typeof h === 'number' && Number.isInteger(h) && h > 0) return String(h);
  if (typeof h === 'string' && /^[1-9]\d{0,19}$/.test(h)) return h;
  return null;
}
function sessionType() {
  const raw = String(process.env.XDG_SESSION_TYPE || '').toLowerCase();
  if (raw === 'wayland' || raw === 'x11' || raw === 'tty') return raw;
  if (process.env.WAYLAND_DISPLAY) return 'wayland';
  if (process.env.DISPLAY) return 'x11';
  return 'unknown';
}
function powershellPath() {
  return path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}
function capability() {
  if (process.platform === 'win32') {
    if (fs.existsSync(powershellPath())) return { available: true, reason: '' };
    return { available: false, reason: 'Windows PowerShell was not found. Native input is not available.' };
  }
  const st = sessionType();
  const why = st === 'wayland' ? 'Wayland refuses synthetic input from other clients by design. '
    : st === 'x11' ? 'X11 window-scoped synthetic injection is not implemented. '
    : 'No graphical session was detected. ';
  return {
    available: false, sessionType: st,
    reason: 'Native input is not available on this Linux session (' + st + '). ' + why + 'Deferred (UV-47); the mechanism is proven on Windows.'
  };
}

function validateAction(a) {
  if (!a || typeof a !== 'object') return { ok: false, reason: 'action must be an object.' };
  if (a.type === 'key') {
    const key = String(a.key || '').toLowerCase();
    const vk = VK[key];
    if (!vk) return { ok: false, reason: 'Unknown key: ' + key + '. Allowed: a-z, 0-9, space, enter, tab, escape, backspace, delete, arrows, shift, ctrl, alt, home, end, pageup, pagedown, f1-f12.' };
    let hold = 0;
    if (a.durationMs !== undefined) {
      hold = Number(a.durationMs);
      if (!Number.isInteger(hold) || hold < 0 || hold > MAX_HOLD_MS) return { ok: false, reason: 'durationMs must be an integer 0..' + MAX_HOLD_MS + '.' };
    }
    return { ok: true, mode: hold > 0 ? 'hold' : 'key', vk, holdMs: hold, x: 0, y: 0 };
  }
  if (a.type === 'click') {
    const x = Number(a.x), y = Number(a.y);
    if (!Number.isInteger(x) || !Number.isInteger(y) || Math.abs(x) > 100000 || Math.abs(y) > 100000) return { ok: false, reason: 'click x/y must be integers within ±100000.' };
    return { ok: true, mode: 'mouse', vk: 0, holdMs: 0, x, y };
  }
  return { ok: false, reason: 'Unknown action type: ' + String(a.type) + '. Allowed: key, click.' };
}

// Generalised from the PASS spike (scripts/spike-native-input-sendinput.js):
// same structs, same checks, same order. New: WindowContains refuses a click
// outside the target rectangle before any input (fail-closed).
const SENDER = `
param([string]$Hwnd, [string]$ExpectedPid, [string]$Mode, [int]$Vk, [int]$HoldMs, [int]$X, [int]$Y)
$ErrorActionPreference = 'Stop'

Add-Type @"
using System;
using System.Runtime.InteropServices;

[StructLayout(LayoutKind.Sequential)]
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

public class Native {
  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)]
  public struct INPUTUNION { [FieldOffset(0)] public KEYBDINPUT ki; [FieldOffset(0)] public MOUSEINPUT mi; }
  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT { public uint type; public INPUTUNION u; }

  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out RECT r);
  [DllImport("user32.dll")] public static extern bool BringWindowToTop(IntPtr h);
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int n);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool AttachThreadInput(uint idAttach, uint idAttachTo, bool attach);
  [DllImport("kernel32.dll")] public static extern uint GetCurrentThreadId();

  public static void Key(ushort vk, bool up) {
    INPUT i = new INPUT();
    i.type = 1;
    i.u.ki.wVk = vk;
    i.u.ki.dwFlags = up ? 2u : 0u;
    SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT)));
  }
  public static void Click() {
    INPUT d = new INPUT(); d.type = 0; d.u.mi.dwFlags = 2u;
    INPUT u = new INPUT(); u.type = 0; u.u.mi.dwFlags = 4u;
    SendInput(2, new INPUT[] { d, u }, Marshal.SizeOf(typeof(INPUT)));
  }
  public static bool WindowContains(IntPtr h, int x, int y) {
    RECT r;
    if (!GetWindowRect(h, out r)) return false;
    return x >= r.Left && x < r.Right && y >= r.Top && y < r.Bottom;
  }
  // F-117: a bridge-spawned process has no foreground rights. Briefly share the
  // foreground thread's input queue, restore only if minimized, bring to top.
  // No input goes to any other window; the queue is detached immediately.
  public static bool ForceForeground(IntPtr h) {
    IntPtr fg = GetForegroundWindow();
    uint our = GetCurrentThreadId();
    uint fgThread = 0;
    if (fg != IntPtr.Zero) { uint p; fgThread = GetWindowThreadProcessId(fg, out p); }
    bool attached = fgThread != 0 && fgThread != our && AttachThreadInput(our, fgThread, true);
    if (IsIconic(h)) ShowWindow(h, 9); // SW_RESTORE, only when minimized
    BringWindowToTop(h);
    bool ok = SetForegroundWindow(h);
    if (attached) AttachThreadInput(our, fgThread, false);
    return ok;
  }
}
"@

$h = [IntPtr][int64]$Hwnd
if (-not [Native]::IsWindow($h)) { Write-Output 'RESULT=nowindow'; exit 2 }

$owner = [uint32]0
[Native]::GetWindowThreadProcessId($h, [ref]$owner) | Out-Null
if ($owner -ne [uint32]$ExpectedPid) {
  Write-Output ("RESULT=owner-mismatch owner=" + $owner + " expected=" + $ExpectedPid)
  exit 3
}

[Native]::ForceForeground($h) | Out-Null
Start-Sleep -Milliseconds 300
if ([Native]::GetForegroundWindow() -ne $h) {
  [Native]::ForceForeground($h) | Out-Null
  Start-Sleep -Milliseconds 300
  if ([Native]::GetForegroundWindow() -ne $h) { Write-Output 'RESULT=foreground-mismatch'; exit 4 }
}

if ($Mode -eq 'key') {
  [Native]::Key([uint16]$Vk, $false)
  Start-Sleep -Milliseconds 50
  [Native]::Key([uint16]$Vk, $true)
  Write-Output 'RESULT=key-sent'
} elseif ($Mode -eq 'hold') {
  [Native]::Key([uint16]$Vk, $false)
  Start-Sleep -Milliseconds $HoldMs
  [Native]::Key([uint16]$Vk, $true)
  Write-Output 'RESULT=hold-sent'
} elseif ($Mode -eq 'mouse') {
  if (-not [Native]::WindowContains($h, $X, $Y)) { Write-Output 'RESULT=outside-window'; exit 6 }
  [Native]::SetCursorPos($X, $Y) | Out-Null
  Start-Sleep -Milliseconds 120
  [Native]::Click()
  Write-Output 'RESULT=mouse-sent'
} else {
  Write-Output 'RESULT=unknown-mode'
  exit 5
}
`;

function ensureDir() {
  if (!senderDir) senderDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-native-input-'));
  return senderDir;
}
function ensureSenderFile() {
  const f = path.join(ensureDir(), 'sender.ps1');
  if (!fs.existsSync(f)) fs.writeFileSync(f, SENDER, 'utf8');
  return f;
}

// Descendant ownership (UV-52, proven by scripts/spike-native-input-tree.js):
// a managed process or shell command wraps the app, so the window belongs to a
// DESCENDANT of the tracked PID. Walk up from the target through a real process
// snapshot; accept only if the chain reaches a harness-started root. A child
// created BEFORE its parent indicates a recycled PID: refuse. Snapshot failure
// refuses (fail-closed). Honest limit: the snapshot is a moment in time; the
// sender still re-checks the window's own PID and foreground before any input.
const SNAPSHOT = [
  'Get-CimInstance Win32_Process | ForEach-Object {',
  '  $t = if ($_.CreationDate) { $_.CreationDate.ToUniversalTime().Ticks } else { 0 }',
  '  "$($_.ProcessId),$($_.ParentProcessId),$t"',
  '}'
].join('\n');

function processSnapshot() {
  return new Promise((resolve) => {
    const map = new Map();
    if (process.platform !== 'win32') {
      try {
        for (const entry of fs.readdirSync('/proc')) {
          if (!/^\d+$/.test(entry)) continue;
          try {
            const stat = fs.readFileSync('/proc/' + entry + '/stat', 'utf8');
            const fields = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
            map.set(Number(entry), { ppid: Number(fields[1]), created: BigInt(fields[19] || '0') });
          } catch (e) { /* exited mid-read */ }
        }
      } catch (e) { /* empty map: refuse */ }
      resolve(map); return;
    }
    let f;
    try { f = path.join(ensureDir(), 'snapshot.ps1'); if (!fs.existsSync(f)) fs.writeFileSync(f, SNAPSHOT, 'utf8'); }
    catch (e) { resolve(map); return; }
    let child, stdout = '', settled = false;
    try { child = spawn(powershellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', f], { stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true }); }
    catch (e) { resolve(map); return; }
    const timer = setTimeout(() => { if (settled) return; settled = true; try { child.kill(); } catch (e) { } resolve(map); }, 15000);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.on('error', () => { if (settled) return; settled = true; clearTimeout(timer); resolve(map); });
    child.on('close', () => {
      if (settled) return; settled = true; clearTimeout(timer);
      for (const line of stdout.split(/\r?\n/)) {
        const m = /^(\d+),(\d+),(\d+)$/.exec(line.trim());
        if (m) map.set(Number(m[1]), { ppid: Number(m[2]), created: BigInt(m[3]) });
      }
      resolve(map);
    });
  });
}

function resolvesToRoot(map, target, roots) {
  let pid = Number(target), hops = 0;
  const seen = new Set();
  while (hops < 32 && !seen.has(pid)) {
    if (roots.has(pid)) return true;
    seen.add(pid);
    const e = map.get(pid);
    if (!e) return false;
    const parent = map.get(e.ppid);
    if (parent && e.created > 0n && parent.created > 0n && e.created < parent.created) return false;
    pid = e.ppid; hops++;
  }
  return false;
}

async function isOwnedPid(pid, roots) {
  if (roots.has(pid)) return true;
  try { return resolvesToRoot(await processSnapshot(), pid, roots); }
  catch (e) { return false; }
}

function runSender(args) {
  return new Promise((resolve) => {
    let file;
    try { file = ensureSenderFile(); } catch (e) { resolve({ ok: false, code: 500, error: 'Could not prepare the input sender: ' + e.message }); return; }
    let child;
    try {
      child = spawn(powershellPath(), ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', file].concat(args),
        { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    } catch (e) { resolve({ ok: false, code: 500, error: 'Spawn failed: ' + e.message }); return; }
    let stdout = '', stderr = '', settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch (e) { }
      resolve({ ok: false, code: 504, error: 'Native input sender timed out after ' + Math.round(SENDER_TIMEOUT_MS / 1000) + 's.' });
    }, SENDER_TIMEOUT_MS);
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (e) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      resolve({ ok: false, code: 500, error: 'PowerShell could not start: ' + e.message });
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true; clearTimeout(timer);
      const m = /RESULT=([a-z-]+)/.exec(stdout);
      const result = m ? m[1] : '';
      if (code === 0 && /^(key-sent|hold-sent|mouse-sent)$/.test(result)) { resolve({ ok: true, result }); return; }
      const map = {
        'nowindow': [403, 'The target window no longer exists. No input was sent.'],
        'owner-mismatch': [403, 'The window is not owned by the expected harness process. Refused before any input.'],
        'foreground-mismatch': [409, 'The target window could not be brought to the foreground. No input was sent.'],
        'outside-window': [403, 'The click point is outside the target window rectangle. Refused before any input.'],
        'unknown-mode': [500, 'The sender rejected the action mode.']
      };
      const hit = map[result];
      if (hit) { resolve({ ok: false, code: hit[0], error: hit[1], result }); return; }
      resolve({ ok: false, code: 500, error: 'Native input sender failed (exit ' + code + '): ' + (stderr || stdout).trim().slice(0, 300) });
    });
  });
}

function register(app, opts) {
  const validateCwd = opts.validateCwd;
  const getOwnedPids = opts.getOwnedPids;
  loadState();
  process.on('exit', () => { try { if (senderDir) fs.rmSync(senderDir, { recursive: true, force: true }); } catch (e) { } });

  app.get('/native-input/status', async () => {
    const cap = capability();
    return {
      platform: process.platform,
      available: cap.available,
      reason: cap.reason,
      sessionType: cap.sessionType || null,
      killed,
      ownedPids: [...getOwnedPids()],
      consent: { sessions: sessionGrants.size, savedProjects: saved.size }
    };
  });

  app.post('/native-input/consent', async (request, reply) => {
    const b = request.body || {};
    const action = String(b.action || '');
    if (action !== 'grant' && action !== 'revoke') return reply.code(400).send({ error: 'action must be "grant" or "revoke".' });
    const save = b.save === true;
    if (action === 'grant') {
      if (killed) return reply.code(403).send({ error: 'Native input is killed. Reset the kill switch before granting consent.', blocked: true, killed: true });
      if (!validSession(b.session)) return reply.code(400).send({ error: 'session must be a non-empty string (max 128 chars).' });
      const c = validateCwd(b.cwd);
      if (!c.ok || !c.explicit) return reply.code(400).send({ error: c.reason || 'cwd must be an absolute existing project folder.' });
      const real = realpathOrResolve(c.cwd);
      sessionGrants.set(b.session, { cwd: real, ts: Date.now() });
      if (save) { saved.add(real); persist(); }
      return { ok: true, session: b.session, cwd: real, saved: save };
    }
    if (save) {
      const c = validateCwd(b.cwd);
      if (!c.ok || !c.explicit) return reply.code(400).send({ error: c.reason || 'cwd must be an absolute existing folder.' });
      saved.delete(realpathOrResolve(c.cwd));
      persist();
      return { ok: true, revoked: 'saved', cwd: c.cwd };
    }
    if (!validSession(b.session)) return reply.code(400).send({ error: 'session must be a non-empty string.' });
    sessionGrants.delete(b.session);
    return { ok: true, revoked: 'session', session: b.session };
  });

  // Kill switch: always reachable, no consent, works on every platform.
  app.post('/native-input/kill', async (request) => {
    const b = request.body || {};
    if (b.reset === true) { killed = false; return { ok: true, killed: false }; }
    killed = true;
    sessionGrants.clear();
    return { ok: true, killed: true, note: 'All session consent cleared. Saved project rules remain. Reset with {reset:true}.' };
  });

  // Refusal order: killed -> shape -> consent -> ownership -> platform -> sender.
  app.post('/native-input/send', async (request, reply) => {
    const b = request.body || {};
    if (killed) return reply.code(403).send({ error: 'Native input is killed. Reset the kill switch first.', blocked: true, killed: true });
    if (!validSession(b.session)) return reply.code(400).send({ error: 'session must be a non-empty string (max 128 chars).' });
    const act = validateAction(b.action);
    if (!act.ok) return reply.code(400).send({ error: act.reason });
    const pid = Number(b.pid);
    if (!Number.isInteger(pid) || pid <= 0) return reply.code(400).send({ error: 'pid must be a positive integer.' });
    const hwnd = normHwnd(b.hwnd);
    if (!hwnd) return reply.code(400).send({ error: 'hwnd must be a positive window handle (number or digit string).' });
    const c = validateCwd(b.cwd);
    if (!c.ok || !c.explicit) return reply.code(400).send({ error: c.reason || 'cwd must be an absolute existing project folder.' });
    const real = realpathOrResolve(c.cwd);
    const g = sessionGrants.get(b.session);
    if (!((g && g.cwd === real) || saved.has(real))) {
      return reply.code(403).send({ error: 'Native input needs consent: grant it for this session, or save a rule for this project.', blocked: true });
    }
    if (!(await isOwnedPid(pid, getOwnedPids()))) {
      return reply.code(403).send({ error: 'PID ' + pid + ' was not started by the harness and is not a descendant of a harness-started process. Native input only drives windows of harness-started processes.', blocked: true });
    }
    const cap = capability();
    if (!cap.available) return reply.code(403).send({ error: cap.reason, blocked: true, platform: process.platform });
    if (inFlight) return reply.code(409).send({ error: 'Another native-input action is in flight. Wait for it to finish.', blocked: true });
    inFlight = true;
    try {
      const r = await runSender([hwnd, String(pid), act.mode, String(act.vk), String(act.holdMs), String(act.x), String(act.y)]);
      if (r.ok) return { ok: true, result: r.result, pid, hwnd };
      return reply.code(r.code).send({ error: r.error, blocked: true, result: r.result || null });
    } finally { inFlight = false; }
  });
}

module.exports = { register };