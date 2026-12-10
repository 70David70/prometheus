//plugins/web-dev/lib/auto-reload
'use strict';
// Auto-reload (phase 2.5): when a file write lands under a folder that web_serve is
// serving, reload the surfaces showing that server. Debounced per tab. Only pages on
// our own serve ports are touched — never AI tabs, never tabs the user opened elsewhere.
// Hooks successful POST /write responses from the plugin; no core change.
const fs = require('fs');
const path = require('path');
const state = require('./state');
const serve = require('./serve');
const { reloadAndWait } = require('./page');

const ENABLED = process.env.WEBDEV_AUTORELOAD !== '0';
const DEBOUNCE_MS = 400;
const IGNORE = [/(^|\/)PROMETHEUS\.md$/i];   // harness bookkeeping, never page content
const timers = new Map();   // tabId -> timeout
const reloading = new Set();   // tabs with a reload in flight
let hooked = false;

function inside(parent, child) {
  const rel = path.relative(parent, child);
  return rel !== '..' && !rel.startsWith('..' + path.sep) && !path.isAbsolute(rel);
}

async function reload(svc, tabId, why) {
  reloading.add(tabId);
  try {
    const st = state.get(tabId);
    if (st) state.clear(st);
    try { await svc.send(tabId, 'Debugger.resume', {}, 2000); } catch (e) { }   // never reload a paused tab
    await reloadAndWait(svc, tabId, { ignoreCache: true });   // `reloading` now stays set until the NEW document is complete
    state.note(tabId, 'auto-reloaded after file write: ' + why);
    console.log('[web-dev] auto-reloaded tab ' + tabId + ' after write: ' + why);
  } catch (e) {
    console.warn('[web-dev] auto-reload failed on tab ' + tabId + ':', e.message);
  } finally {
    reloading.delete(tabId);
  }
}

function install(app, registry) {
  if (!ENABLED) { console.log('[web-dev] auto-reload disabled (WEBDEV_AUTORELOAD=0)'); return; }
  app.addHook('onResponse', async (request, reply) => {
    try {
      if (request.method !== 'POST' || request.url.split('?')[0] !== '/write' || reply.statusCode !== 200) return;
      const b = request.body || {};
      if (!b.cwd || !b.path) return;
      if (IGNORE.some((re) => re.test(String(b.path).replace(/\\/g, '/')))) return;
      const svc = registry.getService('browser-control');
      if (!svc) return;
      if (!hooked) {
        hooked = true;
        svc.onSurfaceClosed((id) => { const t = timers.get(Number(id)); if (t) { clearTimeout(t); timers.delete(Number(id)); } });
      }
      const entries = serve.entries();
      if (!entries.length) return;
      let file;
      try { file = fs.realpathSync(path.resolve(String(b.cwd), String(b.path))); } catch (e) { return; }
      for (const s of svc.listSurfaces()) {
        let u; try { u = new URL(s.url); } catch (e) { continue; }
        if (u.hostname !== '127.0.0.1' && u.hostname !== 'localhost') continue;
        const entry = entries.find((en) => String(en.port) === u.port);
        if (!entry || !inside(entry.dir, file)) continue;
        const id = Number(s.tabId);
        const old = timers.get(id);
        if (old) clearTimeout(old);
        timers.set(id, setTimeout(() => { timers.delete(id); reload(svc, id, String(b.path)); }, DEBOUNCE_MS));
      }
    } catch (e) { console.warn('[web-dev] auto-reload hook:', e.message); }
  });
}

// Wait (bounded) until no debounce timer or in-flight reload remains for this tab.
// web_scenario calls this so a patch + scenario batched in one reply cannot race.
async function settle(tabId, ms) {
  tabId = Number(tabId);
  const end = Date.now() + (ms || 8000);
  let waited = false;
  while ((timers.has(tabId) || reloading.has(tabId)) && Date.now() < end) {
    waited = true;
    await new Promise((r) => setTimeout(r, 100));
  }
  return waited;
}

module.exports = { install, settle };