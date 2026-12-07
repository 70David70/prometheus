// scripts/ws-probe.js
// End-to-end probe of the WebSocket chain with no Forge UI involved:
//   token auth -> /agent-ws -> chrome-driver -> extension -> AI page -> capture -> back.
// Run with the app up:  node scripts/ws-probe.js  [providerId]   (default: qwen)
// IMPORTANT: the reply is broadcast to EVERY Forge socket. Close the Forge tab
// first, or the probe's reply lands in your chat (and may drive the loop).
const path = require('path');
const fs = require('fs');
const os = require('os');
const WebSocket = require(path.join(__dirname, '..', 'server', 'node_modules', 'ws'));

const PORT = process.env.QWEN_BRIDGE_PORT || 4321;
const TOKEN_FILE = path.join(os.homedir(), '.config', 'qwen-cockpit', 'bridge-token');
const BUDGET_MS = 120000;
// Qwen is the verified provider on this driver. DeepSeek is UNVERIFIED and has
// had accounts suspended, so it is never the default: pass its id to opt in.
const wantProvider = String(process.argv[2] || 'qwen').trim();

let token = '';
try { token = fs.readFileSync(TOKEN_FILE, 'utf8').trim(); } catch (e) { }
if (!token) { console.error('[probe] No bridge token at ' + TOKEN_FILE + '. Start the launcher first.'); process.exit(1); }

const prompt = [
  'Reply with exactly this shape and nothing else:',
  'SUMMARY: ws driver probe ok',
  'MACHINE BLOCK:',
  '```json',
  '{"status":"READY","next_action":"ws driver probe"}',
  '```',
  'Do not run anything.'
].join('\n');

const ws = new WebSocket('ws://127.0.0.1:' + PORT + '/agent-ws?token=' + encodeURIComponent(token));
const requestId = 'wsprobe_' + Date.now();
let selected = null, sent = false, connecting = false, done = false;

const send = (o) => ws.send(JSON.stringify(o));
let guard = null;
function finish(code, msg) {
  if (done) return;
  done = true;
  if (guard) clearTimeout(guard);
  console.log('[probe] ' + msg);
  try { ws.close(); } catch (e) { }
  process.exit(code);
}
guard = setTimeout(() => finish(1, 'TIMEOUT after ' + (BUDGET_MS / 1000) + ' s'), BUDGET_MS);

function trySend() {
  if (sent || done || selected == null) return;
  sent = true;
  console.log('[probe] SEND_PROMPT -> agent ' + selected);
  send({ action: 'SEND_PROMPT', prompt, requestId });
}

ws.on('open', () => { console.log('[probe] connected; PING'); send({ action: 'PING' }); });
ws.on('error', (e) => finish(1, 'socket error: ' + e.message));
ws.on('close', () => { if (!done) finish(1, 'socket closed before the reply arrived'); });

ws.on('message', (raw) => {
  let m; try { m = JSON.parse(raw); } catch (e) { return; }

  if (m.action === 'PING_RESULT') {
    if (!m.ok) return finish(1, 'PING failed: ' + (m.error || 'unknown'));
    selected = m.selectedTabId != null ? m.selectedTabId : null;
    const tabs = Array.isArray(m.tabs) ? m.tabs : [];
    const providers = Array.isArray(m.providers) ? m.providers : [];
    console.log('[probe] agents=' + (m.aiTabs || 0) + ' providers=' + providers.map(p => p.id).join(','));
    const cur = tabs.find(t => t.tabId === selected);
    if (cur && cur.provider !== wantProvider) {
      console.log('[probe] agent ' + selected + ' is "' + cur.provider + '", not "' + wantProvider + '" — connecting ' + wantProvider);
      selected = null;   // so a ready report from the wrong agent cannot trigger the send
    } else if (selected != null) {
      if (cur && cur.state === 'ready') return trySend();
      console.log('[probe] waiting for agent ' + selected + ' to report ready');
      return;
    }
    if (connecting) return;
    const pick = providers.find(p => p.id === wantProvider);
    if (!pick) return finish(1, 'provider "' + wantProvider + '" is not available. Available: ' + (providers.map(p => p.id).join(', ') || '(none)'));
    connecting = true;
    console.log('[probe] CONNECT_PROVIDER ' + pick.id);
    send({ action: 'CONNECT_PROVIDER', providerId: pick.id });
    return;
  }

  if (m.action === 'CONNECT_PROVIDER_RESULT') {
    if (!m.ok) return finish(1, 'connect failed: ' + (m.error || 'unknown'));
    console.log('[probe] provider connected; waiting for the page');
    return;
  }

  if (m.action === 'TARGET_CHANGED') {
    if (m.selectedTabId != null) selected = m.selectedTabId;
    return;
  }

  if (m.action === 'SESSION_STATE_CHANGED') {
    if (m.tabId !== selected) return;
    console.log('[probe] session ' + m.state + (m.reason ? ' (' + m.reason + ')' : ''));
    if (m.state === 'ready') trySend();
    return;
  }

  if (m.action === 'SEND_RESULT') {
    if (m.requestId !== requestId) return;
    if (!m.ok) return finish(1, 'SEND failed: ' + (m.error || 'unknown'));
    console.log('[probe] sent; waiting for the capture');
    return;
  }

  if (m.action === 'RECEIVE_RESPONSE') {
    if (m.requestId !== requestId) return;   // someone else's turn
    const chars = (m.text || '').length;
    console.log('[probe] CAPTURE ' + m.captureStatus + ' ' + chars + ' chars' +
      (m.captureReason ? ' (' + m.captureReason + ')' : ''));
    const pass = m.captureStatus === 'complete' && chars > 0;
    finish(pass ? 0 : 1, pass ? 'PASS' : 'FAIL: capture was ' + m.captureStatus);
    return;
  }
});