// plugins/mcp-filesystem/server.js
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");

module.exports = {
    init: async (app, registry, config) => {
        const allowedDir = config.allowedDir || process.cwd();
        console.log(`[MCP Filesystem] Starting MCP server for directory: ${allowedDir}`);

        // 1. Configure the transport to spawn the official MCP Filesystem server
        // We use 'npx -y' to ensure it downloads and runs the latest version without prompting
        const transport = new StdioClientTransport({
            command: "npx",
            args: ["-y", "@modelcontextprotocol/server-filesystem", allowedDir],
        });

        const client = new Client({
            name: "prometheus-mcp-client",
            version: "1.0.0",
        }, {
            capabilities: {}
        });

        try {
            // 2. Connect to the MCP server (spawns the child process)
            await client.connect(transport);
            console.log(`[MCP Filesystem] Connected to MCP server.`);
            
            // 3. Fetch available tools from the MCP server
            const mcpToolsResult = await client.listTools();
            const mcpTools = mcpToolsResult.tools || [];
            
            // 4. Dynamically register each MCP tool into the Prometheus Capability Registry
            for (const tool of mcpTools) {
                registry.registerTool('mcp-filesystem', {
                    name: tool.name,
                    description: `[MCP Filesystem] ${tool.description || ''}`,
                    parameters: tool.inputSchema || { type: 'object', properties: {} }
                }, async (args) => {
                    // 5. Forward the execution request to the MCP server
                    const result = await client.callTool({
                        name: tool.name,
                        arguments: args
                    });
                    
                    // MCP returns content as an array of {type: 'text', text: '...'}
                    if (result.isError) {
                        throw new Error(result.content.map(c => c.text).join('\n'));
                    }
                    return result.content.map(c => c.text).join('\n');
                });
            }
            console.log(`[MCP Filesystem] Successfully registered ${mcpTools.length} tools.`);
        } catch (e) {
            console.error(`[MCP Filesystem] Failed to initialize:`, e);
            // Don't crash the bridge if the MCP server fails to start
        }
    }
};