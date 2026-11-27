'use strict';
// THROWAWAY DIAGNOSTIC v2 (§2F) — no product code changed.
// v1 did not reproduce the lost click and had two flaws: it measured BETWEEN reload and
// scenario (adding delay), and it used a synthetic page instead of the one that failed.
// v2 copies the real scratch app, runs reload+scenario back-to-back, measures afterwards,
// and marks the document before reloading to detect a page that never swapped.
// Run with the app + extension up:  node plugins/web-dev/test/reload-race-probe.js

const fs = require('fs');
const path = require('path');
const os = require('os');

if (typeof fetch !== 'function') { console.error('Needs Node 18+ (global fetch).'); process.exit(1); }
const PORT = process.env.QWEN_BRIDGE_PORT || 4321;
const BASE = 'http://127.0.0.1:' + PORT;
const TOKEN_FILE = path.join(os.homedir(), '.config', 'qwen-cockpit', 'bridge-token');
const SRC = path.join(os.homedir(), 'prometheus-info-test');
let TOKEN = '';
try { TOKEN = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch (e) { }
if (!TOKEN) { console.error('No bridge token. Start the launcher first.'); process.exit(1); }

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function call(name, args) {
  const res = await fetch(BASE + '/api/tools/' + encodeURIComponent(name) + '/execute', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TOKEN },
    body: JSON.stringify(args || {})
  });
  return await res.json();
}
async function ok(name, args) {
  const r = await call(name, args);
  if (!r.success) throw new Error(r.error || JSON.stringify(r.result));
  return r.result;
}

(async () => {
  try { const h = await fetch(BASE + '/health'); if (!h.ok) throw new Error(); }
  catch (e) { console.error('Bridge not reachable at ' + BASE + '. Start the launcher first.'); process.exit(1); }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-reload-race2-'));
  let copied = [];
  try {
    for (const ent of fs.readdirSync(SRC, { withFileTypes: true })) {
      if (!ent.isFile() || ent.name.startsWith('.') || ent.name === 'PROMETHEUS.md') continue;
      fs.copyFileSync(path.join(SRC, ent.name), path.join(dir, ent.name));
      copied.push(ent.name);
    }
  } catch (e) { console.error('Cannot read the scratch project ' + SRC + ': ' + e.message); process.exit(1); }
  if (!copied.includes('index.html')) { console.error('No index.html in ' + SRC); process.exit(1); }
  console.log('copied from ' + SRC + ': ' + copied.join(', ') + '\n');
  for (const n of ['index.html', 'app.js']) {
    if (!copied.includes(n)) continue;
    const t = fs.readFileSync(path.join(dir, n), 'utf8');
    console.log('----- ' + n + ' (' + t.length + ' chars) -----\n' + t.slice(0, 1200) + (t.length > 1200 ? '\n…[cut]' : '') + '\n');
  }

  const s = await ok('web_serve', { dir });
  const o = await ok('web_open', { dir });
  const tabId = o.tabId;
  const has = await ok('web_eval', { tabId, expression: "!!(document.querySelector('#add') && document.querySelector('#count'))" });
  if (has.value !== 'true') {
    console.error('This page has no #add / #count. Paste me the source above and I will adapt the probe.');
    await ok('web_close', { tabId }); await ok('web_serve', { dir, stop: true });
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }
    process.exit(1);
  }
  console.log('reload-race probe v2  tab=' + tabId + '  url=' + s.url + '\n');

  const N = 20;
  let lost = 0, oldDoc = 0;
  for (let i = 1; i <= N; i++) {
    await ok('web_eval', { tabId, expression: "document.getElementById('count').textContent='0'; window.__probeMark=1; 'ok'" });
    await ok('web_reload', { tabId, hard: true });
    const r = await ok('web_scenario', {
      tabId, name: 'race ' + i,
      steps: [
        { action: 'wait', timeoutMs: 500 },
        { action: 'click', selector: '#add' },
        { action: 'click', selector: '#add' },
        { action: 'expect', expression: "document.getElementById('count').textContent === '2'" }
      ]
    });
    const v = await ok('web_eval', { tabId, expression: "JSON.stringify({c:document.getElementById('count').textContent,a:Math.round(performance.now()),m:window.__probeMark===1})" });
    let d = { c: '?', a: 0, m: false };
    try { d = JSON.parse(v.value); } catch (e) { }
    const bad = d.c !== '2';
    if (bad) lost++;
    if (d.m) oldDoc++;
    const step = bad && r.failedAt != null && r.steps[r.failedAt] ? ' step' + r.failedAt + ':' + (r.steps[r.failedAt].error || '') : '';
    console.log('run ' + i + ': clicks=' + d.c + ' ' + (d.m ? '[OLD DOC never swapped]' : '[new doc]') +
      ' age=' + d.a + 'ms ' + (r.passed ? 'pass' : 'FAIL' + step));
    await sleep(300);
  }

  await ok('web_close', { tabId });
  await ok('web_serve', { dir, stop: true });
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { }

  console.log('\n' + lost + ' of ' + N + ' runs lost a click; ' + oldDoc + ' runs never swapped document.');
  console.log(lost === 0
    ? 'NOT REPRODUCED on the real page. Per §2F we record it as unreproducible and change nothing.'
    : 'REPRODUCED. The [OLD DOC] / [new doc] flags now tell us which mechanism to fix.');
  process.exit(0);
})().catch((e) => { console.error('probe failed:', e.message); process.exit(1); });