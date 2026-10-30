// tests/transport.test.js
// Regression test for electron/transport.js. It needs no Electron: it replaces
// Electron's ipcMain and the page objects with small fakes, plays a fixed
// scenario of about 100 steps through the transport, and records everything that comes
// out (replies to Forge, messages pushed to Forge, messages sent to AI pages;
// 157 events in total).
// The recording is compared with tests/transport.golden.json.
//
//   node tests/transport.test.js           compare against the golden file
//   node tests/transport.test.js --update  rewrite the golden file
//                                          (only after a change in behaviour
//                                          you made on purpose)
//
// Part 1 ("compat") replays the original scenario with both sites connected up
// front. Its events were first recorded from the version of transport.js that
// existed BEFORE the agent-registry refactor, so they prove the refactor changed
// nothing Forge or the AI pages can observe (apart from the two TARGET_CHANGED
// events that connecting an agent now sends). Part 2 ("dynamic") covers agents
// that connect one at a time, which is how main.js works now.
// The recording holds 157 events.

const fs = require('fs');
const path = require('path');
const Module = require('module');

const TRANSPORT_PATH = process.env.TRANSPORT_PATH
  ? path.resolve(process.env.TRANSPORT_PATH)
  : path.join(__dirname, '..', 'electron', 'transport.js');
const GOLDEN_PATH = process.env.GOLDEN_PATH
  ? path.resolve(process.env.GOLDEN_PATH)
  : path.join(__dirname, 'transport.golden.json');

// ---- fake Electron ----
const handlers = { on: {}, handle: {} };
const fakeElectron = {
  ipcMain: {
    on: (channel, fn) => { handlers.on[channel] = fn; },
    handle: (channel, fn) => { handlers.handle[channel] = fn; }
  }
};
const originalLoad = Module._load;
Module._load = function (request, ...rest) {
  if (request === 'electron') return fakeElectron;
  return originalLoad.call(this, request, ...rest);
};

const log = [];
const rec = (kind, data) => log.push({ kind, data });

const forge = {
  isDestroyed: () => false,
  send: (channel, payload) => rec('forge-push', { channel, payload })
};

function makeView(id, url) {
  const listeners = {};
  return {
    id,
    destroyed: false,
    isDestroyed() { return this.destroyed; },
    getURL: () => url,
    send(channel, payload) { rec('to-view-' + id, { channel, payload }); },
    on(eventName, fn) { listeners[eventName] = fn; },
    emit(eventName) { if (listeners[eventName]) listeners[eventName](); }
  };
}

const providers = [
  { id: 'qwen', label: 'Qwen', url: 'https://chat.qwen.ai/',
    capabilities: { projects: true } },
  { id: 'deepseek', label: 'DeepSeek', url: 'https://chat.deepseek.com/',
    capabilities: { projects: false } }
];

// ---- helpers that play the part of Forge and of the AI pages ----
const request = async (d, sender) => {
  const r = await handlers.handle['transport:request']({ sender: sender || forge }, d);
  rec('reply', { request: d, reply: r });
  return r;
};
const fromView = (wc, msg) => {
  rec('from-view', { view: wc.id, msg });
  handlers.on['transport:from-view']({ sender: wc }, msg);
};
const lastReplyId = (wc) => {
  for (let i = log.length - 1; i >= 0; i--) {
    if (log[i].kind === 'to-view-' + wc.id) return log[i].data.payload.replyId;
  }
  return null;
};
const answer = (wc, res) => {
  const replyId = lastReplyId(wc);
  rec('view-reply', { view: wc.id, replyId, res });
  handlers.on['transport:view-reply']({ sender: wc }, { replyId, res });
};
// Send a request that waits for the page, then answer it as the page would.
const requestAnswered = async (d, wc, res) => {
  const pending = request(d);
  await new Promise((r) => setImmediate(r));
  answer(wc, res);
  return pending;
};
const tick = () => new Promise((r) => setImmediate(r));

async function run() {
  const { registerTransport } = require(TRANSPORT_PATH);
  await compat(registerTransport);
  await dynamic(registerTransport);
  await close(registerTransport);
  return log;
}

// ---- part 1: both sites connected up front (the original scenario) ----
async function compat(registerTransport) {
  rec('section', 'compat');
  const transport = registerTransport({ forgeContents: forge, providers });
  const agentId = {};
  agentId.qwen = transport.createAgent('qwen');
  agentId.deepseek = transport.createAgent('deepseek');


  const wcQ = makeView(101, 'https://chat.qwen.ai/c/abc');
  const wcD = makeView(102, 'https://chat.deepseek.com/a/chat/s/xyz');
  const stranger = makeView(999, 'https://example.com/');

  // --- before any AI tab exists ---
  await request({ action: 'PING' });
  await request({ action: 'SELECT_TARGET', tabId: 2 });
  await request({ action: 'SELECT_TARGET', tabId: 99 });
  await request({ action: 'SELECT_TARGET', tabId: 'abc' });
  await request({ action: 'SELECT_TARGET', tabId: 1 });
  await request({ action: 'SEND_PROMPT', prompt: 'hi', requestId: 'r0' });
  await request({ action: 'CANCEL_CAPTURE' });
  await request({ action: 'DOCK_ENSURE', provider: 'qwen', projectName: 'p' });
  await request({ action: 'DOCK_ENSURE_AND_SYNC', provider: 'qwen', projectName: 'p' });
  await request({ action: 'DOCK_ENSURE', provider: 'qwen', projectName: 'p', force: true });
  await request({ action: 'DOCK_ENSURE_AND_SYNC', provider: 'deepseek', projectName: 'p' });
  await request({ action: 'DOCK_ENSURE', provider: 'deepseek', projectName: 'p' });
  await request({ action: 'DOCK_ENSURE', projectName: 'p' });
  await request({ action: 'DOCK_ENSURE_AND_SYNC', provider: 'nope', projectName: 'p' });
  await request({ action: 'DOCK_ENSURE', provider: 'nope', projectName: 'p' });
  await request({ action: 'SOMETHING_ELSE' });
  await request(null);
  await request({ action: 'PING' }, stranger); // only Forge may ask

  // --- the Qwen tab appears ---
  transport.attachView(424242, makeView(500, 'x')); // unknown agent: must be ignored
  transport.attachView(agentId.qwen, wcQ);
  await request({ action: 'PING' });

  // --- project sync ---
  await requestAnswered({ action: 'DOCK_ENSURE_AND_SYNC', provider: 'qwen', projectName: 'alpha' }, wcQ, { ok: true });
  await tick();
  fromView(wcQ, { action: 'DOCK_HELLO', provider: 'qwen' });
  fromView(wcQ, { action: 'DOCK_PROGRESS', stage: 'selecting', detail: 'Opening project "alpha"' });
  await request({ action: 'PING' });
  fromView(wcQ, { action: 'DOCK_PROGRESS', stage: 'ready', detail: 'Project "alpha" is open and ready' });
  await request({ action: 'PING' });
  await request({ action: 'DOCK_ENSURE', provider: 'qwen', projectName: 'alpha' });              // already ready: no-op
  await requestAnswered({ action: 'DOCK_ENSURE', provider: 'qwen', projectName: 'alpha', force: true }, wcQ, { ok: true });
  await requestAnswered({ action: 'DOCK_ENSURE', provider: 'qwen', projectName: 'beta' }, wcQ, { ok: false, error: 'boom' });
  await requestAnswered({ action: 'DOCK_ENSURE_AND_SYNC', provider: 'qwen', projectName: 'gamma' }, wcQ, null);
  await tick();
  await requestAnswered({ action: 'DOCK_ENSURE_AND_SYNC', provider: 'qwen', projectName: 'delta' }, wcQ, { ok: true });
  await tick();
  fromView(wcQ, { action: 'DOCK_PROGRESS', stage: 'ready', detail: 'finished without a name' }); // falls back to requested project
  fromView(wcQ, { action: 'DOCK_PROGRESS', stage: 'failed', detail: 'Could not open sidebar.' });
  fromView(wcQ, { action: 'DOCK_PROGRESS' });
  await request({ action: 'PING' });

  // --- sending a prompt ---
  await requestAnswered({ action: 'SEND_PROMPT', prompt: 'hello', requestId: 'r1' }, wcQ, { ok: true });
  await requestAnswered({ action: 'SEND_PROMPT', prompt: 'again', requestId: 'r2' }, wcQ, { ok: false, error: 'Typed the prompt but the composer did not clear.' });
  fromView(wcQ, { action: 'SESSION_STATE_CHANGED', state: 'busy', reason: 'Receiving response', phase: 'streaming' });
  await request({ action: 'SEND_PROMPT', prompt: 'too soon', requestId: 'r3' });
  await request({ action: 'PING' });
  fromView(wcQ, { action: 'SESSION_STATE_CHANGED', state: 'needs_input', reason: '', phase: 'needs_input' });
  await request({ action: 'SEND_PROMPT', prompt: 'blocked', requestId: 'r3b' });
  fromView(wcQ, { action: 'SESSION_STATE_CHANGED', state: 'ready', reason: '', phase: 'idle' });
  await request({ action: 'PING' });
  fromView(wcQ, { action: 'RESPONSE_SCRAPED', text: 'the answer', source: 'qwen', captureStatus: 'complete', captureReason: '', captureHow: 'marker:x', requestId: 'r1' });
  fromView(wcQ, { action: 'RESPONSE_SCRAPED', text: 12345, captureStatus: 'weird' });
  fromView(wcQ, { action: 'RESPONSE_SCRAPED', text: 'cancelled', captureStatus: 'failed', captureReason: 'Cancelled by user.', requestId: 'r2' });
  await requestAnswered({ action: 'CANCEL_CAPTURE' }, wcQ, { ok: true });
  await requestAnswered({ action: 'CANCEL_CAPTURE' }, wcQ, { ok: false, error: 'nothing to cancel' });
  await requestAnswered({ action: 'CANCEL_CAPTURE' }, wcQ, undefined);

  // --- messages that must be ignored ---
  fromView(stranger, { action: 'SESSION_STATE_CHANGED', state: 'ready' });
  fromView(wcQ, null);
  fromView(wcQ, { action: 42 });
  fromView(wcQ, { action: 'SOMETHING_UNKNOWN' });
  handlers.on['transport:view-reply']({ sender: stranger }, { replyId: 1, res: { ok: true } });
  handlers.on['transport:view-reply']({ sender: wcQ }, null);
  handlers.on['transport:view-reply']({ sender: wcQ }, { replyId: 424242, res: { ok: true } });

  // --- the page reloads ---
  wcQ.emit('did-start-loading');
  await request({ action: 'PING' });

  // --- the page goes away ---
  wcQ.destroyed = true;
  await request({ action: 'SEND_PROMPT', prompt: 'to a dead page', requestId: 'r4' });
  await request({ action: 'CANCEL_CAPTURE' });
  await request({ action: 'DOCK_ENSURE', provider: 'qwen', projectName: 'alpha' });
  await request({ action: 'DOCK_ENSURE', provider: 'qwen', projectName: 'alpha', force: true });
  await request({ action: 'DOCK_ENSURE_AND_SYNC', provider: 'qwen', projectName: 'alpha' });
  wcQ.destroyed = false;

  // --- a second site ---
  await request({ action: 'SELECT_TARGET', tabId: 2 });
  await request({ action: 'SEND_PROMPT', prompt: 'no tab yet', requestId: 'r5' });
  transport.attachView(agentId.deepseek, wcD);
  await requestAnswered({ action: 'SEND_PROMPT', prompt: 'to deepseek', requestId: 'r6' }, wcD, { ok: true });
  fromView(wcD, { action: 'SESSION_STATE_CHANGED', state: 'unavailable', reason: 'Unsupported provider host: chat.deepseek.com', phase: 'unsupported' });
  await request({ action: 'SEND_PROMPT', prompt: 'to deepseek 2', requestId: 'r7' });
  fromView(wcD, { action: 'DOCK_PROGRESS', stage: 'ready', detail: 'Project "x" is ready' }); // no dock for this site: ignored
  fromView(wcD, { action: 'RESPONSE_SCRAPED', text: 'from deepseek', captureStatus: 'complete', requestId: 'r6' });
  await request({ action: 'SELECT_TARGET', tabId: 1 });
  fromView(wcD, { action: 'RESPONSE_SCRAPED', text: 'late reply from deepseek', captureStatus: 'complete', requestId: 'r6' });
  await request({ action: 'PING' });
}

// ---- part 2: agents connect one at a time (how main.js works now) ----
async function dynamic(registerTransport) {
  rec('section', 'dynamic');
  const transport = registerTransport({ forgeContents: forge, providers });
  const wcQ = makeView(201, 'https://chat.qwen.ai/');
  const wcD = makeView(202, 'https://chat.deepseek.com/');
  const note = (what, value) => rec('call', { what, value });

  // --- nobody has connected yet ---
  await request({ action: 'PING' });
  await request({ action: 'SELECT_TARGET', tabId: 1 });
  await request({ action: 'SEND_PROMPT', prompt: 'hi', requestId: 'd0' });
  await request({ action: 'CANCEL_CAPTURE' });
  await request({ action: 'DOCK_ENSURE', provider: 'qwen', projectName: 'p' });                // automatic: stays silent
  await request({ action: 'DOCK_ENSURE', provider: 'qwen', projectName: 'p', force: true });   // manual: explains
  await request({ action: 'DOCK_ENSURE_AND_SYNC', provider: 'qwen', projectName: 'p' });
  await request({ action: 'DOCK_ENSURE_AND_SYNC', provider: 'nope', projectName: 'p' });

  // --- connect Qwen: the first agent becomes the target ---
  note('createAgent unknown site', transport.createAgent('unknown-site'));
  const qwenId = transport.createAgent('qwen');
  note('createAgent qwen', qwenId);
  note('createAgent qwen again (no second agent)', transport.createAgent('qwen'));
  await request({ action: 'PING' });
  transport.attachView(qwenId, wcQ);
  await request({ action: 'PING' });

  // --- connect DeepSeek: Qwen stays the target ---
  const deepseekId = transport.createAgent('deepseek');
  note('createAgent deepseek', deepseekId);
  transport.attachView(deepseekId, wcD);
  fromView(wcQ, { action: 'SESSION_STATE_CHANGED', state: 'ready', reason: '', phase: 'idle' });
  fromView(wcD, { action: 'SESSION_STATE_CHANGED', state: 'unavailable', reason: 'Unsupported provider host: chat.deepseek.com', phase: 'unsupported' });
  await request({ action: 'PING' });

  // --- prompts go to the selected agent only ---
  await requestAnswered({ action: 'SEND_PROMPT', prompt: 'to qwen', requestId: 'd1' }, wcQ, { ok: true });
  fromView(wcQ, { action: 'RESPONSE_SCRAPED', text: 'qwen answer', source: 'qwen', captureStatus: 'complete', requestId: 'd1' });
  await request({ action: 'SELECT_TARGET', tabId: deepseekId });
  await request({ action: 'SEND_PROMPT', prompt: 'to deepseek', requestId: 'd2' }); // refused: that page is unavailable
  fromView(wcQ, { action: 'RESPONSE_SCRAPED', text: 'late qwen answer', captureStatus: 'complete', requestId: 'd1' });

  // --- project sync works for an agent that connected later ---
  await request({ action: 'SELECT_TARGET', tabId: qwenId });
  await requestAnswered({ action: 'DOCK_ENSURE_AND_SYNC', provider: 'qwen', projectName: 'alpha' }, wcQ, { ok: true });
  fromView(wcQ, { action: 'DOCK_PROGRESS', stage: 'ready', detail: 'Project "alpha" is open and ready' });
  await request({ action: 'PING' });
}

// ---- part 3: closing agents (step 4) ----
async function close(registerTransport) {
  rec('section', 'close');
  const transport = registerTransport({ forgeContents: forge, providers });
  const note = (what, value) => rec('call', { what, value });

  const qwenId = transport.createAgent('qwen');
  const deepseekId = transport.createAgent('deepseek');
  note('created qwen', qwenId);
  note('created deepseek', deepseekId);

  const wcQ = makeView(301, 'https://chat.qwen.ai/');
  const wcD = makeView(302, 'https://chat.deepseek.com/');
  transport.attachView(qwenId, wcQ);
  transport.attachView(deepseekId, wcD);
  await request({ action: 'PING' });

  // Close the current target (Qwen). DeepSeek should become the target.
  note('remove qwen (current target)', transport.removeAgent(qwenId));
  await request({ action: 'PING' });

  // Close the last agent. Target becomes null and dock state resets.
  note('remove deepseek (last agent)', transport.removeAgent(deepseekId));
  await request({ action: 'PING' });

  // Closing something that never existed.
  note('remove nonexistent', transport.removeAgent(999));

  // Close is idempotent (second call is a no-op).
  note('remove qwen again', transport.removeAgent(qwenId));

  // Reconnect Qwen: new agent id, still no target until a new agent becomes it.
  note('reconnect qwen', transport.createAgent('qwen'));
  await request({ action: 'PING' });
}

(async () => {
  const result = await run();
  const text = JSON.stringify(result, null, 2) + '\n';

  if (process.argv.includes('--update')) {
    fs.writeFileSync(GOLDEN_PATH, text);
    console.log('Golden file written:', GOLDEN_PATH, '(' + result.length + ' events)');
    process.exit(0);
  }

  if (!fs.existsSync(GOLDEN_PATH)) {
    console.error('FAIL: golden file not found:', GOLDEN_PATH);
    process.exit(1);
  }

  const golden = JSON.parse(fs.readFileSync(GOLDEN_PATH, 'utf8'));
  const actual = JSON.parse(text);
  const limit = Math.max(golden.length, actual.length);
  for (let i = 0; i < limit; i++) {
    if (JSON.stringify(golden[i]) !== JSON.stringify(actual[i])) {
      console.error('FAIL: first difference at event #' + i);
      console.error('expected:', JSON.stringify(golden[i]));
      console.error('actual:  ', JSON.stringify(actual[i]));
      process.exit(1);
    }
  }
  console.log('PASS: transport.js behaves exactly like the recorded version (' + actual.length + ' events compared).');
  process.exit(0);
})().catch((e) => {
  console.error('FAIL: the scenario crashed:', e && e.stack ? e.stack : e);
  process.exit(1);
});