// plugins/code-intel/server.js
const { buildTools } = require('./lib/tools');
const walk = require('./lib/walk');
module.exports = {
init: (app, registry, config) => {
const tools = buildTools(config || {});
for (const t of tools) {
registry.registerTool('code-intel', {
name: t.name,
description: t.description,
parameters: t.parameters,
annotations: { readOnlyHint: true }
}, t.handler);
}
// HTR-07b: one freshness rule. Any successful write or command may have changed
// the tree, so the walk cache must not serve a pre-write map (F-094).
app.addHook('onResponse', async (request, reply) => {
if (request.method !== 'POST' || reply.statusCode !== 200) return;
const url = request.url.split('?')[0];
if (url === '/write' || url === '/run') walk.invalidate();
});
console.log(`[Code Intel] Registered ${tools.length} tools.`);
}
};