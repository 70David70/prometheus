//scripts/test-native-input-live.js
'use strict';
// HTR-08 bounded live test (UV-52): a real key hold and mouse click through
// /native-input/send into windows the HARNESS started. Launch path is the real
// product path: COMMANDS -> shell -> node -> PowerShell fixture, so the window
// belongs to a DESCENDANT of the tracked PID (exactly like web_process apps).
// Verifies landing via the fixture's own state file, no cross-window leak,
// wrong-PID refusal before any input, and the kill switch.
// Requires: bridge running, Windows, a desktop session.
// Run: node scripts/test-native-input-live.js
// Do not touch the keyboard or mouse while it runs (~20 s).

const fs = require('fs');
const path = require('path');
const os = require('os');

const BASE = process.env.BRIDGE_URL || 'http://127.0.0.1:4321';
let TOKEN = String(process.env.BRIDGE_TOKEN || '').trim();
if (!TOKEN) {
  try { TOKEN = fs.readFileSync(path.join(require('../server/config-home').configDir(), 'bridge-token'), 'utf8').trim(); }
  catch (e) { console.error('Could not read the bridge token.'); process.exit(1); }
}
const AUTH = { 'X-Bridge-Token': TOKEN, 'Content-Type': 'application/json' };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function api(route, body, method) {
  const res = await fetch(BASE + route, { method: method || 'POST', headers: AUTH, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}
function state(p) { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (e) { return null; } }
async function waitForFile(p, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { const t = fs.readFileSync(p, 'utf8').trim(); if (t) return t; } catch (e) { }
    await sleep(150);
  }
  return null;
}

// The proven spike fixture (scripts/spike-native-input-sendinput.js), plus a PID file.
const TARGET = `
param([string]$HwndFile, [string]$StateFile, [string]$PidFile, [string]$Title, [int]$Left)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
$f = New-Object System.Windows.Forms.Form
$f.Text = $Title; $f.Width = 420; $f.Height = 220
$f.StartPosition = 'Manual'; $f.Left = $Left; $f.Top = 80; $f.KeyPreview = $true
$t = New-Object System.Windows.Forms.TextBox
$t.Multiline = $true
$t.Location = New-Object System.Drawing.Point(10, 10)
$t.Size = New-Object System.Drawing.Size(380, 80)
$b = New-Object System.Windows.Forms.Button
$b.Text = 'click'
$b.Location = New-Object System.Drawing.Point(10, 105)
$b.Size = New-Object System.Drawing.Size(120, 40)
$f.Controls.Add($t); $f.Controls.Add($b)
$script:clicks = 0; $script:holds = @(); $script:down = @{}
$b.Add_Click({ $script:clicks++ })
$f.Add_KeyDown({ param($s, $e)
  if ($e.KeyCode -eq 'A' -and -not $script:down.ContainsKey('A')) { $script:down['A'] = [DateTime]::UtcNow.Ticks } })
$f.Add_KeyUp({ param($s, $e)
  if ($e.KeyCode -eq 'A' -and $script:down.ContainsKey('A')) {
    $d = ([DateTime]::UtcNow.Ticks - $script:down['A']) / 10000
    $script:holds += @{ key = 'A'; durationMs = [int]$d }
    $script:down.Remove('A') } })
$timer = New-Object System.Windows.Forms.Timer; $timer.Interval = 150
$timer.Add_Tick({
  $r = $b.RectangleToScreen($b.ClientRectangle)
  $obj = @{ text = $t.Text; clicks = $script:clicks; holds = $script:holds
    btnX = [int]($r.Left + $r.Width / 2); btnY = [int]($r.Top + $r.Height / 2) }
  [System.IO.File]::WriteAllText($StateFile, ($obj | ConvertTo-Json -Depth 4 -Compress)) })
$life = New-Object System.Windows.Forms.Timer; $life.Interval = 30000
$life.Add_Tick({ $f.Close() })
$f.Add_Shown({
  [System.IO.File]::WriteAllText($HwndFile, [string]$f.Handle.ToInt64())
  [System.IO.File]::WriteAllText($PidFile, [string]$PID)
  $t.Focus() | Out-Null; $timer.Start(); $life.Start() })
[void]$f.ShowDialog()
`;

// Stays alive while the window lives, so the harness-tracked root stays owned.
const LAUNCHER = `
const { spawn } = require('child_process');
const fs = require('fs'); const path = require('path');
const [fixture, hwndFile, stateFile, pidFile, title, left] = process.argv.slice(2);
const ps = path.join(process.env.SystemRoot || 'C:\\\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
const child = spawn(fs.existsSync(ps) ? ps : 'powershell',
  ['-STA','-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',fixture,hwndFile,stateFile,pidFile,title,left],
  { stdio: 'ignore', windowsHide: false });
const t = setTimeout(() => process.exit(0), 40000);
child.on('exit', () => { clearTimeout(t); process.exit(0); });
`;

(async () => {
  if (process.platform !== 'win32') {
    console.log('VERDICT: DEFER (this bounded live test is Windows-only; Linux deferral is UV-47).');
    process.exit(0);
  }
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'prom-ni-live-')));
  const session = 'ni-live-' + Date.now();
  const jobs = [];
  const out = { platform: 'win32', tests: {} };
  const cleanup = async () => {
    try { await api('/native-input/consent', { action: 'revoke', session }); } catch (e) { }
    try { await api('/native-input/kill', { reset: true }); } catch (e) { }
    for (const j of jobs) { try { await api('/run/' + j + '/signal', { signal: 'SIGINT' }); } catch (e) { } }
    await sleep(800);
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
  };
  const watchdog = setTimeout(async () => { console.log('WATCHDOG: 60 s reached.'); await cleanup(); process.exit(1); }, 60000);

  try {
    fs.writeFileSync(path.join(dir, 'fixture.ps1'), TARGET);
    fs.writeFileSync(path.join(dir, 'launch-window.js'), LAUNCHER);
    const targets = [];
    for (const [name, left] of [['A', 60], ['B', 500]]) {
      const hwndFile = path.join(dir, name + '.hwnd'), stateFile = path.join(dir, name + '.json'), pidFile = path.join(dir, name + '.pid');
      const jobId = 'ni-live-' + name + '-' + Date.now();
      jobs.push(jobId);
      // Fire and do not await: the root stays alive (and owned) while we send input.
      api('/run', { command: 'node launch-window.js "' + path.join(dir, 'fixture.ps1') + '" "' + hwndFile + '" "' + stateFile + '" "' + pidFile + '" "Prometheus live ' + name + '" ' + left, cwd: dir, jobId, timeoutMs: 45000 }).catch(() => { });
      const hwnd = await waitForFile(hwndFile, 15000);
      const pid = await waitForFile(pidFile, 5000);
      await waitForFile(stateFile, 5000);
      if (!hwnd || !pid) throw new Error(name + ' window did not start');
      targets.push({ name, hwnd, pid: Number(pid), stateFile });
    }
    const A = targets[0], B = targets[1];
    out.targets = targets.map((t) => ({ name: t.name, pid: t.pid, hwnd: t.hwnd }));
    out.ownedPids = (await api('/native-input/status', undefined, 'GET')).data.ownedPids;
    const bBefore = state(B.stateFile) || {};
    const grant = await api('/native-input/consent', { action: 'grant', session, cwd: dir });
    out.grant = grant;
    const send = (pid, hwnd, action) => api('/native-input/send', { session, cwd: dir, pid, hwnd, action });

    // 1. Key tap lands as text.
    out.tests.tap = { send: await send(A.pid, A.hwnd, { type: 'key', key: 'x' }) };
    await sleep(600);
    out.tests.tap.landed = String((state(A.stateFile) || {}).text || '').includes('x');

    // 2. Key hold >= 500 ms (the exit criterion).
    out.tests.hold = { send: await send(A.pid, A.hwnd, { type: 'key', key: 'a', durationMs: 650 }) };
    await sleep(800);
    const holds = (state(A.stateFile) || {}).holds;
    const long = Array.isArray(holds) ? holds.find((h) => Number(h.durationMs) >= 500) : null;
    out.tests.hold.landed = !!long;
    out.tests.hold.durationMs = long ? long.durationMs : null;

    // 3. Mouse click on the fixture's own reported button coords.
    const aState = state(A.stateFile) || {};
    out.tests.mouse = { send: await send(A.pid, A.hwnd, { type: 'click', x: aState.btnX, y: aState.btnY }) };
    await sleep(600);
    out.tests.mouse.landed = Number((state(A.stateFile) || {}).clicks || 0) >= 1;

    // 4. Wrong PID (B's pid, A's window): both are harness-owned, so the SENDER's
    //    own PID re-check must refuse before any input.
    const aBeforeWrong = state(A.stateFile) || {};
    const wrong = await send(B.pid, A.hwnd, { type: 'key', key: 'x' });
    await sleep(400);
    out.tests.wrongPid = {
      send: wrong,
      refused: wrong.status === 403 && /owned|owner/i.test(wrong.data.error || ''),
      targetUnchanged: JSON.stringify(aBeforeWrong) === JSON.stringify(state(A.stateFile) || {})
    };

    // 5. Kill switch severs real input; reset restores it.
    await api('/native-input/kill', {});
    const killed = await send(A.pid, A.hwnd, { type: 'key', key: 'x' });
    out.tests.kill = { refused: killed.status === 403 && /kill/i.test(killed.data.error || '') };
    await api('/native-input/kill', { reset: true });

    // 6. No cross-window leak.
    const bAfter = state(B.stateFile) || {};
    out.tests.noLeak = {
      ok: String(bAfter.text || '') === String(bBefore.text || '') &&
        Number(bAfter.clicks || 0) === Number(bBefore.clicks || 0) &&
        JSON.stringify(bAfter.holds || []) === JSON.stringify(bBefore.holds || [])
    };
  } catch (e) {
    out.error = e.message;
  } finally {
    clearTimeout(watchdog);
    await cleanup();
  }
  console.log(JSON.stringify(out, null, 2));
  const t = out.tests || {};
  const pass = t.tap && t.tap.landed && t.hold && t.hold.landed && t.mouse && t.mouse.landed &&
    t.wrongPid && t.wrongPid.refused && t.wrongPid.targetUnchanged &&
    t.kill && t.kill.refused && t.noLeak && t.noLeak.ok;
  console.log('\nVERDICT: ' + (pass ? 'PASS' : 'FAIL'));
  process.exit(pass ? 0 : 1);
})();