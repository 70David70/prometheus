// plugins/web-dev/lib/mock.js
'use strict';
// Phase 8: network mocking via the CDP Fetch domain. Policy lives here; the core
// (browser-control.js + background.js) only allows the Fetch methods, flushes
// Fetch.requestPaused immediately, and watchdogs any pause the plugin does not end.
// Per-tab mock registry; Fetch.enable is re-issued with the current patterns on every
// add/remove, and Fetch.disable restores the real network on clear.
const state = require('./state');

const MAX_MOCKS = 10;
const PATTERN_MAX = 500;
const BODY_MAX = 100 * 1024;      // chars; base64 inflates ~4/3 on the wire
const HEADERS_MAX = 20;
const ERROR_REASONS = ['Failed', 'Aborted', 'TimedOut', 'AccessDenied', 'ConnectionClosed',
  'ConnectionReset', 'ConnectionRefused', 'ConnectionAborted', 'ConnectionFailed',
  'NameNotResolved', 'InternetDisconnected', 'AddressUnreachable', 'BlockedByClient', 'BlockedByResponse'];

const registry = new Map();   // tabId -> { mocks: Map(id -> mock), seq, off, fetching }
const cut = (s, n) => { s = String(s == null ? '' : s); return s.length > n ? s.slice(0, n) + '…' : s; };

function entry(tabId) {
  if (!registry.has(tabId)) registry.set(tabId, { mocks: new Map(), seq: 0, off: null, fetching: false });
  return registry.get(tabId);
}

function validatePattern(raw) {
  if (typeof raw !== 'string' || !raw.trim()) {
    throw new Error('Pass urlPattern: a URL glob such as "*/api/cart" (* = any characters, ? = one character).');
  }
  const s = raw.trim();
  if (s.length > PATTERN_MAX) throw new Error('urlPattern is too long (max ' + PATTERN_MAX + ' characters).');
  if (/[()\[\]{}\\^$|+\s]/.test(s)) {
    throw new Error('urlPattern must be a plain URL glob (* and ? wildcards), not a regular expression. Remove ( ) [ ] { } \\ ^ $ | + and spaces.');
  }
  return s;
}

// Mirror CDP Fetch glob semantics: * = any run of chars, ? = exactly one char.
function globToRegExp(pattern) {
  const escaped = pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&');
  return new RegExp('^' + escaped.replace(/\*/g, '.*').replace(/\?/g, '.') + '$');
}

function validateHeaders(raw) {
  if (raw == null) return {};
  if (typeof raw !== 'object' || Array.isArray(raw)) throw new Error('headers must be an object of name -> value pairs.');
  const keys = Object.keys(raw);
  if (keys.length > HEADERS_MAX) throw new Error('Too many headers (max ' + HEADERS_MAX + ').');
  const out = {};
  for (const k of keys) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_|~-]+$/.test(k)) throw new Error('Invalid header name: ' + cut(k, 60));
    if (/^(content-length|transfer-encoding)$/i.test(k)) continue;   // the browser computes these; a wrong value breaks the response
    const v = String(raw[k]);
    if (/[\r\n]/.test(v)) throw new Error('Header value for "' + cut(k, 40) + '" must not contain line breaks.');
    out[k] = v;
  }
  return out;
}

async function syncFetch(svc, tabId, e) {
  const patterns = [...e.mocks.values()].map((m) => ({ urlPattern: m.urlPattern, requestStage: 'Request' }));
  if (!patterns.length) {
    if (e.fetching) { try { await svc.send(tabId, 'Fetch.disable', {}, 5000); } catch (er) { } e.fetching = false; }
    return;
  }
  await svc.send(tabId, 'Fetch.enable', { patterns, handleAuthRequests: false }, 5000);
  e.fetching = true;
}

function ensure(svc, tabId) {
  const e = entry(tabId);
  if (!e.off) {
    e.off = svc.subscribe(tabId, (ev) => {
      if (ev.method === 'Fetch.requestPaused') onPause(svc, tabId, e, ev.params || {});
    });
  }
  return e;
}

function onPause(svc, tabId, e, p) {
  const requestId = p.requestId;
  if (!requestId) return;   // truncated/unknown event: the core watchdog will continue it
  const url = (p.request && p.request.url) || '';
  const mock = [...e.mocks.values()].find((m) => m.re.test(url));
  if (!mock) { svc.send(tabId, 'Fetch.continueRequest', { requestId }, 5000).catch(() => { }); return; }
  mock.hits++;
  // If applying the mock fails, say so and let the real request through (never hang).
  const fallback = (err) => {
    state.note(tabId, 'web_mock: could not apply mock #' + mock.id + ' (' + cut(err && err.message, 140) + '); request passed through');
    svc.send(tabId, 'Fetch.continueRequest', { requestId }, 3000).catch(() => { });
  };
  if (mock.respond === 'fail') {
    svc.send(tabId, 'Fetch.failRequest', { requestId, errorReason: mock.errorReason }, 5000).catch(fallback);
    return;
  }
  const headers = Object.keys(mock.headers).map((name) => ({ name, value: mock.headers[name] }));
  if (mock.body && !headers.some((h) => h.name.toLowerCase() === 'content-type')) {
    headers.push({ name: 'content-type', value: 'text/plain; charset=utf-8' });
  }
  // A fulfilled cross-origin response without CORS headers is rejected by the browser, which would fake a network error.
  if (!headers.some((h) => h.name.toLowerCase() === 'access-control-allow-origin')) headers.push({ name: 'access-control-allow-origin', value: '*' });
  const params = { requestId, responseCode: mock.status, responseHeaders: headers };
  if (mock.body) params.body = Buffer.from(mock.body, 'utf8').toString('base64');
  svc.send(tabId, 'Fetch.fulfillRequest', params, 5000).catch(fallback);
}

async function add(svc, tabId, a) {
  const e = ensure(svc, tabId);
  if (e.mocks.size >= MAX_MOCKS) throw new Error('Maximum of ' + MAX_MOCKS + ' mocks per page reached. Remove one or clear before adding more.');
  const urlPattern = validatePattern(a.urlPattern);
  const respond = a.respond === 'fail' ? 'fail' : 'fulfill';
  let status = 200, body = '', headers = {}, errorReason = 'Failed';
  if (respond === 'fulfill') {
    status = a.status == null ? 200 : Number(a.status);
    if (!Number.isInteger(status) || status < 100 || status > 599) throw new Error('status must be an integer between 100 and 599.');
    body = a.body == null ? '' : String(a.body);
    if (body.length > BODY_MAX) throw new Error('body is too large (max ' + BODY_MAX + ' characters).');
    headers = validateHeaders(a.headers);
  } else {
    errorReason = a.errorReason == null ? 'Failed' : String(a.errorReason);
    if (!ERROR_REASONS.includes(errorReason)) throw new Error('errorReason must be one of: ' + ERROR_REASONS.join(', ') + '.');
  }
  const id = ++e.seq;
  e.mocks.set(id, { id, urlPattern, re: globToRegExp(urlPattern), respond, status, body, headers, errorReason, hits: 0 });
  await syncFetch(svc, tabId, e);
  state.note(tabId, 'web_mock: added #' + id + ' ' + urlPattern + ' -> ' + (respond === 'fail' ? 'fail ' + errorReason : 'fulfill ' + status));
  return { tabId, id, urlPattern, respond, count: e.mocks.size };
}

async function remove(svc, tabId, id) {
  const e = registry.get(Number(tabId));
  const numId = Number(id);
  if (!e || !e.mocks.has(numId)) return { tabId, removed: false, note: 'No mock with id ' + id + ' on this page.' };
  e.mocks.delete(numId);
  await syncFetch(svc, tabId, e);
  return { tabId, removed: true, id: numId, count: e.mocks.size };
}

async function clear(svc, tabId) {
  const e = registry.get(Number(tabId));
  const n = e ? e.mocks.size : 0;
  if (e) { e.mocks.clear(); await syncFetch(svc, tabId, e); }
  if (n) state.note(tabId, 'web_mock: cleared ' + n + ' mock(s); real network restored');
  return { tabId, cleared: n };
}

function list(tabId) {
  const e = registry.get(Number(tabId));
  const mocks = e ? [...e.mocks.values()].map((m) => ({
    id: m.id, urlPattern: m.urlPattern, respond: m.respond,
    status: m.respond === 'fulfill' ? m.status : undefined,
    errorReason: m.respond === 'fail' ? m.errorReason : undefined,
    hits: m.hits
  })) : [];
  return { tabId, count: mocks.length, mocks };
}

function drop(tabId) {
  const e = registry.get(Number(tabId));
  if (!e) return;
  if (e.off) { try { e.off(); } catch (er) { } }
  registry.delete(Number(tabId));
}

module.exports = { add, remove, clear, list, drop };