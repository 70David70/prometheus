//scripts/build-windows.js
'use strict';
// One command to rebuild the Windows installer.
//   npm run build:windows              -> installer\dist\install.exe
//   npm run build:windows -- --install -> also refresh your existing install
// Requires Inno Setup 6:  winget install JRSoftware.InnoSetup
const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

if (process.platform !== 'win32') {
  console.error('[win] This builds the Windows installer. Run it on Windows.');
  process.exit(1);
}

const ROOT = path.join(__dirname, '..');
const INST = path.join(ROOT, 'installer');
const STAGE = path.join(INST, 'stage');

// Same exclusions the old build.ps1 used (matched by NAME at any depth).
const SKIP_DIRS = new Set(['node_modules', '.git', 'stage', 'dist', '.vscode']);
const SKIP_FILES = new Set(['prometheus.exe', 'token.txt', 'prometheus.log', 'ai-bundle.js', '.prometheus-release.json']);

function run(exe, args) {
  const r = spawnSync(exe, args, { stdio: 'inherit' });
  if (r.error) throw new Error(exe + ': ' + r.error.message);
  if (r.status !== 0) throw new Error(path.basename(exe) + ' failed (exit ' + r.status + ')');
}

function firstExisting(list) {
  for (const p of list) { try { if (p && fs.existsSync(p)) return p; } catch (e) { } }
  return null;
}

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const e of fs.readdirSync(src, { withFileTypes: true })) {
    if (e.isDirectory()) {
      if (SKIP_DIRS.has(e.name)) continue;
      copyTree(path.join(src, e.name), path.join(dest, e.name));
    } else if (e.isFile()) {
      if (SKIP_FILES.has(e.name)) continue;
      fs.copyFileSync(path.join(src, e.name), path.join(dest, e.name));
    }
  }
}

function main() {
  console.log('[win] clean stage');
  fs.rmSync(STAGE, { recursive: true, force: true });
  fs.mkdirSync(STAGE, { recursive: true });

  const csc = path.join(process.env.WINDIR || 'C:\\Windows',
    'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
  if (!fs.existsSync(csc)) throw new Error('csc.exe not found: ' + csc);
  console.log('[win] compile prometheus.exe');
  run(csc, ['/nologo', '/platform:x64', '/target:winexe',
    '/out:' + path.join(STAGE, 'prometheus.exe'),
    '/reference:System.dll', '/reference:System.Windows.Forms.dll',
    path.join(INST, 'launcher.cs')]);

  console.log('[win] stage app files (no node_modules / .git / artifacts)');
  copyTree(ROOT, path.join(STAGE, 'app'));

  const iscc = firstExisting([
    path.join(process.env['ProgramFiles(x86)'] || '', 'Inno Setup 6', 'ISCC.exe'),
    path.join(process.env.ProgramFiles || '', 'Inno Setup 6', 'ISCC.exe'),
    path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Inno Setup 6', 'ISCC.exe')
  ]);
  if (!iscc) throw new Error('Inno Setup 6 not found. Run: winget install JRSoftware.InnoSetup');
  console.log('[win] compile install.exe');
  // Single version source of truth: package.json (updater compares against it).
  const appVer = String(JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version || '0.0.0');
  run(iscc, ['/DAppVer=' + appVer, path.join(INST, 'setup.iss')]);

  const out = path.join(INST, 'dist', 'install.exe');
  if (!fs.existsSync(out)) throw new Error('ISCC finished but the installer is missing: ' + out);
  console.log('[win] built ' + out);

  if (process.argv.slice(2).includes('--install')) {
    // Windows locks a running .exe, so the app must be closed first.
    const t = spawnSync('tasklist', ['/FI', 'IMAGENAME eq prometheus.exe', '/NH'], { encoding: 'utf8' });
    if (/prometheus\.exe/i.test(String(t.stdout || ''))) {
      throw new Error('Prometheus is running. Close the Chrome window it opened, then run this again.');
    }
    console.log('[win] refreshing the existing install (silent)');
    // No /DIR: Inno reuses the folder you chose last time (UsePreviousAppDir).
    run(out, ['/VERYSILENT', '/SUPPRESSMSGBOXES', '/NORESTART']);
    console.log('[win] install updated. Start it with prometheus.exe.');
  } else {
    console.log('[win] tip: add -- --install to also refresh your installed copy.');
  }
}

try { main(); }
catch (e) { console.error('[win] ' + e.message); process.exit(1); }