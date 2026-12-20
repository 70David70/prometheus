// server/v1-facade.js
// OCM-02: OpenAI-compatible /v1 facade — an additive skeleton on the existing bridge.
// Auth is the existing default-deny preHandler hook in server.js (X-Bridge-Token).
// This module only adds routes; it never touches auth, token handling or the driver.
// OCM-03 wires the session mapper + chrome-driver; OCM-04 the parser->tool_calls
// translator and batch cursor. Until then /v1/chat/completions returns a plain
// scripted content response so opencode can prove the round-trip with zero AI.

'use strict';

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
    const content = 'Prometheus facade online (OCM-02 skeleton). Token auth and model discovery work. The browser transport arrives in OCM-03.';
    const id = 'chatcmpl-prometheus';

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

module.exports = { register, buildModelList };