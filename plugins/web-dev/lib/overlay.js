//plugins/web-dev/lib/overlay.js
'use strict';
// Visual layer injected into dev pages: change highlights, an action cursor and a click ripple.
// It only draws on its own fixed, pointer-events:none layer. It never edits the app's elements.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ID = '__prometheus_overlay';
const DEFAULT = { highlight: true, cursor: true };

// Runs INSIDE the page (sent as text): it must not use anything from this file.
function overlayMain(cfg) {
  if (window.top !== window) return 'iframe';
  if (window.__prometheusOverlay) { window.__prometheusOverlay.cfg = cfg; return 'updated'; }
  var ID = '__prometheus_overlay';
  var api = { cfg: cfg };
  var layer = null, cursor = null, mo = null, w = null, hideT = null, timer = null;
  var started = Date.now(), changed = new Set();
  var SKIP = { SCRIPT: 1, STYLE: 1, LINK: 1, META: 1, HEAD: 1, TITLE: 1, NOSCRIPT: 1 };

  function css(el, o) { for (var k in o) el.style.setProperty(k, o[k], 'important'); }
  function getLayer() {
    if (layer && layer.isConnected) return layer;
    var root = document.documentElement;
    if (!root) return null;
    layer = document.createElement('div');
    layer.id = ID;
    layer.setAttribute('aria-hidden', 'true');
    css(layer, { position: 'fixed', left: '0', top: '0', width: '0', height: '0', margin: '0', padding: '0', border: '0', background: 'none', 'pointer-events': 'none', 'z-index': '2147483647' });
    root.appendChild(layer);
    return layer;
  }

  function flash(el) {
    var L = getLayer(); if (!L) return;
    var r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return;
    var b = document.createElement('div');
    css(b, { position: 'fixed', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px', 'box-sizing': 'border-box', 'pointer-events': 'none', outline: '2px solid rgba(63,207,142,.95)', 'outline-offset': '0', 'box-shadow': '0 0 14px rgba(63,207,142,.65)', background: 'rgba(63,207,142,.12)', opacity: '1', transition: 'opacity 700ms ease-out' });
    L.appendChild(b);
    setTimeout(function () { b.style.setProperty('opacity', '0', 'important'); }, 40);
    setTimeout(function () { if (b.parentNode) b.parentNode.removeChild(b); }, 900);
  }

  function getCursor() {
    if (cursor && cursor.isConnected) return cursor;
    var L = getLayer(); if (!L) return null;
    cursor = document.createElement('div');
    css(cursor, { position: 'fixed', left: '0', top: '0', width: '16px', height: '16px', margin: '-8px 0 0 -8px', 'border-radius': '50%', background: 'rgba(107,147,255,.9)', border: '2px solid #fff', 'box-shadow': '0 0 10px rgba(107,147,255,.9)', 'box-sizing': 'border-box', 'pointer-events': 'none', opacity: '0', transform: 'translate(0px,0px)', transition: 'transform 150ms ease-out, opacity 200ms' });
    cursor.__fresh = true;
    L.appendChild(cursor);
    return cursor;
  }
  api.glide = function (x, y) {
    if (!api.cfg.cursor) return false;
    var c = getCursor(); if (!c) return false;
    if (c.__fresh) {   // first use: start a little away so the glide is visible
      c.style.setProperty('transition', 'none', 'important');
      c.style.setProperty('transform', 'translate(' + (x - 80) + 'px,' + (y - 50) + 'px)', 'important');
      void c.offsetWidth;
      c.style.setProperty('transition', 'transform 150ms ease-out, opacity 200ms', 'important');
      c.__fresh = false;
    }
    c.style.setProperty('transform', 'translate(' + x + 'px,' + y + 'px)', 'important');
    c.style.setProperty('opacity', '1', 'important');
    clearTimeout(hideT);
    hideT = setTimeout(function () { c.style.setProperty('opacity', '0', 'important'); }, 2500);
    return true;
  };
  api.ripple = function (x, y) {
    if (!api.cfg.cursor) return false;
    var L = getLayer(); if (!L) return false;
    var d = document.createElement('div');
    css(d, { position: 'fixed', left: x + 'px', top: y + 'px', width: '30px', height: '30px', margin: '-15px 0 0 -15px', 'border-radius': '50%', border: '2px solid rgba(107,147,255,.95)', 'box-sizing': 'border-box', 'pointer-events': 'none', opacity: '1', transform: 'scale(.3)', transition: 'transform 450ms ease-out, opacity 450ms ease-out' });
    L.appendChild(d);
    void d.offsetWidth;
    d.style.setProperty('transform', 'scale(2.2)', 'important');
    d.style.setProperty('opacity', '0', 'important');
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 650);
    return true;
  };
  api.point = function (x, y) {
    if (!api.glide(x, y)) return false;
    setTimeout(function () { api.ripple(x, y); }, 170);
    return true;
  };

  function note(n) {
    var el = n.nodeType === 1 ? n : n.parentElement;
    if (!el || el === layer || (layer && layer.contains(el)) || SKIP[el.tagName]) return;
    if (el.closest && el.closest('head')) return;
    if (n.nodeType === 3 && !String(n.nodeValue || '').trim()) return;
    if (changed.size < 300) changed.add(el);
  }
  function flush() {
    timer = null;
    var arr = [];
    changed.forEach(function (e) { if (e.isConnected) arr.push(e); });
    changed.clear();
    var top = arr.filter(function (e) { return !arr.some(function (o) { return o !== e && o.contains(e); }); });
    top.slice(0, 12).forEach(flash);
  }
  function start() {
    mo = new MutationObserver(function (list) {
      if (!api.cfg.highlight || Date.now() - started < 700) return;
      for (var i = 0; i < list.length; i++) {
        var m = list[i];
        if (layer && layer.contains(m.target) && m.target !== document.documentElement) continue;
        if (m.type === 'characterData') note(m.target);
        else for (var j = 0; j < m.addedNodes.length; j++) { var a = m.addedNodes[j]; if (a.nodeType === 1 || a.nodeType === 3) note(a); }
      }
      if (changed.size && !timer) timer = setTimeout(flush, 250);
    });
    mo.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
  }
  if (document.documentElement) start();
  else { w = new MutationObserver(function () { if (document.documentElement) { w.disconnect(); w = null; start(); } }); w.observe(document, { childList: true }); }

  api.destroy = function () {
    if (mo) mo.disconnect();
    if (w) w.disconnect();
    clearTimeout(timer); clearTimeout(hideT);
    if (layer && layer.parentNode) layer.parentNode.removeChild(layer);
    try { delete window.__prometheusOverlay; } catch (e) { window.__prometheusOverlay = undefined; }
  };
  window.__prometheusOverlay = api;
  return 'installed';
}

const expression = (cfg) => '(' + overlayMain.toString() + ')(' + JSON.stringify(cfg) + ')';

const tabs = new Map();      // tabId -> { cfg, scriptId }
const disabled = new Set();  // tabs where the user/AI turned the overlay off

async function install(svc, tabId, entry) {
  const expr = expression(entry.cfg);
  const r = await svc.send(tabId, 'Page.addScriptToEvaluateOnNewDocument', { source: expr }, 5000);
  entry.scriptId = r && r.identifier;
  await svc.send(tabId, 'Runtime.evaluate', { expression: expr, returnByValue: true }, 5000);
}

async function ensureOn(svc, tabId) {
  tabId = Number(tabId);
  if (disabled.has(tabId)) return null;
  if (tabs.has(tabId)) return tabs.get(tabId);
  const entry = { cfg: Object.assign({}, DEFAULT), scriptId: null };
  tabs.set(tabId, entry);   // set first so two callers cannot install twice
  try { await install(svc, tabId, entry); }
  catch (e) { console.warn('[web-dev] overlay install failed on tab ' + tabId + ':', e.message); }
  return entry;
}

async function remove(svc, tabId) {
  tabId = Number(tabId);
  const entry = tabs.get(tabId);
  tabs.delete(tabId);
  if (!entry) return;
  try { await svc.send(tabId, 'Runtime.evaluate', { expression: 'window.__prometheusOverlay && window.__prometheusOverlay.destroy()', returnByValue: true }, 4000); } catch (e) { }
  if (entry.scriptId) { try { await svc.send(tabId, 'Page.removeScriptToEvaluateOnNewDocument', { identifier: entry.scriptId }, 4000); } catch (e) { } }
}

async function setConfig(svc, tabId, patch) {
  tabId = Number(tabId);
  disabled.delete(tabId);
  const entry = await ensureOn(svc, tabId);
  if (!entry) return null;
  if (typeof patch.highlight === 'boolean') entry.cfg.highlight = patch.highlight;
  if (typeof patch.cursor === 'boolean') entry.cfg.cursor = patch.cursor;
  // Re-register with the new settings so they also apply after the next reload.
  if (entry.scriptId) { try { await svc.send(tabId, 'Page.removeScriptToEvaluateOnNewDocument', { identifier: entry.scriptId }, 4000); } catch (e) { } }
  await install(svc, tabId, entry);
  return entry.cfg;
}

async function turnOff(svc, tabId) { disabled.add(Number(tabId)); await remove(svc, tabId); }
function status(tabId) {
  tabId = Number(tabId);
  return disabled.has(tabId) ? { enabled: false } : (tabs.has(tabId) ? Object.assign({ enabled: true }, tabs.get(tabId).cfg) : { enabled: false, note: 'not attached yet' });
}
function drop(tabId) { tabs.delete(Number(tabId)); disabled.delete(Number(tabId)); }

// Glide the cursor to a viewport point, then ripple (used by web_overlay test and, later, web_act).
async function point(svc, tabId, x, y) {
  const r = await svc.send(tabId, 'Runtime.evaluate', {
    expression: 'window.__prometheusOverlay ? window.__prometheusOverlay.point(' + Number(x) + ',' + Number(y) + ') : false', returnByValue: true
  }, 4000);
  if (r && r.result && r.result.value === true) await sleep(650);   // only wait when something was actually drawn
}

module.exports = { ensureOn, remove, setConfig, turnOff, status, drop, point, ID };