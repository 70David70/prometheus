// FILE: scripts/spike-native-input-sendinput.js
'use strict';
// HTR-08 follow-up spike: SendInput key tap, key hold, mouse click, and PID scoping.
// Run: node scripts/spike-native-input-sendinput.js
// Do not touch the keyboard or mouse while it runs.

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
    await sleep(120);
  }
  return null;
}

function powershellPath() {
  const p = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32',
    'WindowsPowerShell', 'v1.0', 'powershell.exe');
  return fs.existsSync(p) ? p : 'powershell';
}

const TARGET = `
param([string]$HwndFile, [string]$StateFile, [string]$Title, [int]$Left)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing

$f = New-Object System.Windows.Forms.Form
$f.Text = $Title
$f.Width = 420; $f.Height = 220
$f.StartPosition = 'Manual'
$f.Left = $Left; $f.Top = 80
$f.KeyPreview = $true

$t = New-Object System.Windows.Forms.TextBox
$t.Multiline = $true
$t.Location = New-Object System.Drawing.Point(10, 10)
$t.Size = New-Object System.Drawing.Size(380, 80)

$b = New-Object System.Windows.Forms.Button
$b.Text = 'click'
$b.Location = New-Object System.Drawing.Point(10, 105)
$b.Size = New-Object System.Drawing.Size(120, 40)

$f.Controls.Add($t)
$f.Controls.Add($b)

$script:clicks = 0
$script:holds = @()
$script:down = @{}

$b.Add_Click({ $script:clicks++ })

$f.Add_KeyDown({
  param($s, $e)
  if ($e.KeyCode -eq 'A' -and -not $script:down.ContainsKey('A')) {
    $script:down['A'] = [DateTime]::UtcNow.Ticks
  }
})

$f.Add_KeyUp({
  param($s, $e)
  if ($e.KeyCode -eq 'A' -and $script:down.ContainsKey('A')) {
    $d = ([DateTime]::UtcNow.Ticks - $script:down['A']) / 10000
    $script:holds += @{ key = 'A'; durationMs = [int]$d }
    $script:down.Remove('A')
  }
})

$timer = New-Object System.Windows.Forms.Timer
$timer.Interval = 150
$timer.Add_Tick({
  $r = $b.RectangleToScreen($b.ClientRectangle)
  $obj = @{
    text = $t.Text
    clicks = $script:clicks
    holds = $script:holds
    btnX = [int]($r.Left + $r.Width / 2)
    btnY = [int]($r.Top + $r.Height / 2)
  }
  [System.IO.File]::WriteAllText($StateFile, ($obj | ConvertTo-Json -Depth 4 -Compress))
})

$life = New-Object System.Windows.Forms.Timer
$life.Interval = 30000
$life.Add_Tick({ $f.Close() })

$f.Add_Shown({
  [System.IO.File]::WriteAllText($HwndFile, [string]$f.Handle.ToInt64())
  $t.Focus() | Out-Null
  $timer.Start()
  $life.Start()
})

[void]$f.ShowDialog()
`;

const SENDER = `
param([string]$Hwnd, [string]$ExpectedPid, [string]$Mode, [int]$HoldMs, [int]$X, [int]$Y)
$ErrorActionPreference = 'Stop'

Add-Type @"
using System;
using System.Runtime.InteropServices;

public class Native {
  [StructLayout(LayoutKind.Sequential)]
  public struct KEYBDINPUT {
    public ushort wVk;
    public ushort wScan;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct MOUSEINPUT {
    public int dx;
    public int dy;
    public uint mouseData;
    public uint dwFlags;
    public uint time;
    public IntPtr dwExtraInfo;
  }

  [StructLayout(LayoutKind.Explicit)]
  public struct INPUTUNION {
    [FieldOffset(0)] public KEYBDINPUT ki;
    [FieldOffset(0)] public MOUSEINPUT mi;
  }

  [StructLayout(LayoutKind.Sequential)]
  public struct INPUT {
    public uint type;
    public INPUTUNION u;
  }

  [DllImport("user32.dll")] public static extern bool IsWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint pid);
  [DllImport("user32.dll")] public static extern uint SendInput(uint n, INPUT[] inputs, int size);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);

  public static void Key(ushort vk, bool up) {
    INPUT i = new INPUT();
    i.type = 1;
    i.u.ki.wVk = vk;
    i.u.ki.dwFlags = up ? 2u : 0u;
    SendInput(1, new INPUT[] { i }, Marshal.SizeOf(typeof(INPUT)));
  }

  public static void Click() {
    INPUT d = new INPUT();
    d.type = 0;
    d.u.mi.dwFlags = 2u;
    INPUT u = new INPUT();
    u.type = 0;
    u.u.mi.dwFlags = 4u;
    SendInput(2, new INPUT[] { d, u }, Marshal.SizeOf(typeof(INPUT)));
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

[Native]::SetForegroundWindow($h) | Out-Null
Start-Sleep -Milliseconds 300
if ([Native]::GetForegroundWindow() -ne $h) {
  Write-Output 'RESULT=foreground-mismatch'
  exit 4
}

if ($Mode -eq 'key') {
  [Native]::Key(0x58, $false)
  Start-Sleep -Milliseconds 50
  [Native]::Key(0x58, $true)
  Write-Output 'RESULT=key-sent'
} elseif ($Mode -eq 'hold') {
  [Native]::Key(0x41, $false)
  Start-Sleep -Milliseconds $HoldMs
  [Native]::Key(0x41, $true)
  Write-Output 'RESULT=hold-sent'
} elseif ($Mode -eq 'mouse') {
  [Native]::SetCursorPos($X, $Y) | Out-Null
  Start-Sleep -Milliseconds 120
  [Native]::Click()
  Write-Output 'RESULT=mouse-sent'
} else {
  Write-Output 'RESULT=unknown-mode'
  exit 5
}
`;

function state(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; }
}

(async () => {
  if (process.platform !== 'win32') {
    console.log(JSON.stringify({
      platform: process.platform,
      verdict: 'DEFER: this spike is Windows-only. Linux needs X11/Wayland capability evidence.'
    }, null, 2));
    process.exit(0);
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-sendinput-'));
  const ps = powershellPath();
  const kids = [];
  const kill = (pid) => {
    try { spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' }); } catch (e) { }
  };
  const cleanup = () => {
    for (const k of kids) kill(k.pid);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
  };
  const watchdog = setTimeout(() => {
    console.log('\nWATCHDOG: 45 s reached, killing everything.');
    cleanup();
    process.exit(1);
  }, 45000);

  const out = { platform: 'win32', tests: {}, notes: [] };

  try {
    const targetPs = path.join(dir, 'target.ps1');
    const senderPs = path.join(dir, 'sender.ps1');
    fs.writeFileSync(targetPs, TARGET);
    fs.writeFileSync(senderPs, SENDER);

    const targets = [];
    for (const [name, left] of [['A', 60], ['B', 500]]) {
      const hwndFile = path.join(dir, name + '.hwnd');
      const stateFile = path.join(dir, name + '.json');
      const child = spawn(ps, [
        '-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', targetPs, hwndFile, stateFile, 'Prometheus SendInput ' + name, String(left)
      ], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: false });
      kids.push(child);
      let stderr = '';
      child.stderr.on('data', (d) => { stderr += d.toString(); });
      const hwnd = await waitForFile(hwndFile, 12000);
      if (!hwnd) throw new Error(name + ' window did not start: ' + stderr.slice(0, 300));
      await waitForFile(stateFile, 5000);
      targets.push({ name, pid: child.pid, hwnd, stateFile });
    }

    const A = targets[0], B = targets[1];
    out.targets = targets.map((t) => ({ name: t.name, pid: t.pid, hwnd: t.hwnd }));

    function send(hwnd, expectedPid, mode, holdMs, x, y) {
      const r = spawnSync(ps, [
        '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
        '-File', senderPs, String(hwnd), String(expectedPid), mode,
        String(holdMs || 0), String(x || 0), String(y || 0)
      ], { encoding: 'utf8', timeout: 15000 });
      return {
        status: r.status,
        stdout: String(r.stdout || '').trim(),
        stderr: String(r.stderr || '').trim().slice(0, 300)
      };
    }

    // 1. Key tap.
    const beforeKeyB = state(B.stateFile) || {};
    const keySend = send(A.hwnd, A.pid, 'key', 0, 0, 0);
    await sleep(600);
    const aKey = state(A.stateFile) || {};
    const bKey = state(B.stateFile) || {};
    out.tests.keyTap = {
      send: keySend,
      landedOnTarget: String(aKey.text || '').includes('x'),
      leakedToOther: String(bKey.text || '').includes('x') || String(bKey.text || '') !== String(beforeKeyB.text || '')
    };

    // 2. Key hold.
    const holdSend = send(A.hwnd, A.pid, 'hold', 650, 0, 0);
    await sleep(700);
    const aHold = state(A.stateFile) || {};
    const bHold = state(B.stateFile) || {};
    const holds = Array.isArray(aHold.holds) ? aHold.holds : [];
    const longHold = holds.find((h) => Number(h.durationMs) >= 500);
    out.tests.keyHold = {
      send: holdSend,
      landedOnTarget: !!longHold,
      durationMs: longHold ? longHold.durationMs : null,
      leakedToOther: Array.isArray(bHold.holds) && bHold.holds.length > 0
    };

    // 3. Mouse click.
    const aState = state(A.stateFile) || {};
    const beforeClicksB = Number((state(B.stateFile) || {}).clicks || 0);
    const mouseSend = send(A.hwnd, A.pid, 'mouse', 0, aState.btnX, aState.btnY);
    await sleep(600);
    const aMouse = state(A.stateFile) || {};
    const bMouse = state(B.stateFile) || {};
    out.tests.mouseClick = {
      send: mouseSend,
      landedOnTarget: Number(aMouse.clicks || 0) >= 1,
      targetClicks: Number(aMouse.clicks || 0),
      leakedToOther: Number(bMouse.clicks || 0) !== beforeClicksB
    };

    // 4. Wrong expected PID must be refused before input.
    const beforeWrong = state(A.stateFile) || {};
    const wrong = send(A.hwnd, B.pid, 'key', 0, 0, 0);
    await sleep(400);
    const afterWrong = state(A.stateFile) || {};
    out.tests.wrongPid = {
      send: wrong,
      refused: wrong.status !== 0 && /owner-mismatch/.test(wrong.stdout),
      targetChanged: JSON.stringify(beforeWrong) !== JSON.stringify(afterWrong)
    };

    out.notes.push('SendInput is foreground-verified and PID-scoped in this spike.');
    out.notes.push('Raw-input/DirectX/anti-cheat games may still refuse synthetic input; that is a separate bounded test.');
  } catch (e) {
    out.error = e.message;
  } finally {
    clearTimeout(watchdog);
    cleanup();
  }

  console.log(JSON.stringify(out, null, 2));
  const t = out.tests || {};
  const pass =
    t.keyTap && t.keyTap.landedOnTarget && !t.keyTap.leakedToOther &&
    t.keyHold && t.keyHold.landedOnTarget && !t.keyHold.leakedToOther &&
    t.mouseClick && t.mouseClick.landedOnTarget && !t.mouseClick.leakedToOther &&
    t.wrongPid && t.wrongPid.refused && !t.wrongPid.targetChanged;

  console.log('\nVERDICT');
  console.log('  SendInput key tap: ' + (t.keyTap && t.keyTap.landedOnTarget ? 'WORKS' : 'did not land'));
  console.log('  SendInput key hold: ' + (t.keyHold && t.keyHold.landedOnTarget ? 'WORKS' : 'did not land'));
  console.log('  SendInput mouse click: ' + (t.mouseClick && t.mouseClick.landedOnTarget ? 'WORKS' : 'did not land'));
  console.log('  wrong PID refused: ' + (t.wrongPid && t.wrongPid.refused ? 'yes' : 'no'));
  console.log('  overall: ' + (pass ? 'PASS' : 'FAIL'));
  process.exit(pass ? 0 : 1);
})();