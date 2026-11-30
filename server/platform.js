// server/platform.js

'use strict';
// OS detection + helpers in ONE place (Windows port). Pure mechanism, no policy.
const fs = require('fs');
const path = require('path');
const os = require('os');
const { spawn } = require('child_process');

const isWindows = process.platform === 'win32';

function firstExisting(candidates) {
  for (const p of candidates) {
    try { if (p && fs.existsSync(p)) return p; } catch (e) { }
  }
  return null;
}

// Real branded Chrome. On Windows it is NOT in PATH, so check the install dirs.
function findChrome() {
  if (process.platform === 'darwin') return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
  if (!isWindows) return 'google-chrome-stable';
  const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env['LOCALAPPDATA'] || path.join(os.homedir(), 'AppData', 'Local');
  return firstExisting([
    path.join(pf, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(pf86, 'Google', 'Chrome', 'Application', 'chrome.exe'),
    path.join(local, 'Google', 'Chrome', 'Application', 'chrome.exe')
  ]) || 'chrome.exe';
}

// Git Bash = the SAME POSIX commands on Windows as on Linux. Null when absent.
function findBash() {
  if (!isWindows) return null;
  const pf = process.env['ProgramFiles'] || 'C:\\Program Files';
  const pf86 = process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)';
  const local = process.env['LOCALAPPDATA'] || path.join(os.homedir(), 'AppData', 'Local');
  return firstExisting([
    path.join(pf, 'Git', 'bin', 'bash.exe'),
    path.join(pf86, 'Git', 'bin', 'bash.exe'),
    path.join(local, 'Programs', 'Git', 'bin', 'bash.exe')
  ]);
}

// Kill a whole process tree. POSIX: process group. Windows: taskkill /T /F.
function killTree(pid) {
  if (!pid) return;
  if (isWindows) {
    try { spawn('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).unref(); } catch (e) { }
  } else {
    try { process.kill(-pid, 'SIGKILL'); } catch (e) { try { process.kill(pid, 'SIGKILL'); } catch (e2) { } }
  }
}

module.exports = { isWindows, findChrome, findBash, killTree };