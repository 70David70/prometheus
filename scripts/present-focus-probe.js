//scripts/present-focus-probe.js

'use strict';
// One-off diagnostic for phase 2.5 step 4 (auto-present).
// Question: when web_present moves a page into its own window, does the keyboard
// stay with Forge? You type in Forge while the window opens; you report what happened.
// Run with the app up:  node scripts/present-focus-probe.js
// Bounded: hard 60 s exit, no unbounded loops. Safe to delete after the check.

const fs = require('fs');
const path = require('path');
const os = require('os');

const PORT = process.env.QWEN_BRIDGE_PORT || 4321;
const BASE = 'http://127.0.0.1:' + PORT;
const FIX = 'http://127.0.0.1:' + (process.env.WEBDEV_FIXTURE_PORT || 4322) + '/';
const TOKEN_FILE = path.join(os.homedir(), '.config', 'qwen-cockpit', 'bridge-token');

let TOKEN = '';
try { TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch (e) { }
if (!TOKEN) { console.error('No bridge token at ' + TOKEN_FILE + '. Start the launcher first.'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(name, args) {
  const res = await fetch(BASE + '/api/tools/' + encodeURIComponent(name) + '/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TOKEN },
    body: JSON.stringify(args || {})
  });
  return res.json();
}
async function ok(name, args) {
  const r = await call(name, args);
  if (!r.success) throw new Error(name + ' failed: ' + (r.error || JSON.stringify(r.result)));
  return r.result;
}

(async () => {
  const guard = setTimeout(() => { console.error('\nProbe timed out after 60 s — exiting.'); process.exit(1); }, 60000);
  let tabId = null;
  try {
    try { const h = await fetch(BASE + '/health'); if (!h.ok) throw new Error(); }
    catch (e) { console.error('Bridge not reachable at ' + BASE + '. Start the launcher first.'); process.exit(1); }

    const o = await ok('web_open', { url: FIX });
    tabId = o.tabId;
    console.log('\nFixture page opened (tab ' + tabId + ').');
    console.log('----------------------------------------------------------');
    console.log('NOW: click the Forge message box and keep typing letters.');
    console.log('(Any letters, do NOT press Enter — you can delete them after.)');
    console.log('In 8 seconds the page moves into its own window.');
    console.log('Keep typing through it. Watch where your letters land.');
    console.log('----------------------------------------------------------');
    for (let i = 8; i > 0; i--) { console.log('  ' + i + '...'); await sleep(1000); }

    const p = await ok('web_present', { tabId });
    console.log('\n>>> WINDOW CREATED (id ' + (p && p.windowId) + ') — keep typing for 3 more seconds <<<');
    await sleep(3000);

    console.log('\nDone. Please answer these three questions:');
    console.log(' 1) Did your letters keep appearing in the Forge box the whole time?');
    console.log(' 2) Did the new window appear ON TOP of Forge, or behind / beside it?');
    console.log('    (If you could not see it at all, check the taskbar and say so.)');
    console.log(" 3) Did Forge's title bar stay highlighted (active) the whole time?");
    console.log('\nClosing the fixture window in 5 seconds...');
    await sleep(5000);
  } catch (e) {
    console.error('Probe failed: ' + e.message);
  } finally {
    if (tabId != null) { try { await call('web_close', { tabId }); console.log('Fixture tab closed.'); } catch (e) { } }
    clearTimeout(guard);
  }
  process.exit(0);
})();