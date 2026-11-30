// plugins/mcp-filesystem/server.js
const fs = require("fs");
const { Client } = require("@modelcontextprotocol/sdk/client/index.js");
const { StdioClientTransport } = require("@modelcontextprotocol/sdk/client/stdio.js");

// plugin.json config: "allowedDirs": ["/abs/path/a", "/abs/path/b"]  (the old single "allowedDir" still works)
function resolveDirs(config) {
    const list = [];
    if (Array.isArray(config.allowedDirs)) list.push(...config.allowedDirs);
    if (config.allowedDir) list.push(config.allowedDir);
    const ok = [];
    for (const d of list) {
        if (typeof d !== "string" || !d.trim()) continue;
        if (!fs.existsSync(d)) { console.warn(`[MCP Filesystem] Skipping "${d}": folder does not exist (paths are case-sensitive).`); continue; }
        ok.push(d);
    }
    return Array.from(new Set(ok));
}

// MCP results can hold text, images or resources. Never print "undefined".
function textOf(result) {
    const parts = Array.isArray(result.content) ? result.content : [];
    const text = parts
        .map((c) => (c && c.type === "text") ? String(c.text) : (c && c.type ? `[${c.type} content not shown]` : ""))
        .filter(Boolean)
        .join("\n");
    if (text) return text;
    if (result.structuredContent !== undefined) return JSON.stringify(result.structuredContent);
    return "";
}

module.exports = {
    init: async (app, registry, config) => {
        const dirs = resolveDirs(config || {});
        if (!dirs.length) {
            console.error("[MCP Filesystem] Not started: no existing folder in config.allowedDirs / allowedDir. Edit plugins/mcp-filesystem/plugin.json.");
            return;
        }
        console.log(`[MCP Filesystem] Starting MCP server for: ${dirs.join(", ")}`);

        const transport = new StdioClientTransport({
            command: process.platform === 'win32' ? 'npx.cmd' : 'npx',
            args: ["-y", "@modelcontextprotocol/server-filesystem", ...dirs],
        });
        const client = new Client({ name: "prometheus-mcp-client", version: "1.0.0" }, { capabilities: {} });

        try {
            await client.connect(transport);
            console.log("[MCP Filesystem] Connected to MCP server.");

            // Best effort: stop the child process when the app exits.
            process.on("exit", () => { try { transport.close(); } catch (e) { } });

            const mcpTools = (await client.listTools()).tools || [];
            for (const tool of mcpTools) {
                registry.registerTool("mcp-filesystem", {
                    name: tool.name,
                    description: tool.description || "",
                    parameters: tool.inputSchema || { type: "object", properties: {} },
                    annotations: tool.annotations || {}
                }, async (args) => {
                    const result = await client.callTool({
                        name: tool.name,
                        arguments: (args && typeof args === "object") ? args : {}
                    });
                    if (result.isError) throw new Error(textOf(result) || "The MCP tool reported an error.");
                    return textOf(result);
                });
            }
            console.log(`[MCP Filesystem] Successfully registered ${mcpTools.length} tools.`);
        } catch (e) {
            console.error("[MCP Filesystem] Failed to initialize:", e);
        }
    }
};