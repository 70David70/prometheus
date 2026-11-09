// plugins/example-tool/server.js
module.exports = {
    init: (app, registry, config) => {
        // Register a tool that the AI can call
        registry.registerTool(
            'example-tool', 
            {
                name: 'get_system_time',
                description: 'Returns the current server time and timezone.',
                parameters: {
                    type: 'object',
                    properties: {
                        format: { 
                            type: 'string', 
                            enum: ['iso', 'unix'], 
                            description: 'Time format' 
                        }
                    }
                }
            },
            async (args) => {
                // AI output is untrusted: validate before use.
                const format = (args && args.format) || 'iso';
                if (format !== 'iso' && format !== 'unix') {
                    throw new Error("format must be 'iso' or 'unix'");
                }
                const timezone = Intl.DateTimeFormat().resolvedOptions().timeZone;
                return format === 'unix'
                    ? { time: Date.now(), timezone }
                    : { time: new Date().toISOString(), timezone };
            }
        );
        
        // Optionally register custom Fastify routes for the plugin's UI
        app.get('/plugin/example-tool/ping', async () => {
            return { status: 'pong from example-tool' };
        });
    }
};