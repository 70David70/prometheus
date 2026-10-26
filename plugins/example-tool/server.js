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
                if (args.format === 'unix') {
                    return { time: Date.now() };
                }
                return { time: new Date().toISOString() };
            }
        );
        
        // Optionally register custom Fastify routes for the plugin's UI
        app.get('/plugin/example-tool/ping', async () => {
            return { status: 'pong from example-tool' };
        });
    }
};