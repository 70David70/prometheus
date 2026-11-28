//server/browser-control.js
'use strict';
// Generic browser control plane. Policy lives in plugins; this file only enforces safety:
// loopback-only allowlist, bridge port blocked, CDP method allowlist, timeouts, cleanup.
// It talks to extension/background.js over the existing /agent-ws hub with CDP_* actions.

const DEFAULT_TIMEOUT_MS = 10000;
const MAX_TIMEOUT_MS = 30000;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const DOMAINS = {
  Runtime: true, Page: true, Log: true, DOM: true, CSS: true,
  Debugger: true, Emulation: true, Accessibility: true,
  Network: ['enable', 'disable', 'getResponseBody', 'setCacheDisabled'],   // no cookie methods
  Input: ['dispatchMouseEvent', 'dispatchKeyEvent', 'insertText'],   // dev-surface interaction (§31 phase 2)
  Fetch: ['enable', 'disable', 'continueRequest', 'fulfillRequest', 'failRequest']   // network mocking (§31 phase 8); no auth/body-read methods
};
const DENY = new Set(['Page.getCookies', 'Page.setDownloadBehavior', 'Page.close', 'Page.crash', 'DOM.setFileInputFiles']);

module.exports = function createBrowserControl({ hasExt, sendToExt, bridgePort }) {
  const blockedPorts = new Set([Number(bridgePort)]);
  const pending = new Map();      // requestId -> { resolve, reject, timer }
  const surfaces = new Map();     // tabId -> { tabId, url, owner, attachedAt, subs:Set }
  const opened = new Set();       // tabs WE opened (only these may be closed)
  const closedListeners = new Set();
  let seq = 0;

  function checkUrl(raw) {
    let u;
    try { u = new URL(String(raw)); } catch (e) { return { ok: false, reason: 'Not a valid URL.' }; }
    if (u.protocol !== 'http:') return { ok: false, reason: 'Only http:// pages on localhost are allowed.' };
    if (!LOOPBACK.has(u.hostname)) return { ok: false, reason: 'Only localhost, 127.0.0.1 and [::1] are allowed.' };
    if (blockedPorts.has(Number(u.port || 80))) return { ok: false, reason: 'That port belongs to Prometheus itself.' };
    return { ok: true };
  }

  function call(msg, timeoutMs) {
    if (typeof hasExt === 'function' && !hasExt()) {
      return Promise.reject(new Error('The Chrome extension is not connected. Reload it in chrome://extensions.'));
    }
    const rid = 'cdp_' + (++seq) + '_' + Date.now();
    const ms = Math.min(Math.max(Number(timeoutMs) || DEFAULT_TIMEOUT_MS, 500), MAX_TIMEOUT_MS);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pending.delete(rid);
        reject(new Error(msg.action + ' timed out after ' + ms + ' ms (is the extension updated and reloaded?)'));
      }, ms);
      pending.set(rid, { resolve, reject, timer });
      sendToExt(Object.assign({}, msg, { requestId: rid }));
    });
  }

  function removeSurface(tabId, reason) {
    const s = surfaces.get(tabId);
    if (!s) return false;
    surfaces.delete(tabId);
    s.subs.clear();
    for (const cb of closedListeners) { try { cb(tabId, reason || 'closed'); } catch (e) { } }
    return true;
  }

  const info = (s) => ({ tabId: s.tabId, url: s.url, owner: s.owner, attachedAt: s.attachedAt });

  async function rawTabs() {
    const r = await call({ action: 'CDP_TABS' });
    return Array.isArray(r) ? r : [];
  }

  // Only tabs that pass the allowlist are ever visible to plugins.
  async function listTabs() {
    return (await rawTabs()).filter((t) => checkUrl(t.url || t.pendingUrl || '').ok);
  }

  async function open(url) {
    const c = checkUrl(url);
    if (!c.ok) throw new Error('Refused: ' + c.reason);
    const r = await call({ action: 'CDP_OPEN', url: String(url) }, 15000);
    if (!r || !Number.isInteger(r.tabId)) throw new Error('The extension did not return a tab id.');
    opened.add(r.tabId);
    return { tabId: r.tabId, url: String(url) };
  }

  async function send(tabId, method, params, timeoutMs) {
    tabId = Number(tabId);
    if (!surfaces.has(tabId)) throw new Error('Tab ' + tabId + ' is not attached.');
    method = String(method || '');
    const dom = method.split('.')[0];
    const rule = DOMAINS[dom];
    if (!rule || DENY.has(method) || (Array.isArray(rule) && !rule.includes(method.slice(dom.length + 1)))) {
      throw new Error('CDP method not allowed: ' + method);
    }
    if (method === 'Page.navigate') {
      const c = checkUrl(params && params.url);
      if (!c.ok) throw new Error('Refused: ' + c.reason);
    }
    return call({ action: 'CDP_SEND', tabId, method, params: params || {} }, timeoutMs);
  }

  async function attach(tabId, opts) {
    tabId = Number(tabId);
    if (!Number.isInteger(tabId)) throw new Error('tabId must be a number.');
    if (surfaces.has(tabId)) return info(surfaces.get(tabId));
    const t = (await rawTabs()).find((x) => x.tabId === tabId);
    if (!t) throw new Error('No such tab: ' + tabId);
    const url = t.url || t.pendingUrl || '';
    const fresh = opened.has(tabId) && (!url || url === 'about:blank');
    if (!fresh) {
      const c = checkUrl(url);
      if (!c.ok) throw new Error('Refused: ' + c.reason);
    }
    await call({ action: 'CDP_ATTACH', tabId });
    const s = { tabId, url, owner: (opts && opts.owner) || 'main', attachedAt: Date.now(), subs: new Set() };
    surfaces.set(tabId, s);
    // Needed for the navigation guard below; best effort.
    try { await send(tabId, 'Page.enable', {}, 5000); } catch (e) { }
    return info(s);
  }

  async function detach(tabId, reason) {
    tabId = Number(tabId);
    if (!surfaces.has(tabId)) return { detached: false };
    try { await call({ action: 'CDP_DETACH', tabId }, 5000); } catch (e) { }
    removeSurface(tabId, reason || 'detached');
    return { detached: true };
  }

  async function close(tabId) {
    tabId = Number(tabId);
    if (!opened.has(tabId)) throw new Error('Only tabs opened by Prometheus can be closed.');
    await detach(tabId, 'closed');
    try { await call({ action: 'CDP_CLOSE', tabId }, 5000); } catch (e) { }
    opened.delete(tabId);
    return { closed: true };
  }

  // cb(event) gets { method, params }. Callbacks run synchronously: plugins must buffer with a cap.
  function subscribe(tabId, cb) {
    const s = surfaces.get(Number(tabId));
    if (!s) throw new Error('Tab ' + tabId + ' is not attached.');
    s.subs.add(cb);
    return () => s.subs.delete(cb);
  }
  function onSurfaceClosed(cb) { closedListeners.add(cb); return () => closedListeners.delete(cb); }
  const listSurfaces = () => [...surfaces.values()].map(info);

  // Messages from the extension (only CDP_* arrive here).
  function handleExt(m) {
    if (!m || typeof m.action !== 'string') return;

    if (m.action === 'CDP_RESULT') {
      const p = pending.get(m.requestId);
      if (!p) return;   // late or unknown: ignored, never turned into anything else
      clearTimeout(p.timer);
      pending.delete(m.requestId);
      if (m.ok) p.resolve(m.result); else p.reject(new Error(m.error || 'CDP command failed'));
      return;
    }

    if (m.action === 'CDP_EVENT') {
      const tabId = Number(m.tabId);
      const s = surfaces.get(tabId);
      if (!s) return;
      for (const ev of (Array.isArray(m.events) ? m.events : [])) {
        if (ev.method === 'Page.frameNavigated' && ev.params && ev.params.frame && !ev.params.frame.parentId) {
          const u = ev.params.frame.url;
          if (u && u !== 'about:blank' && !checkUrl(u).ok) {
            detach(tabId, 'navigated outside the allowlist').catch(() => { });
            return;
          }
          if (u) s.url = u;
        }
        for (const cb of s.subs) { try { cb(ev); } catch (e) { } }
      }
      return;
    }

    if (m.action === 'CDP_SURFACE_CLOSED') {
      const tabId = Number(m.tabId);
      removeSurface(tabId, m.reason || 'closed');
      if (m.reason === 'tab-removed') opened.delete(tabId);
      return;
    }

    if (m.action === 'CDP_HELLO') {   // extension (re)connected: drop surfaces it no longer has
      const live = new Set((m.surfaces || []).map(Number));
      for (const id of [...surfaces.keys()]) if (!live.has(id)) removeSurface(id, 'extension restarted');
      for (const id of live) if (!surfaces.has(id)) call({ action: 'CDP_DETACH', tabId: id }, 5000).catch(() => { });
    }
  }

  // Move a surface into its own browser window (so a person can watch it).
  async function present(tabId, opts) {
    tabId = Number(tabId);
    if (!surfaces.has(tabId)) throw new Error('Tab ' + tabId + ' is not attached.');
    const o = opts || {};
    return call({ action: 'CDP_PRESENT', tabId, width: Number(o.width) || 720, height: Number(o.height) || 900 }, 8000);
  }

  return { checkUrl, listTabs, open, attach, send, detach, close, present, subscribe, onSurfaceClosed, listSurfaces, handleExt };
};