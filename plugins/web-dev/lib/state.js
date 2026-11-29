//plugins/web-dev/lib/state.js
'use strict';
// Per-page buffers: console and network entries with cursors. Capped, so a noisy page cannot grow memory.
const CON_MAX = 500, NET_MAX = 300;
const states = new Map();
const inflight = new Map();
const attachHooks = [];   // functions (svc, tabId) run once after a page is attached

const cut = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };
function fmtArg(a) {
  if (!a) return '';
  if (a.value !== undefined) return typeof a.value === 'string' ? a.value : JSON.stringify(a.value);
  if (a.unserializableValue) return a.unserializableValue;
  return a.description || a.type || '';
}
const LEVEL = { log: 'log', info: 'info', debug: 'debug', warning: 'warn', error: 'error', assert: 'error', trace: 'debug' };

function create(tabId) {
  return { tabId, conSeq: 0, con: [], conDropped: 0, netSeq: 0, net: [], netById: new Map(), off: null };
}
function pushCon(st, level, text, loc, kind) {
  st.conSeq++;
  st.con.push({ seq: st.conSeq, level, kind: kind || 'console', text: cut(text, 500), loc: cut(loc || '', 120) });
  if (st.con.length > CON_MAX) { st.con.shift(); st.conDropped++; }
}
function pushNet(st, e) {
  e.seq = ++st.netSeq;
  st.net.push(e);
  st.netById.set(e.id, e);
  if (st.net.length > NET_MAX) { const old = st.net.shift(); if (st.netById.get(old.id) === old) st.netById.delete(old.id); }
}

function onEvent(st, ev) {
  const p = ev.params || {};
  switch (ev.method) {
    case 'Runtime.consoleAPICalled': {
      const f = p.stackTrace && p.stackTrace.callFrames && p.stackTrace.callFrames[0];
      pushCon(st, LEVEL[p.type] || 'log', (p.args || []).map(fmtArg).join(' '), f ? (f.url + ':' + (f.lineNumber + 1)) : '');
      break;
    }
    case 'Runtime.exceptionThrown': {
      const d = p.exceptionDetails || {};
      pushCon(st, 'error', (d.exception && d.exception.description) || d.text || 'Uncaught exception',
        d.url ? (d.url + ':' + ((d.lineNumber || 0) + 1)) : '', 'exception');
      break;
    }
    case 'Log.entryAdded': {
      const e = p.entry || {};
      pushCon(st, e.level === 'warning' ? 'warn' : e.level === 'verbose' ? 'debug' : (e.level || 'info'),
        '[' + (e.source || 'log') + '] ' + (e.text || ''), e.url ? (e.url + ':' + ((e.lineNumber || 0) + 1)) : '', 'browser');
      break;
    }
    case 'Page.frameNavigated':
      if (p.frame && !p.frame.parentId) pushCon(st, 'info', 'navigated to ' + p.frame.url, '', 'marker');
      break;
    case 'Prometheus.eventsDropped':
      st.conDropped += p.count || 0;
      pushCon(st, 'warn', (p.count || 0) + ' events were dropped (page too noisy)', '', 'marker');
      break;
    case 'Network.requestWillBeSent': {
      const r = p.request || {};
      pushNet(st, { id: p.requestId, method: r.method || 'GET', url: cut(r.url, 200), type: p.type || '', status: null, failed: false, error: '' });
      break;
    }
    case 'Network.responseReceived': {
      const e = st.netById.get(p.requestId);
      if (e && p.response) { e.status = p.response.status; e.mime = p.response.mimeType || ''; }
      break;
    }
    case 'Network.loadingFailed': {
      const e = st.netById.get(p.requestId);
      if (e) { e.failed = true; e.error = (p.errorText || 'failed') + (p.blockedReason ? ' (' + p.blockedReason + ')' : ''); }
      break;
    }
  }
}

async function ensure(svc, tabId) {
  tabId = Number(tabId);
  if (states.has(tabId)) return states.get(tabId);
  if (inflight.has(tabId)) return inflight.get(tabId);
  const p = (async () => {
    await svc.attach(tabId);
    const st = create(tabId);
    st.off = svc.subscribe(tabId, (ev) => onEvent(st, ev));
    states.set(tabId, st);
    for (const m of ['Runtime.enable', 'Log.enable', 'Network.enable', 'Page.enable']) {
      try { await svc.send(tabId, m, {}); } catch (e) { console.warn('[web-dev] ' + m + ' failed:', e.message); }
    }
    for (const h of attachHooks) { try { await h(svc, tabId); } catch (e) { console.warn('[web-dev] attach hook failed:', e.message); } }
    return st;
  })();
  inflight.set(tabId, p);
  try { return await p; } finally { inflight.delete(tabId); }
}

function clear(st) { st.con = []; st.net = []; st.netById.clear(); st.conDropped = 0; }   // counters keep growing so cursors stay valid
function drop(tabId) {
  const st = states.get(Number(tabId));
  if (st && st.off) { try { st.off(); } catch (e) { } }
  states.delete(Number(tabId));
}

function note(tabId, text) { const st = states.get(Number(tabId)); if (st) pushCon(st, 'info', text, '', 'marker'); }

// Chrome logs "[network] Failed to load resource" as a console error for every failed request; the request is already in
// the network buffer, so counting both reports one problem twice.
const isNetNoise = (e) => e.kind === 'browser' && /^\[network\]/i.test(e.text);

module.exports = { ensure, clear, drop, note, isNetNoise, onAttach: (fn) => attachHooks.push(fn), get: (id) => states.get(Number(id)) };