// One command: bridge + real Chrome, hardened against background throttling.
const { spawn } = require('child_process');
const path = require('path'); const os = require('os');
const root = path.join(__dirname, '..');
const bridge = spawn(process.execPath, [path.join(root, 'bridge-server', 'bridge.js')], { stdio: 'inherit' });
bridge.on('exit', () => process.exit(0));
const chromeBin = process.platform === 'linux' ? 'google-chrome-stable'
  : process.platform === 'darwin' ? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' : 'chrome.exe';
function start() {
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
  ch.on('exit', () => { bridge.kill(); process.exit(0); });
}
(async () => {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch('http://127.0.0.1:4321/health'); if (r.ok) return start(); } catch (e) { }
    await new Promise(r => setTimeout(r, 300));
  }
  console.error('Bridge did not become healthy.'); process.exit(1);
})();