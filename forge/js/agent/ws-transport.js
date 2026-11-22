// forge/js/agent/ws-transport.js
// Forge-side transport for real Chrome. Exactly ONE socket at a time.
import { bridgeSettings } from './bridge.js';

export function initWsTransport() {
  if (/Electron/.test(navigator.userAgent)) return;

  let sock = null;
  let retryTimer = null;
  let wired = false;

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

    const s = new WebSocket('ws://127.0.0.1:4321/agent-ws?token=' + encodeURIComponent(token));
    sock = s;
    s.onopen = () => { if (sock === s) post({ action: 'TRANSPORT_READY', version: '2.1-chrome' }); };
    s.onmessage = (e) => {
      if (sock !== s) return;
      let m; try { m = JSON.parse(e.data); } catch (err) { return; }
      if (m.action === 'WS_HELLO') return;
      post(m);
    };
    s.onclose = () => { if (sock !== s) return; sock = null; scheduleRetry(); };
    s.onerror = () => { };
  }

  if (!wired) {
    wired = true;
    window.addEventListener('message', (e) => {
      if (e.source !== window) return;
      const d = e.data;
      if (!d || d.type !== 'FROM_COCKPIT') return;
      if (sock && sock.readyState === 1) sock.send(JSON.stringify(d));
    });
    window.addEventListener('bridge-authenticated', () => {
  // Only reconnect if we don't already have a live socket
  if (!sock || sock.readyState !== 1) { teardown(); connect(); }
});
    window.addEventListener('pagehide', teardown);
  }
  connect();
}