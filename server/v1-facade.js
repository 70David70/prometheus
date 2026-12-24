// server/v1-facade.js
// OCM-02: OpenAI-compatible /v1 facade — an additive skeleton on the existing bridge.
// Auth is the existing default-deny preHandler hook in server.js (X-Bridge-Token).
// This module only adds routes; it never touches auth, token handling or the driver.
// OCM-03 wires the session mapper + chrome-driver; OCM-04 the parser->tool_calls
// translator and batch cursor. Until then /v1/chat/completions returns a plain
// scripted content response so opencode can prove the round-trip with zero AI.

'use strict';

const { SessionMapper, computeDelta, deltaToPrompt, parseProviderFromModel, isAuxiliaryRequest, hashMessages } = require('./v1-session-mapper');

// OCM-03: session mapper — bridges opencode's stateless requests with our stateful tabs.
const mapper = new SessionMapper();

// Build the OpenAI model list from the enabled providers (single source: providers.js).
// Model id scheme: "<provider>/<site-model>". OCM-03 parses this to pick the provider
// and select the site model. Defensive about the metadata models shape.
function buildModelList(providers) {
  const created = Math.floor(Date.now() / 1000);
  const data = [];
  for (const p of providers || []) {
    if (!p || !p.id) continue;
    const models = Array.isArray(p.models) && p.models.length ? p.models : [null];
    for (const m of models) {
      const mid = m == null ? 'default' : (typeof m === 'string' ? m : (m.id || m.name || 'default'));
      data.push({ id: p.id + '/' + mid, object: 'model', created, owned_by: 'prometheus' });
    }
  }
  return { object: 'list', data };
}

// ---------- OCM-03: chrome-driver wiring ----------
// The driver is created in server.js after app.listen(); server.js calls
// attachDriver() once it exists and forwards every pushToForge event to
// onDriverEvent(). Until then the facade stays in skeleton mode.
let driver = null;
const pending = new Map(); // requestId -> { resolve, reject, timer }
let reqSeq = 0;

function attachDriver(d) {
  driver = d || null;
}

// Driver events arrive via pushToForge. We only ever react to our own requestIds.
function onDriverEvent(event) {
  if (!event || typeof event.action !== 'string') return;

  // NEW_CHAT_RESULT has no requestId; match it on the agent id we are waiting for.
  if (event.action === 'NEW_CHAT_RESULT') {
    const w = pendingNewChat;
    if (!w) return;
    if (event.tabId != null && Number(event.tabId) !== w.agentId) return;
    pendingNewChat = null;
    clearTimeout(w.timer);
    if (event.ok) w.resolve(true);
    else w.reject(new Error(event.error || 'New chat failed'));
    return;
  }

  const rid = event.requestId;
  if (!rid || !pending.has(rid)) return;

  if (event.action === 'SEND_RESULT') {
    if (!event.ok) {
      const p = pending.get(rid);
      pending.delete(rid);
      clearTimeout(p.timer);
      p.reject(new Error(event.error || 'Prompt injection failed'));
    }
    // ok: the prompt landed; keep waiting for the captured reply
    return;
  }

  if (event.action === 'RECEIVE_RESPONSE') {
    const p = pending.get(rid);
    pending.delete(rid);
    clearTimeout(p.timer);
    if (event.captureStatus === 'failed') {
      p.reject(new Error('The reply capture failed on the AI page.'));
      return;
    }
    const text = String(event.text || '');
    if (!text.trim()) {
      p.reject(new Error('The reply capture returned no text.'));
      return;
    }
    p.resolve(text);
    return;
  }
}

// Open or reuse the provider's tab. Throws when the driver is missing or the
// connection is refused (for example: the extension is not connected).
function ensureProvider(providerId) {
  if (!driver) throw new Error('No Chrome driver attached');
  const results = driver.handleForge({ action: 'CONNECT_PROVIDER', providerId: String(providerId || '') });
  const r = Array.isArray(results) ? results.find(x => x && x.action === 'CONNECT_PROVIDER_RESULT') : null;
  if (!r || !r.ok) throw new Error((r && r.error) || ('Could not connect provider ' + providerId));
  return r;
}

// Inject the prompt into the selected tab and resolve with the captured reply.
// SEND_RESULT(ok:false) — synchronous or as an event — rejects; RECEIVE_RESPONSE
// resolves; otherwise the timeout rejects.
function sendPromptAndWait(prompt, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!driver) { reject(new Error('No Chrome driver attached')); return; }
    const requestId = 'facade_' + (++reqSeq) + '_' + Date.now();
    const timer = setTimeout(() => {
      if (pending.has(requestId)) {
        pending.delete(requestId);
        reject(new Error('Timed out waiting for the AI reply'));
      }
    }, timeoutMs || 300000);
    pending.set(requestId, { resolve, reject, timer });

    let results;
    try {
      results = driver.handleForge({ action: 'SEND_PROMPT', prompt: String(prompt || ''), requestId });
    } catch (e) {
      clearTimeout(timer);
      pending.delete(requestId);
      reject(e);
      return;
    }
    // A synchronous refusal (e.g. "No AI tab open") comes back as SEND_RESULT ok:false.
    if (Array.isArray(results)) {
      const err = results.find(x => x && x.action === 'SEND_RESULT' && x.ok === false);
      if (err) {
        clearTimeout(timer);
        pending.delete(requestId);
        reject(new Error(err.error || 'Prompt injection failed'));
      }
    }
  });
}

// ---------- OCM-03: browser turn orchestration ----------
// CONNECT_PROVIDER returns before the Chrome tab exists, so wait for the driver
// to report the selected tab ready. Bounded poll over the existing PING contract:
// no change to chrome-driver.js, which Forge shares.
// NEW_CHAT_RESULT carries no requestId (chrome-driver.js), only tabId — which holds
// the agent id, the same space as PING's tabs[].tabId. So the wait matches on tab id
// and refuses to start while one is already in flight (14.2 rule 5, single-flight).
let pendingNewChat = null; // { agentId, resolve, reject, timer }

function newChatAndWait(agentId, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!driver) { reject(new Error('No Chrome driver attached')); return; }
    if (pendingNewChat) { reject(new Error('A new chat is already in progress.')); return; }
    const timer = setTimeout(() => {
      if (!pendingNewChat) return;
      pendingNewChat = null;
      reject(new Error('Timed out waiting for the new chat to be confirmed.'));
    }, timeoutMs || 60000);
    pendingNewChat = { agentId: Number(agentId), resolve, reject, timer };
    let results;
    try {
      results = driver.handleForge({ action: 'NEW_CHAT' });
    } catch (e) {
      clearTimeout(timer);
      pendingNewChat = null;
      reject(e);
      return;
    }
    if (Array.isArray(results)) {
      const err = results.find(x => x && x.action === 'NEW_CHAT_RESULT' && x.ok === false);
      if (err) {
        clearTimeout(timer);
        pendingNewChat = null;
        reject(new Error(err.error || 'New chat refused'));
      }
    }
  });
}

async function waitTabReady(timeoutMs) {
  if (!driver) throw new Error('No Chrome driver attached');
  const deadline = Date.now() + (timeoutMs || 30000);
  let last = 'no tab';
  for (;;) {
    const replies = driver.handleForge({ action: 'PING' });
    const ping = Array.isArray(replies) ? replies.find(r => r && r.action === 'PING_RESULT') : null;
    const tab = ping && Array.isArray(ping.tabs) ? ping.tabs.find(t => t && t.selected) : null;
    if (tab && tab.state === 'ready') return tab;
    last = tab ? (tab.state + (tab.reason ? ': ' + tab.reason : '')) : 'no tab';
    if (Date.now() >= deadline) {
      throw new Error('The AI tab did not become ready in time (last state: ' + last + ').');
    }
    await new Promise(r => setTimeout(r, 250));
  }
}

// One browser turn: connect, wait for ready, send ONLY the delta, capture.
// The session advances only after a successful capture, so a failed turn can be
// retried with the same delta instead of silently losing the user's message.
async function runBrowserTurn(messages, binding, providerId, opts) {
  const o = opts || {};
  ensureProvider(providerId);
  const tab = await waitTabReady(o.readyTimeoutMs);
  if (mapper.isPrefixReset(binding, messages)) {
    // MIG-D3 / 14.2 rule 3: a rewritten prefix (compaction or reset) needs a fresh
    // site chat, CONFIRMED before anything is injected. A failed new chat leaves the
    // binding untouched, so a failed compaction never destroys a valid session.
    await newChatAndWait(tab.tabId, o.newChatTimeoutMs);
    await waitTabReady(o.readyTimeoutMs);
    binding.lastMessageIndex = 0;
  }
  const prompt = deltaToPrompt(computeDelta(messages, binding.lastMessageIndex));
  if (!prompt) return { content: null, reason: 'empty-delta' };
  const text = await sendPromptAndWait(prompt, o.captureTimeoutMs || 300000);
  mapper.updateSession(binding, messages);
  return { content: text, reason: 'captured' };
}

// ---------- OCM-03/04: request identity and retry dedup (F-122) ----------
// opencode retries a failed provider request. Without identity, a failed capture
// leaves the delta un-advanced and the retry re-submits the same text to the tab
// (observed live 2026-12-21). Key every request by (session, payload hash):
// a retry re-attaches to an in-flight capture, a completed request is served from
// the record, a failed one returns the recorded error. None of them submits again.
const requests = new Map(); // key -> { state, promise, result, error }

function runBrowserTurnDeduped(messages, binding, providerId, opts) {
  const key = String(binding.sessionId) + ':' + hashMessages(messages);
  const existing = requests.get(key);
  if (existing) {
    if (existing.state === 'completed') return Promise.resolve(existing.result);
    if (existing.state === 'failed') return Promise.reject(new Error(existing.error));
    return existing.promise; // submitted or capturing: re-attach, never re-submit
  }
  const entry = { state: 'submitted', promise: null, result: null, error: null };
  requests.set(key, entry);
  entry.promise = (async () => {
    try {
      const r = await runBrowserTurn(messages, binding, providerId, opts);
      entry.state = 'completed';
      entry.result = r;
      return r;
    } catch (e) {
      entry.state = 'failed';
      entry.error = String((e && e.message) || e);
      throw e;
    }
  })();
  return entry.promise;
}

function register(app, deps) {
  const providers = (deps && deps.providers) || [];

  app.get('/v1/models', async (request) => {
    const hasToken = Boolean(request.headers['x-bridge-token']);
    const hasAuth = Boolean(request.headers['authorization']);
    console.log('[OCM-02-PROBE] GET /v1/models  x-bridge-token:' + hasToken + '  authorization:' + hasAuth + '  ua:' + (request.headers['user-agent'] || 'none'));
    return buildModelList(providers);
  });

  app.post('/v1/chat/completions', async (request, reply) => {
    const body = request.body || {};
    if (!Array.isArray(body.messages) || body.messages.length === 0) {
      return reply.code(400).send({
        error: { message: 'messages must be a non-empty array.', type: 'invalid_request_error' }
      });
    }
    const created = Math.floor(Date.now() / 1000);
    const model = String(body.model || 'prometheus');
    const id = 'chatcmpl-prometheus';

    // OCM-03: identify the session. The X-Prometheus-Session header is authoritative;
    // without it we fall back to a unique prefix-hash match, and refuse an ambiguous one.
    const sessionHeader = request.headers['x-prometheus-session'] || null;
    let binding;
    try {
      binding = mapper.getOrCreateSession(sessionHeader, body.messages);
    } catch (e) {
      return reply.code(409).send({ error: { message: e.message, type: 'session_error' } });
    }
    reply.header('x-prometheus-session-id', binding.sessionId);

    // OCM-03: the browser transport is OPT-IN. Only a request carrying
    // X-Prometheus-Transport: browser may drive a real AI tab. Every other request
    // gets a labelled skeleton reply, so the regression suite can never spend a
    // message on a live account. When opted in there is NO silent fallback: any
    // failure is a 502 carrying the real reason.
    const wantsBrowser = String(request.headers['x-prometheus-transport'] || '').toLowerCase() === 'browser';
    let content;
    if (wantsBrowser) {
      // Auxiliary requests (title, compaction) must never reach the coding tab (14.2).
      // Only an EXPLICIT empty tools array counts as auxiliary. An absent tools field
      // means "unspecified", not "no tools": treating it as auxiliary silently answered
      // a real opted-in request with a canned string (F-120). OCM-06's plugin will tag
      // auxiliary requests explicitly; until then the shape is logged so the live run
      // shows what opencode actually sends.
      // Authoritative kind from the plugin (OCM-06): primary | compaction | title | generate.
      // Verified against the opencode plugin server docs. The tools-array shape is only
      // the fallback for callers that do not send the header.
      const kind = String(request.headers['x-prometheus-kind'] || '').toLowerCase();
      const isAux = kind ? kind !== 'primary' : (Array.isArray(body.tools) && body.tools.length === 0);
      console.log('[v1-facade] browser request: kind=' + (kind || 'absent') + ' tools=' + (Array.isArray(body.tools) ? body.tools.length : 'absent') + ' messages=' + body.messages.length + ' model=' + model);
      console.log('[v1-facade] header names: ' + Object.keys(request.headers).join(','));
      if (isAux) {
        content = 'Auxiliary request (title/summary) — not sent to the coding tab.';
      } else {
      let providerId = parseProviderFromModel(model).providerId;
      if (!providers.some(p => p.id === providerId)) {
        const known = String(model).split('/').find(seg => providers.some(p => p.id === seg));
        if (known) providerId = known;
      }
      try {
        const turn = await runBrowserTurnDeduped(body.messages, binding, providerId, { readyTimeoutMs: 30000, captureTimeoutMs: 870000 });
        content = turn.content === null
          ? '(Nothing new to send: this request repeats the conversation already in the AI tab.)'
          : turn.content;
      } catch (e) {
        const msg = String((e && e.message) || e);
        console.log('[v1-facade] browser turn failed: ' + msg);
        return reply.code(502).send({ error: { message: msg, type: 'transport_error' } });
      }
      }
    } else {
      // Nothing was sent to any tab, so the session prefix must not advance.
      content = 'Prometheus facade skeleton reply (browser transport not requested). Send the header X-Prometheus-Transport: browser to drive a real AI tab.';
    }

    if (body.stream === true) {
      reply.hijack();
      const res = reply.raw;
      res.writeHead(200, {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      });
      const chunk = (delta, finish) => 'data: ' + JSON.stringify({
        id, object: 'chat.completion.chunk', created, model,
        choices: [{ index: 0, delta, finish_reason: finish }]
      }) + '\n\n';
      res.write(chunk({ role: 'assistant', content }, null));
      res.write(chunk({}, 'stop'));
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }

    return {
      id, object: 'chat.completion', created, model,
      choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }],
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
    };
});
}

module.exports = { register, buildModelList, attachDriver, onDriverEvent, ensureProvider, sendPromptAndWait, runBrowserTurn, runBrowserTurnDeduped };