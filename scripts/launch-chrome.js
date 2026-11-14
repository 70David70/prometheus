// One command: build the extension bundle, start the bridge, then real Chrome
// hardened against background throttling. Ctrl+C stops both.
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');
const root = path.join(__dirname, '..');

// 1. ALWAYS rebuild the content bundle from electron/ai-page/ + providers/.
//    Forgetting this used to leave the extension running stale code, which
//    looks identical to "the fix did not work".
try {
  const { buildExtensionBundle } = require('./build-extension.js');
  const out = buildExtensionBundle();
  console.log('[launch] built ' + path.relative(root, out) + ' (' + fs.statSync(out).size + ' bytes)');
  console.log('[launch] If Chrome is already open: chrome://extensions -> Reload Prometheus.');
} catch (e) {
  console.error('[launch] Could not build the extension bundle:', e.message);
  process.exit(1);
}

// 2. Bridge (Fastify + agent WebSocket hub)
const bridge = spawn(process.execPath, [path.join(root, 'server', 'server.js')], { stdio: 'inherit' });
let shuttingDown = false;
function stop(code) {
  if (shuttingDown) return;
  shuttingDown = true;
  try { bridge.kill(); } catch (e) { }
  process.exit(code);
}
bridge.on('exit', () => stop(0));
process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));

const chromeBin = process.platform === 'linux' ? 'google-chrome-stable'
  : process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
  : 'chrome.exe';

function start() {
  const startedAt = Date.now();
  const ch = spawn(chromeBin, [
    '--user-data-dir=' + path.join(os.homedir(), '.prometheus-chrome'),
    '--disable-renderer-backgrounding',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,TabHoverCards,TabHoverCardImages,ProactiveTabFreezeAndTabDiscard',
    '--disable-background-media-suspend',
    '--silent-debugger-extension-api',
    '--no-first-run', '--no-default-browser-check',
    'http://127.0.0.1:4321/'
  ], { stdio: 'inherit' });
  ch.on('error', (e) => { console.error('[launch] Could not start Chrome:', e.message); stop(1); });
  ch.on('exit', () => {
    if (Date.now() - startedAt < 4000) {
      console.error('');
      console.error('[launch] Chrome exited immediately. It was almost certainly ALREADY running');
      console.error('[launch] with this profile, so it handed off to the existing window and the');
      console.error('[launch] anti-throttle flags were NOT applied.');
      console.error('[launch] Quit Chrome completely (every window), then run this again.');
      console.error('[launch] Check with: pgrep -af prometheus-chrome');
      console.error('');
    }
    stop(0);
  });
}

(async () => {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch('http://127.0.0.1:4321/health'); if (r.ok) return start(); } catch (e) { }
    await new Promise(r => setTimeout(r, 300));
  }
  console.error('[launch] Bridge did not become healthy.');
  stop(1);
})();