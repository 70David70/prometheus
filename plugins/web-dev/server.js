//plugins/web-dev/server.js
'use strict';
// Web Dev plugin. Phase 0: one self-test tool that proves the whole chain.
// The fixture is served on its OWN port, never by the bridge, so its origin cannot share
// localStorage (the bridge token) with Forge.
const http = require('http');
const fs = require('fs');
const path = require('path');

const FIXTURE_PORT = Number(process.env.WEBDEV_FIXTURE_PORT) || 4322;
let fixtureServer = null;

function startFixture() {
  const file = path.join(__dirname, 'fixture.html');
  fixtureServer = http.createServer((req, res) => {
    const p = String(req.url || '/').split('?')[0];
    if (p === '/' || p === '/fixture.html' || p === '/fixture.js') {
      const f = p === '/fixture.js' ? path.join(__dirname, 'fixture.js') : file;
      let body;
      try { body = fs.readFileSync(f); } catch (e) { res.writeHead(500); res.end('fixture missing'); return; }
      res.writeHead(200, { 'Content-Type': p === '/fixture.js' ? 'text/javascript; charset=utf-8' : 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(body);
      return;
    }
    res.writeHead(404); res.end('not found');
  });
  fixtureServer.on('error', (e) => console.warn('[web-dev] fixture server could not start on port ' + FIXTURE_PORT + ':', e.message));
  fixtureServer.listen(FIXTURE_PORT, '127.0.0.1');
  fixtureServer.unref();
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    let v = false;
    try { v = await fn(); } catch (e) { }
    if (v) return true;
    await sleep(100);
  }
  return false;
}
async function evalValue(svc, tabId, expression) {
  const r = await svc.send(tabId, 'Runtime.evaluate', { expression, returnByValue: true });
  if (r.exceptionDetails) throw new Error('eval threw: ' + JSON.stringify(r.exceptionDetails).slice(0, 200));
  return r.result ? r.result.value : undefined;
}

async function probe(svc) {
  const url = 'http://127.0.0.1:' + FIXTURE_PORT + '/';
  const out = { attached: false, eval: null, log: false, error: false, replayedLoadLog: false, detached: false };
  let tabId = null, off = null;
  try {
    const t = await svc.open(url);
    tabId = t.tabId;
    await svc.attach(tabId);
    out.attached = true;
    const events = [];
    off = svc.subscribe(tabId, (ev) => { if (events.length < 500) events.push(ev); });
    await svc.send(tabId, 'Runtime.enable', {});
    await svc.send(tabId, 'Log.enable', {});
    const loaded = await waitFor(async () => (await evalValue(svc, tabId, 'document.readyState')) === 'complete', 8000);
    if (!loaded) throw new Error('The fixture page did not finish loading (is port ' + FIXTURE_PORT + ' free?).');
    out.eval = await evalValue(svc, tabId, '1+1');
    await evalValue(svc, tabId,
      "console.log('prometheus-probe-log'); setTimeout(function(){ throw new Error('prometheus-probe-error'); }, 0); 0");
    await waitFor(() => events.some((e) => e.method === 'Runtime.exceptionThrown' && JSON.stringify(e.params).includes('prometheus-probe-error')), 3000);
    out.log = events.some((e) => e.method === 'Runtime.consoleAPICalled' && JSON.stringify(e.params).includes('prometheus-probe-log'));
    out.error = events.some((e) => e.method === 'Runtime.exceptionThrown' && JSON.stringify(e.params).includes('prometheus-probe-error'));
    // Informational, UNVERIFIED assumption: Runtime.enable replays console messages from before attach.
    out.replayedLoadLog = events.some((e) => e.method === 'Runtime.consoleAPICalled' && JSON.stringify(e.params).includes('fixture-loaded'));
    // Phase 3: prove the core pause watchdog. This tab has NO plugin auto-resume on it
    // (the probe uses svc.attach directly, not the web-dev page state), so only the
    // extension backstop can end this pause.
    out.watchdogResumed = false;
    await svc.send(tabId, 'Debugger.enable', {});
    await svc.send(tabId, 'Debugger.setPauseOnExceptions', { state: 'uncaught' });
    const pauseStart = Date.now();
    await evalValue(svc, tabId, "setTimeout(function(){ throw new Error('prometheus-watchdog-pause'); }, 0); 'armed'");
    out.watchdogResumed = await waitFor(() => events.some((e) => e.method === 'Debugger.resumed'), 8000);
    out.watchdogMs = Date.now() - pauseStart;
    await svc.send(tabId, 'Debugger.setPauseOnExceptions', { state: 'none' });
    out.aliveAfterWatchdog = (await evalValue(svc, tabId, '1+1')) === 2;
  } finally {
    if (off) off();
    if (tabId != null) {
      try { out.detached = (await svc.detach(tabId)).detached === true; } catch (e) { }
      try { await svc.close(tabId); } catch (e) { }
    }
  }
  return out;
}

module.exports = {
  init(app, registry) {
    startFixture();
    registry.registerTool('web-dev', {
      name: 'web_cdp_probe',
      description: 'Self-test of the browser control chain: opens the built-in fixture page, runs a few checks, closes it. Takes no arguments.',
      parameters: { type: 'object', properties: {} },
      annotations: { readOnlyHint: false }
    }, async () => {
      const svc = registry.getService('browser-control');
      if (!svc) throw new Error('The browser-control service is not available. Restart the launcher.');
      return await probe(svc);
    });
    require('./lib/tools').register(registry);
    require('./lib/serve').register(registry);
    require('./lib/project-info').register(registry);
    require('./lib/auto-reload').install(app, registry);
    require('./lib/process').register(registry);
    console.log('[web-dev] ready (fixture on 127.0.0.1:' + FIXTURE_PORT + ')');
  }
};