// forge/js/agent/ws-transport.js
// Forge-side transport for real Chrome. Exactly ONE socket at a time.
import { bridgeSettings } from './bridge.js';

export function initWsTransport() {
  let sock = null;
  let retryTimer = null;

  const post = (p) => window.postMessage(Object.assign({ type: 'TO_COCKPIT' }, p), '*');

  function scheduleRetry() {
    if (retryTimer) return;
    retryTimer = setTimeout(() => { retryTimer = null; connect(); }, 1500);
  }

  function teardown() {
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    const s = sock;
    sock = null;
    if (s) {
      s.onopen = s.onmessage = s.onclose = s.onerror = null;
      try { s.close(); } catch (e) { }
    }
  }

  function connect() {
    if (sock && (sock.readyState === 0 || sock.readyState === 1)) return;
    teardown();
    const token = bridgeSettings.token || '';
    if (!token) { scheduleRetry(); return; }

    const base = String(bridgeSettings.url || 'http://127.0.0.1:4321').replace(/^http/i, 'ws').replace(/\/+$/, '');
    let s;
    try { s = new WebSocket(base + '/agent-ws?token=' + encodeURIComponent(token)); }
    catch (e) { scheduleRetry(); return; }   // a malformed URL in Settings must not end the retry loop
    sock = s;
    let wasOpen = false;
    s.onopen = () => { if (sock === s) { wasOpen = true; post({ action: 'TRANSPORT_READY', version: '2.1-chrome' }); } };
    s.onmessage = (e) => {
      if (sock !== s) return;
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m.action === 'WS_HELLO') return;
      post(m);
    };
    s.onclose = () => {
      if (sock !== s) return;
      sock = null;
      if (wasOpen) post({ action: 'TRANSPORT_DOWN' });
      scheduleRetry();
    };
    s.onerror = () => { };
  }

  window.addEventListener('message', (e) => {
    if (e.source !== window) return;
    const d = e.data;
    if (!d || d.type !== 'FROM_COCKPIT') return;
    if (sock && sock.readyState === 1) { sock.send(JSON.stringify(d)); return; }
    // Never drop a send silently: the UI would wait for a reply that cannot come.
    if (d.action === 'SEND_PROMPT') {
      post({ action: 'SEND_RESULT', ok: false, requestId: d.requestId,
        error: 'Not connected to the bridge. Check the token in Settings → Connection.' });
    }
  });
  window.addEventListener('bridge-authenticated', () => {
    if (!sock || sock.readyState !== 1) { teardown(); connect(); }
  });
  window.addEventListener('pagehide', teardown);
  connect();
}