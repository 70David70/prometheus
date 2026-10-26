// bridge-server/plugin-registry.js
// Central registry for AI tools, resources, and plugin capabilities.

class CapabilityRegistry {
    constructor() {
        this.plugins = new Map();      // pluginId -> manifest
        this.tools = new Map();        // toolName -> { pluginId, schema, handler }
        this.capabilities = new Map(); // capabilityString -> pluginId
    }

    registerPlugin(manifest) {
        this.plugins.set(manifest.id, manifest);
        
        // Register provided capabilities
        const provides = manifest.capabilities?.provides || [];
        for (const cap of provides) {
            this.capabilities.set(cap, manifest.id);
        }
    }

    /**
     * Registers an executable tool that the AI can call.
     * @param {string} pluginId 
     * @param {object} toolDef - { name, description, parameters (JSON Schema) }
     * @param {function} handler - async (args) => result
     */
    registerTool(pluginId, toolDef, handler) {
        if (!this.plugins.has(pluginId)) {
            throw new Error(`Cannot register tool for unregistered plugin: ${pluginId}`);
        }
        if (typeof handler !== 'function') {
            throw new Error(`Tool handler for ${toolDef.name} must be a function`);
        }
        
        this.tools.set(toolDef.name, {
            pluginId,
            schema: toolDef,
            handler
        });
        console.log(`[Registry] Registered tool: ${toolDef.name} (from ${pluginId})`);
    }

    async executeTool(toolName, args) {
        const tool = this.tools.get(toolName);
        if (!tool) throw new Error(`Tool not found: ${toolName}`);
        return await tool.handler(args || {});
    }

    getToolDefinitions() {
        const defs = [];
        for (const [name, tool] of this.tools.entries()) {
            defs.push({
                name,
                description: tool.schema.description || '',
                parameters: tool.schema.parameters || { type: 'object', properties: {} }
            });
        }
        return defs;
    }

    getLoadedPlugins() {
        return Array.from(this.plugins.values()).map(m => ({
            id: m.id,
            name: m.name,
            version: m.version,
            environments: Object.keys(m.environments || {})
        }));
    }
}

module.exports = { CapabilityRegistry };