// plugins/code-intel/server.js
const { buildTools } = require('./lib/tools');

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
        console.log(`[Code Intel] Registered ${tools.length} tools.`);
    }
};