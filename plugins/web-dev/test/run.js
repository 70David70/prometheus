//plugins/web-dev/test/run.js
'use strict';
// Repeatable regression for the web-dev plugin. Run with the app up:
//   node plugins/web-dev/test/run.js
// Needs Node 18+ (global fetch). Reads the bridge token, drives the tools over HTTP,
// and asserts known outcomes against the built-in fixture page.

const fs = require('fs');
const path = require('path');
const os = require('os');

if (typeof fetch !== 'function') { console.error('This test needs Node 18 or newer (global fetch).'); process.exit(1); }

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
  return await res.json();
}
async function ok(name, args) {
  const r = await call(name, args);
  if (!r.success) throw new Error(r.error || JSON.stringify(r.result));
  return r.result;
}
function assert(cond, msg) { if (!cond) throw new Error(msg || 'assertion failed'); }

let pass = 0, fail = 0, tabId = null;
async function test(name, fn) {
  try { await fn(); pass++; console.log('  PASS  ' + name); }
  catch (e) { fail++; console.log('  FAIL  ' + name + ' — ' + e.message); }
}

(async () => {
  try { const h = await fetch(BASE + '/health'); if (!h.ok) throw new Error(); }
  catch (e) { console.error('Bridge not reachable at ' + BASE + '. Start the launcher first.'); process.exit(1); }

  console.log('web-dev regression against ' + BASE + ' (fixture ' + FIX + ')\n');

  await test('web_cdp_probe: chain works', async () => {
    const p = await ok('web_cdp_probe');
    assert(p.attached === true, 'not attached');
    assert(p.eval === 2, 'eval != 2');
    assert(p.log === true && p.error === true, 'log/error not captured');
    assert(p.detached === true, 'not detached');
  });

  await test('web_open: opens the fixture', async () => {
    const o = await ok('web_open', { url: FIX });
    tabId = o.tabId;
    assert(Number.isInteger(tabId), 'no tabId');
    assert(/Fixture/i.test(o.title || ''), 'title: ' + o.title);
    await sleep(400);
  });

  await test('web_console: fixture log + warn', async () => {
    const c = await ok('web_console', { tabId, limit: 200 });
    const t = c.lines.join('\n');
    assert(t.includes('fixture-loaded'), 'missing fixture-loaded');
    assert(t.includes('fixture-warn'), 'missing fixture-warn');
  });

  await test('web_network: the 404 is logged', async () => {
    const n = await ok('web_network', { tabId, only: 'all', limit: 200 });
    assert(n.lines.some((l) => l.includes('404') && l.includes('missing.json')), 'no 404 for missing.json');
  });

  await test('web_layout: #rect is 100x50', async () => {
    const l = await ok('web_layout', { tabId, selector: '#rect' });
    assert(l.outline.includes('100x50'), 'outline: ' + l.outline);
  });

  await test('web_layout: horizontal overflow detected', async () => {
    const b = await ok('web_layout', { tabId, selector: 'body' });
    assert(b.horizontalOverflow === true, 'no overflow flag');
  });

  await test('web_eval: click #boom throws, captured as error', async () => {
    await ok('web_eval', { tabId, expression: "document.getElementById('boom').click(); 'clicked'" });
    await sleep(400);
    const c = await ok('web_console', { tabId, level: 'error', limit: 200 });
    assert(c.lines.join('\n').includes('fixture-click-error'), 'missing fixture-click-error');
  });

  await test('web_eval: runaway script terminated, page survives', async () => {
    const r = await ok('web_eval', { tabId, expression: 'while(true){}', timeoutMs: 1000 });
    assert(r.ok === false, 'runaway should report ok:false');
    await sleep(300);
    const alive = await ok('web_eval', { tabId, expression: '1+1' });
    assert(alive.ok === true && alive.value === '2', 'page not usable: ' + JSON.stringify(alive));
  });

  await test('web_present + web_screenshot: file saved', async () => {
    await ok('web_present', { tabId });
    await sleep(600);
    const s = await ok('web_screenshot', { tabId });
    assert(s.file && fs.existsSync(s.file), 'no screenshot file');
  });

  await test('web_overlay: test points the cursor', async () => {
    await ok('web_overlay', { tabId, action: 'on' });
    const ov = await ok('web_overlay', { tabId, action: 'test', selector: '#boom' });
    assert(ov.pointedAt, 'no pointedAt');
  });

  await test('web_act: real click on #boom throws', async () => {
    const c0 = await ok('web_console', { tabId, limit: 200 });
    const since = c0.next;
    await ok('web_act', { tabId, action: 'click', selector: '#boom' });
    await sleep(500);
    const c1 = await ok('web_console', { tabId, level: 'error', since, limit: 200 });
    assert(c1.lines.join('\n').includes('fixture-click-error'), 'no new click error');
  });

  await test('web_act: type into #fld', async () => {
    await ok('web_act', { tabId, action: 'type', selector: '#fld', text: 'hello', clear: true });
    await sleep(200);
    const v = await ok('web_eval', { tabId, expression: "document.getElementById('fld').value" });
    assert(v.ok === true && v.value === 'hello', 'field value: ' + JSON.stringify(v));
  });

  await test('web_act: press Tab moves focus', async () => {
    await ok('web_act', { tabId, action: 'click', selector: '#fld' });
    await ok('web_act', { tabId, action: 'press', key: 'Tab' });
    await sleep(150);
    const v = await ok('web_eval', { tabId, expression: 'document.activeElement && document.activeElement.id' });
    assert(v.ok === true && v.value !== 'fld', 'focus did not move: ' + v.value);
  });

  await test('web_act: scroll moves the page', async () => {
    await ok('web_act', { tabId, action: 'scroll', dx: 300, dy: 0 });
    await sleep(200);
    const v = await ok('web_eval', { tabId, expression: 'window.scrollX' });
    assert(v.ok === true && Number(v.value) > 0, 'scrollX: ' + v.value);
  });

  await test('web_wait_for: selector appears', async () => {
    const r = await ok('web_wait_for', { tabId, selector: '#rect', timeoutMs: 3000 });
    assert(r.satisfied === true, 'not satisfied');
  });

  await test('web_wait_for: times out cleanly', async () => {
    const r = await ok('web_wait_for', { tabId, selector: '#does-not-exist', timeoutMs: 1000 });
    assert(r.satisfied === false && r.timedOut === true, 'should time out');
  });

  await test('web_viewport: emulates mobile width', async () => {
    await ok('web_viewport', { tabId, width: 390, height: 844, mobile: true });
    let w = 0;
    for (let i = 0; i < 20; i++) {
      const v = await ok('web_eval', { tabId, expression: 'document.documentElement.clientWidth' });
      w = Number(v.value);
      if (w === 390) break;
      await sleep(100);
    }
    const l = await ok('web_layout', { tabId, selector: 'body' });
    assert(l.layout && l.layout.w === 390, 'layout.w: ' + (l.layout && l.layout.w) + ' (polled ' + w + ')');
    await ok('web_viewport', { tabId, reset: true });
  });

  await test('web_overlay: off leaves no residue', async () => {
    await ok('web_overlay', { tabId, action: 'off' });
    const r = await ok('web_eval', { tabId, expression: "JSON.stringify({layer:!!document.getElementById('__prometheus_overlay'),api:!!window.__prometheusOverlay})" });
    assert(r.value === '{"layer":false,"api":false}', 'residue: ' + r.value);
  });

  await test('web_close: closes the page we opened', async () => {
    const c = await ok('web_close', { tabId });
    assert(c.closed === true, 'not closed');
    tabId = null;
  });

  await test('allowlist: bridge port refused', async () => {
    const r = await call('web_open', { url: BASE + '/' });
    assert(r.success === false, 'bridge port was allowed');
  });

  await test('allowlist: https refused', async () => {
    const r = await call('web_open', { url: 'https://example.com/' });
    assert(r.success === false, 'https was allowed');
  });

  if (tabId != null) { try { await call('web_close', { tabId }); } catch (e) { } }

  console.log('\n' + pass + ' passed, ' + fail + ' failed.');
  process.exit(fail ? 1 : 0);
})();