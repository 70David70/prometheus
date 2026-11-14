// Minimal Forge-side probe: connect to the hub, send a prompt, print the capture.
const path = require('path');
const fs = require('fs');
const os = require('os');
const WebSocket = require(path.join(__dirname, '..', 'bridge-server', 'node_modules', 'ws'));
const token = fs.readFileSync(path.join(os.homedir(), '.config', 'qwen-cockpit', 'bridge-token'), 'utf8').trim();
const ws = new WebSocket('ws://127.0.0.1:4321/agent-ws?token=' + token);
const prompt = [
  'Reply with exactly this shape and nothing else:',
  'SUMMARY: ws driver probe ok',
  'MACHINE BLOCK:',
  '```json',
  '{"status":"READY","next_action":"ws driver probe"}',
  '```',
  'Do not run anything.'
].join('\n');
ws.on('open', () => { console.log('[probe] connected; sending INJECT_PROMPT'); ws.send(JSON.stringify({ action: 'INJECT_PROMPT', prompt, requestId: 'wsprobe_' + Date.now() })); });
ws.on('message', (d) => {
  let m; try { m = JSON.parse(d); } catch (e) { return; }
  if (m.action === 'SEND_RESULT') console.log('[probe] SEND_RESULT', m.ok, m.error || '');
  if (m.action === 'RESPONSE_SCRAPED') { console.log('[probe] CAPTURE', m.captureStatus, (m.text || '').length, 'chars'); process.exit(m.captureStatus === 'complete' ? 0 : 1); }
});
setTimeout(() => { console.log('[probe] timeout (60s)'); process.exit(1); }, 60000);