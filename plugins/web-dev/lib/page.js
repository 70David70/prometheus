// plugins/web-dev/lib/page.js
'use strict';
// Small in-page helpers shared by tools.js and auto-reload.js.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function evalValue(svc, tabId, expression) {
  const r = await svc.send(tabId, 'Runtime.evaluate', { expression, returnByValue: true }, 5000);
  if (r.exceptionDetails) {
    const d = r.exceptionDetails;
    throw new Error('eval failed: ' + String((d.exception && d.exception.description) || d.text || '').slice(0, 160));
  }
  return r.result ? r.result.value : undefined;
}

async function waitReady(svc, tabId, ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try { if ((await evalValue(svc, tabId, 'document.readyState')) === 'complete') return true; } catch (e) { }
    await sleep(150);
  }
  return false;
}

// Reload and return true only when the NEW document is complete. The old document is stamped first;
// a reload wipes window globals, so "stamp still present" means "still the old page".
async function reloadAndWait(svc, tabId, opts) {
  const ms = (opts && opts.ms) || 8000;
  const stamp = 'r' + Date.now() + Math.random().toString(36).slice(2, 8);
  let stamped = false;
  try { stamped = (await evalValue(svc, tabId, 'window.__promReload=' + JSON.stringify(stamp) + ';true')) === true; } catch (e) { }
  await svc.send(tabId, 'Page.reload', { ignoreCache: !!(opts && opts.ignoreCache) }, 10000);
  if (!stamped) { await sleep(300); return waitReady(svc, tabId, ms); }   // could not stamp: old behaviour
  const end = Date.now() + ms;
  while (Date.now() < end) {
    try {
      const v = await evalValue(svc, tabId, '(window.__promReload === ' + JSON.stringify(stamp) + ' ? "old" : document.readyState)');
      if (v === 'complete') return true;
    } catch (e) { }
    await sleep(120);
  }
  return false;
}

module.exports = { sleep, evalValue, waitReady, reloadAndWait };