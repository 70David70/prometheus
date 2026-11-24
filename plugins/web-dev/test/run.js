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

  await test('pause watchdog: a paused dev tab is auto-resumed (phase 3 core)', async () => {
    const p = await ok('web_cdp_probe');
    assert(p.watchdogResumed === true, 'watchdog did not resume the pause');
    assert(p.aliveAfterWatchdog === true, 'page not usable after watchdog resume');
    assert(p.watchdogMs >= 4000 && p.watchdogMs <= 8000, 'watchdog timing: ' + p.watchdogMs);
  });

  await test('web_open: opens the fixture', async () => {
    const o = await ok('web_open', { url: FIX });
    tabId = o.tabId;
    assert(Number.isInteger(tabId), 'no tabId');
    assert(/Fixture/i.test(o.title || ''), 'title: ' + o.title);
    await sleep(400);
  });

  await test('web_open: snapshot pushed in the result', async () => {
    const o = await ok('web_open', { url: FIX });
    assert(o.snapshot && o.snapshot.nodes > 5, 'no snapshot: ' + JSON.stringify(o.snapshot));
    assert(o.snapshot.textChars > 0, 'textChars: ' + (o.snapshot && o.snapshot.textChars));
    assert(o.snapshot.horizontalOverflow === true, 'overflow not in snapshot');
    assert(!o.warning, 'unexpected empty-page warning');
    assert(typeof o.consoleErrors === 'number' && typeof o.failedRequests === 'number', 'no console/network digest');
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

  await test('web_act: expect + post-action digest in one call', async () => {
    const t = await ok('web_act', { tabId, action: 'type', selector: '#fld', text: 'hi', clear: true, expect: "document.getElementById('fld').value === 'hi'" });
    assert(t.expect && t.expect.passed === true, 'expect did not pass: ' + JSON.stringify(t.expect));
    assert(t.after && typeof t.after.consoleErrors === 'number', 'no after digest');
    const c = await ok('web_act', { tabId, action: 'click', selector: '#boom', expect: '1 === 2' });
    assert(c.expect && c.expect.passed === false, 'false expect should fail');
    assert(c.after.consoleErrors >= 1, 'click error not in digest: ' + JSON.stringify(c.after));
    assert(c.after.errorLines.join('\n').includes('fixture-click-error'), 'error line missing');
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

  await test('web_viewport: layout snapshot returned directly', async () => {
    const v = await ok('web_viewport', { tabId, width: 390, height: 844, mobile: true });
    assert(v.snapshot && v.snapshot.layout && v.snapshot.layout.w === 390, 'snapshot layout: ' + JSON.stringify(v.snapshot && v.snapshot.layout));
    assert(typeof v.snapshot.horizontalOverflow === 'boolean', 'no overflow in snapshot');
    const r = await ok('web_viewport', { tabId, reset: true });
    assert(r.reset === true && r.snapshot && r.snapshot.layout, 'no reset snapshot');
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

  // ---- web_serve (phase 2.5 step 2) ----
  const http = require('http');
  const serveDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-serve-'));
  fs.writeFileSync(path.join(serveDir, 'index.html'),
    '<!doctype html><title>Served App</title><h1>hello-serve</h1><p>This page is served by the web-dev plugin static server.</p>');
  fs.writeFileSync(path.join(serveDir, '.secret'), 'nope');
  let serveUrl = '';
  function rawGet(base, rawPath) {
    return new Promise((resolve, reject) => {
      const u = new URL(base);
      const req = http.request({ host: u.hostname, port: u.port, path: rawPath, method: 'GET' }, (res) => {
        let body = ''; res.on('data', (d) => { body += d; }); res.on('end', () => resolve({ status: res.statusCode, body }));
      });
      req.on('error', reject); req.end();
    });
  }

  await test('web_serve: serves the folder; dotfiles and traversal refused', async () => {
    const s = await ok('web_serve', { dir: serveDir });
    serveUrl = s.url;
    assert(s.indexHtml === true, 'indexHtml flag missing');
    const page = await fetch(serveUrl);
    assert(page.status === 200 && (await page.text()).includes('hello-serve'), 'index not served');
    const dot = await fetch(serveUrl + '.secret');
    assert(dot.status === 403, 'dotfile status: ' + dot.status);
    const trav = await rawGet(serveUrl, '/%2e%2e/%2e%2e/etc/passwd');
    assert(trav.status === 403, 'traversal status: ' + trav.status);
  });

  await test('web_serve: reuse is idempotent; bridge port refused', async () => {
    const s1 = await ok('web_serve', { dir: serveDir });
    assert(s1.reused === true && s1.url === serveUrl, 'not reused: ' + JSON.stringify(s1));
    const bad = await call('web_serve', { dir: serveDir, port: Number(PORT) });
    assert(bad.success === false, 'bridge port was allowed');
  });

  await test('web_serve + web_open: served page opens with a snapshot', async () => {
    const o = await ok('web_open', { url: serveUrl });
    assert(/Served App/i.test(o.title || ''), 'title: ' + o.title);
    assert(o.snapshot && o.snapshot.textChars > 20, 'no snapshot: ' + JSON.stringify(o.snapshot));
    assert(!o.warning, 'unexpected empty-page warning');
    await ok('web_close', { tabId: o.tabId });
  });

  await test('web_serve: stop shuts the server down', async () => {
    const s = await ok('web_serve', { dir: serveDir, stop: true });
    assert(s.stopped === true, 'not stopped');
    let refused = false;
    try { await fetch(serveUrl); } catch (e) { refused = true; }
    assert(refused, 'server still answering after stop');
    try { fs.rmSync(serveDir, { recursive: true, force: true }); } catch (e) { }
  });

  // ---- auto-reload (phase 2.5 step 3) ----
  async function bridgeWrite(cwd, rel, content) {
    const res = await fetch(BASE + '/write', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Bridge-Token': TOKEN },
      body: JSON.stringify({ cwd, path: rel, content })
    });
    const j = await res.json();
    if (!res.ok || !j.ok) throw new Error('bridge write failed: ' + JSON.stringify(j));
    return j;
  }
  const reloadRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-reload-'));
  const reloadDir = path.join(reloadRoot, 'app');
  fs.mkdirSync(reloadDir);
  const pageHtml = (v) => '<!doctype html><title>Reload App</title><h1>' + v + '</h1>' +
    '<script>localStorage.setItem("loads", String(Number(localStorage.getItem("loads") || "0") + 1));</script>';
  fs.writeFileSync(path.join(reloadDir, 'index.html'), pageHtml('version-one'));
  let reloadTab = null;
  async function loads() {
    const v = await ok('web_eval', { tabId: reloadTab, expression: "localStorage.getItem('loads')" });
    return v.ok === true ? Number(v.value) : -1;
  }
  async function bodyHas(text) {
    const v = await ok('web_eval', { tabId: reloadTab, expression: 'document.body.innerText.includes(' + JSON.stringify(text) + ')' });
    return v.ok === true && v.value === 'true';
  }

  await test('auto-reload: write under the served folder reloads the page', async () => {
    const s = await ok('web_serve', { dir: reloadDir });
    const o = await ok('web_open', { url: s.url });
    reloadTab = o.tabId;
    await ok('web_eval', { tabId: reloadTab, expression: "localStorage.setItem('loads','0')" });
    await bridgeWrite(reloadDir, 'index.html', pageHtml('version-two'));
    let seen = false;
    for (let i = 0; i < 30 && !seen; i++) { await sleep(200); seen = await bodyHas('version-two'); }
    assert(seen, 'page did not auto-reload to version-two');
    assert((await loads()) === 1, 'load count: ' + (await loads()));
    const c = await ok('web_console', { tabId: reloadTab, limit: 200 });
    assert(c.lines.join('\n').includes('auto-reloaded after file write'), 'no auto-reload marker');
  });

  await test('auto-reload: batched writes debounce to one reload', async () => {
    await ok('web_eval', { tabId: reloadTab, expression: "localStorage.setItem('loads','0')" });
    await bridgeWrite(reloadDir, 'index.html', pageHtml('version-three-a'));
    await sleep(60);
    await bridgeWrite(reloadDir, 'index.html', pageHtml('version-three-b'));
    let seen = false;
    for (let i = 0; i < 30 && !seen; i++) { await sleep(200); seen = await bodyHas('version-three-b'); }
    assert(seen, 'page did not reach version-three-b');
    await sleep(600);   // a second, non-debounced reload would have landed by now
    assert((await loads()) === 1, 'debounce failed, loads: ' + (await loads()));
  });

  await test('auto-reload: write outside the served folder does nothing', async () => {
    await ok('web_eval', { tabId: reloadTab, expression: "localStorage.setItem('loads','0')" });
    await bridgeWrite(reloadRoot, 'notes.txt', 'outside the served app folder');
    await sleep(900);
    assert((await loads()) === 0, 'unexpected reload, loads: ' + (await loads()));
    await ok('web_close', { tabId: reloadTab });
    await ok('web_serve', { dir: reloadDir, stop: true });
    try { fs.rmSync(reloadRoot, { recursive: true, force: true }); } catch (e) { }
  });

  // ---- auto-present (phase 2.5 step 4) ----
  const presentDir = fs.mkdtempSync(path.join(os.tmpdir(), 'prom-present-'));
  fs.writeFileSync(path.join(presentDir, 'index.html'),
    '<!doctype html><title>Present App</title><h1>hello-present</h1><p>auto-present test page.</p>');

  await test('auto-present: presented once, no window churn on re-open', async () => {
    const s = await ok('web_serve', { dir: presentDir });
    const o = await ok('web_open', { url: s.url });
    assert(o.presented === true, 'not presented: ' + (o.presentError || 'no flag'));
    assert(Number.isInteger(o.windowId), 'no windowId: ' + o.windowId);
    assert(o.snapshot && o.snapshot.textChars > 0, 'snapshot missing after present');
    const o2 = await ok('web_open', { url: s.url });
    assert(o2.presented === true && o2.windowId === o.windowId, 'window churn: ' + o2.windowId + ' != ' + o.windowId);
    await ok('web_close', { tabId: o.tabId });
    await ok('web_serve', { dir: presentDir, stop: true });
    try { fs.rmSync(presentDir, { recursive: true, force: true }); } catch (e) { }
  });

  // ---- phase 3: debugger (auto-trap, crime-scene reports, breakpoints) ----
  let dbgTab = null;
  const fixtureJs = fs.readFileSync(path.join(__dirname, '..', 'fixture.js'), 'utf8').split('\n');
  const bpLine = fixtureJs.findIndex((l) => l.includes('BREAKPOINT-TARGET')) + 1;

  await test('web_debug: auto-trap armed on open; status in one call', async () => {
    const o = await ok('web_open', { url: FIX });
    dbgTab = o.tabId;
    const s = await ok('web_debug', { tabId: dbgTab, action: 'status' });
    assert(s.trap === 'uncaught', 'trap: ' + s.trap);
    assert(s.enabled === true, 'debug not enabled');
  });

  await test('auto-trap: click error report rides along in web_act (zero debug calls)', async () => {
    const r = await ok('web_act', { tabId: dbgTab, action: 'click', selector: '#boom' });
    const reps = r.after && r.after.debugReports;
    assert(reps && reps.length >= 1, 'no debug report in web_act.after');
    const rep = reps[0];
    assert(rep.exception && rep.exception.includes('fixture-click-error'), 'exception: ' + rep.exception);
    assert(rep.frames && rep.frames.length >= 1 && rep.frames[0].line > 0, 'no frames');
    assert(rep.snapshot && typeof rep.snapshot.nodes === 'number', 'no post-resume snapshot');
  });

  await test('crime scene: local variables and source context captured', async () => {
    const r = await ok('web_act', { tabId: dbgTab, action: 'click', selector: '#calc' });
    const reps = (r.after && r.after.debugReports) || [];
    const rep = reps.find((x) => x.exception && x.exception.includes('fixture-calc-error'));
    assert(rep, 'no calc report: ' + JSON.stringify(reps.map((x) => x.exception)));
    const vars = rep.locals && rep.locals[0] && rep.locals[0].vars;
    assert(vars && String(vars.total) === '15', 'locals: ' + JSON.stringify(rep.locals));
    assert(rep.frames[0].source && rep.frames[0].source.join('\n').includes('fixture-calc-error'), 'source context: ' + JSON.stringify(rep.frames[0].source));
  });

  await test('crime scene: block-scoped let/const captured (for-of item)', async () => {
    const r = await ok('web_act', { tabId: dbgTab, action: 'click', selector: '#block' });
    const reps = (r.after && r.after.debugReports) || [];
    const rep = reps.find((x) => x.exception && x.exception.includes('fixture-block-error'));
    assert(rep, 'no block report: ' + JSON.stringify(reps.map((x) => x.exception)));
    const vars = rep.locals && rep.locals[0] && rep.locals[0].vars;
    assert(vars && String(vars.doubled) === '14', 'block locals: ' + JSON.stringify(rep.locals));
    assert(vars && vars.row !== undefined, 'row (for-of const) not captured: ' + JSON.stringify(vars));
  });

  await test('web_debug: breakpoint arm + hit + clear', async () => {
    assert(bpLine > 0, 'BREAKPOINT-TARGET marker not found in fixture.js');
    const arm = await ok('web_debug', { tabId: dbgTab, action: 'breakpoint', url: FIX + 'fixture.js', line: bpLine });
    assert(arm.armed && arm.armed.length === 1 && arm.armed[0].id, 'not armed: ' + JSON.stringify(arm));
    assert(arm.breakpoints.length === 1, 'status not in arm result');
    const r = await ok('web_act', { tabId: dbgTab, action: 'click', selector: '#calc' });
    const reps = (r.after && r.after.debugReports) || [];
    const hit = reps.find((x) => x.hitBreakpoints && x.hitBreakpoints.length);
    assert(hit, 'no breakpoint-hit report: ' + JSON.stringify(reps.map((x) => x.reason)));
    const cleared = await ok('web_debug', { tabId: dbgTab, action: 'clear' });
    assert(cleared.removed >= 1 && cleared.breakpoints.length === 0, 'not cleared');
    assert(cleared.trap === 'none', 'clear should disarm the trap too');
    await ok('web_debug', { tabId: dbgTab, action: 'trap', state: 'uncaught' });
  });

  await test('web_debug_wait: clean timeout when quiet, report for a delayed throw', async () => {
    const t = await ok('web_debug_wait', { tabId: dbgTab, timeoutMs: 1000 });
    assert(t.timedOut === true && t.reports.length === 0, 'should time out quietly');
    await ok('web_eval', { tabId: dbgTab, expression: "setTimeout(function(){ throw new Error('fixture-delayed-error'); }, 300); 'scheduled'" });
    const w = await ok('web_debug_wait', { tabId: dbgTab, timeoutMs: 6000 });
    assert(w.reports && w.reports.some((r) => r.exception && r.exception.includes('fixture-delayed-error')), 'no delayed report');
  });

  await test('trap survives a reload', async () => {
    await ok('web_reload', { tabId: dbgTab });
    const r = await ok('web_act', { tabId: dbgTab, action: 'click', selector: '#boom' });
    const reps = (r.after && r.after.debugReports) || [];
    assert(reps.some((x) => x.exception && x.exception.includes('fixture-click-error')), 'trap did not survive reload');
  });

  await test('flood guard: a throw-loop trips the guard; re-arm restores', async () => {
    await ok('web_act', { tabId: dbgTab, action: 'click', selector: '#loop' });
    await sleep(1500);
    const s = await ok('web_debug', { tabId: dbgTab, action: 'status' });
    assert(s.tripped, 'flood guard did not trip');
    const re = await ok('web_debug', { tabId: dbgTab, action: 'trap', state: 'uncaught' });
    assert(!re.tripped && re.trap === 'uncaught', 're-arm failed');
    await ok('web_close', { tabId: dbgTab });
    dbgTab = null;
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
  if (dbgTab != null) { try { await call('web_close', { tabId: dbgTab }); } catch (e) { } }

  console.log('\n' + pass + ' passed, ' + fail + ' failed.');
  process.exit(fail ? 1 : 0);
})();