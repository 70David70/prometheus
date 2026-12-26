// server/v1-facade.js
// OpenAI-compatible /v1 facade over the browser transport (OCM-02/03/04).
// Auth is the existing default-deny preHandler hook in server.js (X-Bridge-Token).
// It never executes actions: it returns tool_calls and opencode runs them (MIG-D6).

'use strict';

const { SessionMapper, computeDelta, deltaToPrompt, parseProviderFromModel, hashMessages, contentText } = require('./v1-session-mapper');
const { planTurn, createCursor } = require('./v1-actions');
const { buildFreshPrompt } = require('./v1-prompt');

const mapper = new SessionMapper();
const cursor = createCursor();

const FAILED_TTL_MS = 120000;
const MAX_REQUESTS = 200;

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

// ---------- chrome-driver wiring ----------
let driver = null;
const pending = new Map(); // requestId -> { resolve, reject, timer }
let pendingNewChat = null; // { action, agentId, resolve, reject, timer }
let reqSeq = 0;
// The one AI tab holds exactly one conversation. Remember whose.
let tabOwner = null;       // { sessionId, agentId, model }
let tabQueue = Promise.resolve();

function attachDriver(d) {
  driver = d || null;
  tabOwner = null;
  tabQueue = Promise.resolve();
  pendingNewChat = null;
}

// One browser turn at a time: there is one tab.
function withTabLock(fn) {
  const run = tabQueue.then(fn);
  tabQueue = run.catch(() => { });
  return run;
}

// Returns true when the event belongs to the facade, so server.js does not also
// hand it to Forge (which would show it, and save "memory" from it).
function onDriverEvent(event) {
  if (!event || typeof event.action !== 'string') return false;

  // NEW_CHAT_RESULT and SELECT_MODEL_RESULT have no requestId; match the agent id.
  const w = pendingNewChat;
  if (w && event.action === w.action) {
    if (event.tabId != null && Number(event.tabId) !== w.agentId) return false;
    pendingNewChat = null;
    clearTimeout(w.timer);
    if (event.ok) w.resolve(true);
    else w.reject(new Error(event.error || w.action + ' failed'));
    return false;
  }

  const rid = event.requestId;
  if (!rid || !String(rid).startsWith('facade_')) return false;
  const p = pending.get(rid);
  if (!p) return true;
  const done = () => { pending.delete(rid); clearTimeout(p.timer); };

  if (event.action === 'SEND_RESULT' && !event.ok) {
    done();
    p.reject(new Error(event.error || 'Prompt injection failed'));
  } else if (event.action === 'RECEIVE_RESPONSE') {
    done();
    const status = event.captureStatus;
    const text = String(event.text || '');
    // A truncated reply must never become file writes.
    if (status === 'failed') p.reject(new Error('The reply capture failed on the AI page.'));
    else if (status && status !== 'complete') p.reject(new Error('The reply capture is incomplete (' + status + ').'));
    else if (!text.trim()) p.reject(new Error('The reply capture returned no text.'));
    else p.resolve(text);
  }
  return true;
}

function ensureProvider(providerId) {
  if (!driver) throw new Error('No Chrome driver attached');
  const results = driver.handleForge({ action: 'CONNECT_PROVIDER', providerId: String(providerId || '') });
  const r = Array.isArray(results) ? results.find(x => x && x.action === 'CONNECT_PROVIDER_RESULT') : null;
  if (!r || !r.ok) throw new Error((r && r.error) || ('Could not connect provider ' + providerId));
  return r;
}

function sendPromptAndWait(prompt, timeoutMs, signal) {
  return new Promise((resolve, reject) => {
    if (!driver) { reject(new Error('No Chrome driver attached')); return; }
    if (signal && signal.aborted) { reject(new Error('Cancelled by the client.')); return; }
    const requestId = 'facade_' + (++reqSeq) + '_' + Date.now();
    const fail = (e) => {
      const p = pending.get(requestId);
      if (!p) return;
      pending.delete(requestId);
      clearTimeout(p.timer);
      reject(e);
    };
    const timer = setTimeout(() => fail(new Error('Timed out waiting for the AI reply')), timeoutMs || 300000);
    pending.set(requestId, { resolve, reject, timer });
    if (signal) {
      signal.addEventListener('abort', () => {
        if (!pending.has(requestId)) return;
        try { driver.handleForge({ action: 'CANCEL_CAPTURE' }); } catch (e) { }
        fail(new Error('Cancelled by the client.'));
      }, { once: true });
    }
    try {
      const results = driver.handleForge({ action: 'SEND_PROMPT', prompt: String(prompt || ''), requestId });
      const err = Array.isArray(results) && results.find(x => x && x.action === 'SEND_RESULT' && x.ok === false);
      if (err) fail(new Error(err.error || 'Prompt injection failed'));
    } catch (e) { fail(e); }
  });
}

// Send a driver command whose result arrives later without a requestId.
function commandAndWait(message, resultAction, agentId, timeoutMs) {
  return new Promise((resolve, reject) => {
    if (!driver) { reject(new Error('No Chrome driver attached')); return; }
    if (pendingNewChat) { reject(new Error('Another tab command is already in progress.')); return; }
    const timer = setTimeout(() => {
      if (!pendingNewChat) return;
      pendingNewChat = null;
      reject(new Error('Timed out waiting for ' + resultAction + '.'));
    }, timeoutMs || 60000);
    pendingNewChat = { action: resultAction, agentId: Number(agentId), resolve, reject, timer };
    const fail = (e) => { clearTimeout(timer); pendingNewChat = null; reject(e); };
    try {
      const results = driver.handleForge(message);
      const err = Array.isArray(results) && results.find(x => x && x.action === resultAction && x.ok === false);
      if (err) fail(new Error(err.error || resultAction + ' refused'));
    } catch (e) { fail(e); }
  });
}

function driverPing() {
  const replies = driver.handleForge({ action: 'PING' });
  return Array.isArray(replies) ? replies.find(r => r && r.action === 'PING_RESULT') : null;
}
function providerHasProjects(providerId) {
  const ping = driverPing();
  const prov = ping && (ping.providers || []).find(p => p && p.id === providerId);
  return !!(prov && prov.capabilities && prov.capabilities.projects);
}
// A fresh site chat. On a projects-capable site (Qwen) this is a forced re-dock:
// docking the project again opens a new chat inside it, the same mechanism Forge
// used (9.10, F-081). Other sites fall back to their NEW_CHAT hook.
async function freshChat(tab, providerId, o) {
  if (!providerHasProjects(providerId)) {
    await commandAndWait({ action: 'NEW_CHAT' }, 'NEW_CHAT_RESULT', tab.tabId, o.newChatTimeoutMs);
    return;
  }
  const project = o.project || 'Prometheus';
  const results = driver.handleForge({ action: 'DOCK_ENSURE_AND_SYNC', tabId: tab.tabId, projectName: project, force: true });
  const r = (results || []).find(x => x && x.action === 'DOCK_RESULT');
  if (!r || !r.ok) throw new Error((r && r.error) || 'The provider could not open the project for a fresh chat.');
  const deadline = Date.now() + (o.dockTimeoutMs || 45000);
  for (;;) {
    const p = driverPing();
    const dock = p && (p.docks || []).find(d => d && d.tabId === tab.tabId);
    if (dock && dock.stage === 'ready' && dock.project === project) return;
    if (dock && dock.stage === 'failed') throw new Error('The project dock failed: ' + (dock.detail || 'unknown reason'));
    if (Date.now() >= deadline) throw new Error('The project dock did not become ready in time (last stage: ' + (dock ? dock.stage : 'none') + ').');
    await new Promise(r2 => setTimeout(r2, 300));
  }
}
// The project name for docking: opencode's native project header (UV-54) or a
// plugin stamp. A path is reduced to its folder name, like Forge's project name.
function projectName(headers) {
  const h = headers || {};
  const usable = (v) => {
    const s = String(v == null ? '' : v).trim();
    return (s && !/^\[object/i.test(s)) ? s : '';
  };
  const raw = usable(h['x-prometheus-project']) || usable(h['x-opencode-project']);
  if (!raw) return 'Prometheus';
  const base = raw.split(/[\\/]/).filter(Boolean).pop() || raw;
  return base.replace(/[\x00-\x1f]/g, '').trim().slice(0, 60) || 'Prometheus';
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

// One browser turn. opts.freshPrompt builds the first message of a new chat,
// opts.notes is appended to it, opts.ephemeral marks a compaction request.
async function runBrowserTurn(messages, binding, providerId, opts) {
  const o = opts || {};
  const conn = ensureProvider(providerId);
  let tab = await waitTabReady(o.readyTimeoutMs);
  const foreign = tabOwner
    ? (tabOwner.sessionId !== binding.sessionId || tabOwner.agentId !== tab.tabId)
    : conn.reused === true;
  if (!tabOwner && !foreign) binding.lastMessageIndex = 0; // a newly opened tab has no history
  if (foreign || binding.needsFresh || mapper.isPrefixReset(binding, messages) || (providerHasProjects(providerId) && binding.lastMessageIndex === 0)) {
    // Confirmed before anything is injected; a failure leaves the binding untouched.
    await freshChat(tab, providerId, o);
    tab = await waitTabReady(o.readyTimeoutMs);
    binding.lastMessageIndex = 0;
    binding.needsFresh = false;
  }
  const owned = tabOwner && tabOwner.sessionId === binding.sessionId && tabOwner.agentId === tab.tabId;
  let model = owned ? tabOwner.model : '';
  tabOwner = { sessionId: binding.sessionId, agentId: tab.tabId, model };

  if (o.siteModel && o.siteModel !== 'default' && o.siteModel !== model) {
    await commandAndWait({ action: 'SELECT_MODEL', tabId: tab.tabId, model: o.siteModel }, 'SELECT_MODEL_RESULT', tab.tabId, 35000);
    tabOwner.model = o.siteModel;
    await waitTabReady(o.readyTimeoutMs);
  }

  const fresh = binding.lastMessageIndex === 0 && o.freshPrompt;
  const body = fresh ? o.freshPrompt(messages) : deltaToPrompt(computeDelta(messages, binding.lastMessageIndex));
  const prompt = [body].concat(o.notes || []).filter(Boolean).join('\n\n');
  if (!prompt) return { content: null, reason: 'empty-delta' };
  const text = await sendPromptAndWait(prompt, o.captureTimeoutMs || 300000, o.signal);
  // After compaction opencode rewrites the history, so this chat is finished with.
  if (o.ephemeral) binding.needsFresh = true;
  else mapper.updateSession(binding, messages);
  return { content: text, reason: 'captured' };
}

// ---------- request identity and retry dedup (F-122) ----------
const requests = new Map(); // key -> { state, promise, result, error, at }

function runBrowserTurnDeduped(messages, binding, providerId, opts) {
  const key = String(binding.sessionId) + ':' + hashMessages(messages);
  const existing = requests.get(key);
  if (existing) {
    if (existing.state === 'completed') return Promise.resolve(existing.result);
    if (existing.state !== 'failed') return existing.promise; // re-attach, never re-submit
    if (Date.now() - existing.at < FAILED_TTL_MS) return Promise.reject(new Error(existing.error));
  }
  const entry = { state: 'submitted', promise: null, result: null, error: null, at: 0 };
  requests.set(key, entry);
  if (requests.size > MAX_REQUESTS) requests.delete(requests.keys().next().value);
  entry.promise = withTabLock(() => runBrowserTurn(messages, binding, providerId, opts)).then(
    (r) => { entry.state = 'completed'; entry.result = r; return r; },
    (e) => { entry.state = 'failed'; entry.error = String((e && e.message) || e); entry.at = Date.now(); throw e; }
  );
  return entry.promise;
}

// ---------- HTTP ----------
const estimateTokens = (value) => Math.ceil(String(value || '').length / 3.8);

function register(app, deps) {
  const providers = (deps && deps.providers) || [];

  app.get('/v1/models', async () => buildModelList(providers));

  // opencode re-sends the whole history every step: the default 1 MB is too small.
  app.post('/v1/chat/completions', { bodyLimit: 20 * 1024 * 1024 }, async (request, reply) => {
    const body = request.body || {};
    const messages = body.messages;
    if (!Array.isArray(messages) || messages.length === 0) {
      return reply.code(400).send({ error: { message: 'messages must be a non-empty array.', type: 'invalid_request_error' } });
    }
    const created = Math.floor(Date.now() / 1000);
    const model = String(body.model || 'prometheus');
    const id = 'chatcmpl-prometheus-' + created + '-' + (++reqSeq);

    let binding;
    try {
      const header = request.headers['x-prometheus-session'] || request.headers['x-opencode-session'] || null;
      binding = mapper.getOrCreateSession(header, messages);
    } catch (e) {
      return reply.code(409).send({ error: { message: e.message, type: 'session_error' } });
    }
    const sid = binding.sessionId;
    reply.header('x-prometheus-session-id', sid);

    // Usage drives opencode's automatic compaction, so report an estimate.
    const usage = (out) => {
      const prompt = estimateTokens(JSON.stringify(messages));
      const completion = estimateTokens(out);
      return { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion };
    };
    const streaming = body.stream === true;
    let keepalive = null;
    const abort = new AbortController();
    const openStream = () => {
      reply.hijack();
      reply.raw.writeHead(200, {
        'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', 'Connection': 'keep-alive',
        'x-prometheus-session-id': sid
      });
    };
    const chunk = (delta, finish, extra) => 'data: ' + JSON.stringify(Object.assign({
      id, object: 'chat.completion.chunk', created, model,
      choices: [{ index: 0, delta, finish_reason: finish }]
    }, extra || {})) + '\n\n';

    const respond = (content, call) => {
      const finish = call ? 'tool_calls' : 'stop';
      const toolCalls = call ? [{ id: call.id, type: 'function', function: { name: call.name, arguments: JSON.stringify(call.args) } }] : null;
      if (!streaming) {
        const message = { role: 'assistant', content };
        if (toolCalls) message.tool_calls = toolCalls;
        return { id, object: 'chat.completion', created, model, choices: [{ index: 0, message, finish_reason: finish }], usage: usage(content) };
      }
      if (!keepalive) openStream();
      else clearInterval(keepalive);
      const delta = { role: 'assistant', content };
      if (toolCalls) delta.tool_calls = toolCalls.map((t) => Object.assign({ index: 0 }, t));
      reply.raw.write(chunk(delta, null));
      reply.raw.write(chunk({}, finish, { usage: usage(content) }));
      reply.raw.write('data: [DONE]\n\n');
      reply.raw.end();
    };

    // Browser transport is opt-in (MIG-D12).
    if (String(request.headers['x-prometheus-transport'] || '').toLowerCase() !== 'browser') {
      return respond('Prometheus facade skeleton reply (browser transport not requested). Send the header X-Prometheus-Transport: browser to drive a real AI tab.');
    }

    const kind = String(request.headers['x-prometheus-kind'] || '').toLowerCase();
    const compaction = kind === 'compaction';
    const aux = !compaction && (kind ? kind !== 'primary' : (Array.isArray(body.tools) && body.tools.length === 0));
    console.log('[v1-facade] kind=' + (kind || 'absent') + ' messages=' + messages.length + ' model=' + model + ' project=' + projectName(request.headers));
    if (aux) return respond('Auxiliary request (title/summary) — not sent to the coding tab.');

    const step = compaction ? null : cursor.step(sid, messages);
    if (step && step.type === 'call') return respond(null, step.call);
    if (compaction) cursor.clear(sid);

    let { providerId, siteModel } = parseProviderFromModel(model);
    if (!providers.some(p => p.id === providerId)) {
      const parts = String(model).split('/');
      const at = parts.findIndex(seg => providers.some(p => p.id === seg));
      if (at !== -1) { providerId = parts[at]; siteModel = parts.slice(at + 1).join('/'); }
    }

    if (streaming) {
      // Headers now, so a long capture or a queued turn cannot hit a header timeout.
      openStream();
      reply.raw.write(': accepted\n\n');
      keepalive = setInterval(() => reply.raw.write(': keepalive\n\n'), 15000);
    }
    reply.raw.on('close', () => { if (!reply.raw.writableEnded) abort.abort(); });

    try {
      const notes = [].concat(binding.pendingNotes || [], step ? step.notes : []);
      binding.pendingNotes = [];
      const turn = await runBrowserTurnDeduped(messages, binding, providerId, {
        readyTimeoutMs: 30000, captureTimeoutMs: 870000, signal: abort.signal,
        siteModel, notes, ephemeral: compaction, project: projectName(request.headers), freshPrompt: (m) => buildFreshPrompt(m)
      });
      if (turn.content === null) return respond('(Nothing new to send: this request repeats the conversation already in the AI tab.)');
      if (compaction) return respond(turn.content);
      const names = (body.tools || []).map((t) => t && t.function && t.function.name).filter(Boolean);
      const plan = planTurn(turn.content, names);
      const first = cursor.start(sid, plan, messages);
      if (!first) binding.pendingNotes = plan.notes;
      return respond(plan.content, first && first.call);
    } catch (e) {
      const msg = String((e && e.message) || e);
      console.log('[v1-facade] browser turn failed: ' + msg);
      const error = { message: msg, type: 'transport_error' };
      if (!streaming) return reply.code(502).send({ error });
      clearInterval(keepalive);
      if (!reply.raw.writableEnded && !reply.raw.destroyed) reply.raw.end('data: ' + JSON.stringify({ error }) + '\n\n');
    }
  });
}

module.exports = { register, buildModelList, attachDriver, onDriverEvent, ensureProvider, sendPromptAndWait, runBrowserTurn, runBrowserTurnDeduped };