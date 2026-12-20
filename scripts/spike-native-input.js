// FILE: scripts/spike-native-input.js
'use strict';
// HTR-08 spike (UV-47). Question: can Prometheus send keyboard input to ONE window
// owned by a process it started, and to no other window?
//
// Ships no capability. Windows: start two WinForms windows, send to the first only,
// read BOTH textboxes back. POSIX: capability report only (Wayland refuses synthetic
// input from another client by design — a platform fact, not a bug to code around).
//
// Run: node scripts/spike-native-input.js
// Do not touch the keyboard or mouse while it runs (~15 s). Everything it starts is
// killed on exit, on error and on a watchdog.

const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn, spawnSync } = require('child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const psq = (s) => "'" + String(s).replace(/'/g, "''") + "'";
const readIf = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch (e) { return null; } };

async function waitForFile(p, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const t = readIf(p);
    if (t && t.trim()) return t.trim();
    await sleep(150);
  }
  return null;
}

function powershellPath() {
  const p = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32',
    'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(p) ? p : 'powershell';
}

function targetScript(hwndFile, textFile, title, left) {
  return [
    "$ErrorActionPreference = 'Stop'",
    'Add-Type -AssemblyName System.Windows.Forms',
    '$hwndFile = ' + psq(hwndFile),
    '$textFile = ' + psq(textFile),
    '$f = New-Object System.Windows.Forms.Form',
    '$f.Text = ' + psq(title),
    '$f.Width = 380; $f.Height = 140',
    "$f.StartPosition = 'Manual'",
    '$f.Left = ' + Number(left) + '; $f.Top = 90',
    '$t = New-Object System.Windows.Forms.TextBox',
    "$t.Multiline = $true; $t.Dock = 'Fill'",
    '$f.Controls.Add($t)',
    '$tick = New-Object System.Windows.Forms.Timer',
    '$tick.Interval = 200',
    '$tick.Add_Tick({ [System.IO.File]::WriteAllText($textFile, $t.Text) })',
    '$life = New-Object System.Windows.Forms.Timer',
    '$life.Interval = 25000',
    '$life.Add_Tick({ $f.Close() })',
    '$f.Add_Shown({',
    '  [System.IO.File]::WriteAllText($hwndFile, [string]$f.Handle.ToInt64())',
    '  $t.Focus() | Out-Null',
    '  $tick.Start(); $life.Start()',
    '})',
    '[void]$f.ShowDialog()'
  ].join('\r\n');
}

const SENDER = [
  'param([string]$Hwnd, [string]$Text, [string]$Mode)',
  "$ErrorActionPreference = 'Stop'",
  'Add-Type @"',
  'using System;',
  'using System.Runtime.InteropServices;',
  'public class Native {',
  '  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);',
  '  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();',
  '  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);',
  '  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);',
  '  [DllImport("user32.dll")] public static extern IntPtr PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);',
  '}',
  '"@',
  '$h = [IntPtr][int64]$Hwnd',
  "if (-not [Native]::IsWindow($h)) { Write-Output 'RESULT=nowindow'; exit 2 }",
  '$owner = [uint32]0',
  '[Native]::GetWindowThreadProcessId($h, [ref]$owner) | Out-Null',
  "Write-Output ('OWNER=' + $owner)",
  "if ($Mode -eq 'post') {",
  '  foreach ($ch in $Text.ToCharArray()) {',
  '    [Native]::PostMessage($h, 0x0102, [IntPtr][int]$ch, [IntPtr]0) | Out-Null',
  '    Start-Sleep -Milliseconds 15',
  '  }',
  "  Write-Output 'RESULT=post-sent'",
  '} else {',
  '  [Native]::SetForegroundWindow($h) | Out-Null',
  '  Start-Sleep -Milliseconds 300',
  '  if ([Native]::GetForegroundWindow() -ne $h) {',
  "    Write-Output 'RESULT=foreground-mismatch'",
  '    exit 3',
  '  }',
  '  Add-Type -AssemblyName System.Windows.Forms',
  '  [System.Windows.Forms.SendKeys]::SendWait($Text)',
  "  Write-Output 'RESULT=sendkeys-sent'",
  '}'
].join('\r\n');

async function windowsSpike() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-input-'));
  const ps = powershellPath();
  const kids = [];
  const kill = (pid) => {
    try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) { }
  };
  const cleanup = () => { for (const k of kids) kill(k.pid); try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { } };
  const watchdog = setTimeout(() => { console.log('\nWATCHDOG: 40 s reached, killing everything.'); cleanup(); process.exit(1); }, 40000);

  const out = { platform: 'win32', powershell: ps, mechanisms: {}, leak: {}, notes: [] };
  try {
    fs.writeFileSync(path.join(dir, 'send.ps1'), SENDER);
    const targets = [];
    for (const [name, left] of [['A', 60], ['B', 480]]) {
      const hwndFile = path.join(dir, name + '.hwnd');
      const textFile = path.join(dir, name + '.text');
      fs.writeFileSync(textFile, '');
      fs.writeFileSync(path.join(dir, name + '.ps1'), targetScript(hwndFile, textFile, 'Prometheus spike ' + name, left));
      const child = spawn(ps, ['-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', path.join(dir, name + '.ps1')], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
      kids.push(child);
      let err = '';
      child.stderr.on('data', (d) => { err += d.toString(); });
      const hwnd = await waitForFile(hwndFile, 12000);
      if (!hwnd) {
        out.notes.push(name + ' window never appeared. ' + (err.trim().slice(0, 300) || 'no stderr'));
        throw new Error('target ' + name + ' did not start');
      }
      targets.push({ name, pid: child.pid, hwnd, textFile });
    }
    out.targets = targets.map((t) => ({ name: t.name, pid: t.pid, hwnd: t.hwnd }));

    const A = targets[0], B = targets[1];
    for (const mode of ['post', 'sendkeys']) {
      const marker = mode === 'post' ? 'post-ok' : 'keys-ok';
      const before = readIf(B.textFile) || '';
      const r = spawnSync(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', path.join(dir, 'send.ps1'), '-Hwnd', A.hwnd, '-Text', marker, '-Mode', mode],
        { encoding: 'utf8', timeout: 15000 });
      const stdout = String(r.stdout || '').trim();
      const owner = (/OWNER=(\d+)/.exec(stdout) || [])[1];
      await sleep(900);
      const aText = readIf(A.textFile) || '';
      const bText = readIf(B.textFile) || '';
      out.mechanisms[mode] = {
        sender: (stdout.split('\n').pop() || '').trim() || 'no output',
        stderr: String(r.stderr || '').trim().slice(0, 200),
        ownerPid: owner || null,
        ownerMatchesTarget: String(owner) === String(A.pid),
        landedOnTarget: aText.includes(marker),
        targetText: aText.slice(0, 80)
      };
      out.leak[mode] = { otherWindowChanged: bText !== before, otherWindowGotMarker: bText.includes(marker) };
    }
    out.notes.push('SendKeys needs the target in the foreground (it steals focus); PostMessage does not.');
    out.notes.push('Neither mechanism reaches an app that reads raw input (DirectX games); that needs SendInput and is a separate decision.');
  } catch (e) {
    out.error = e.message;
  } finally {
    clearTimeout(watchdog);
    cleanup();
  }
  return out;
}

function posixReport() {
  const which = (t) => {
    const r = spawnSync('sh', ['-c', 'command -v ' + t], { encoding: 'utf8' });
    return r.status === 0 ? String(r.stdout || '').trim() : null;
  };
  const session = process.env.XDG_SESSION_TYPE || (process.env.WAYLAND_DISPLAY ? 'wayland' : (process.env.DISPLAY ? 'x11' : 'unknown'));
  const tools = { xdotool: which('xdotool'), ydotool: which('ydotool'), wtype: which('wtype') };
  const wayland = session === 'wayland';
  return {
    platform: process.platform, session,
    waylandDisplay: process.env.WAYLAND_DISPLAY || null,
    xDisplay: process.env.DISPLAY || null,
    tools,
    verdict: wayland
      ? 'DEFER: a Wayland compositor refuses synthetic input from another client by design. A portal (libei / RemoteDesktop) would be a new dependency and a separate approval.'
      : (tools.xdotool
        ? 'X11 with xdotool present: a mechanism is available. Not implemented yet; the window fixture and the scoping test are still owed.'
        : 'DEFER: X11 without xdotool (or an unknown session). No dependency-free mechanism confirmed.')
  };
}

(async () => {
  console.log('HTR-08 native-input spike (UV-47). Do not touch the keyboard or mouse.\n');
  const result = process.platform === 'win32' ? await windowsSpike() : posixReport();
  console.log(JSON.stringify(result, null, 2));
  if (process.platform === 'win32') {
    const m = result.mechanisms || {};
    const ok = (x) => x && x.landedOnTarget && x.ownerMatchesTarget;
    const leak = Object.values(result.leak || {}).some((x) => x.otherWindowGotMarker);
    console.log('\nVERDICT');
    console.log('  window-targeted PostMessage : ' + (ok(m.post) ? 'WORKS' : 'did not land'));
    console.log('  foreground-verified SendKeys: ' + (ok(m.sendkeys) ? 'WORKS' : 'did not land'));
    console.log('  input leaked to the other window: ' + (leak ? 'YES — scoping failed' : 'no'));
    console.log('  PID ownership verified: ' + (ok(m.post) || ok(m.sendkeys) ? 'yes' : 'unproven'));
  }
  process.exit(0);
})();