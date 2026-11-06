// Tab Registry - manages tabs for agents, surfaces, and workspaces
// Supports multi-agent architecture and future surface viewers.

export class TabRegistry {
  constructor() {
    this.tabs = new Map();
    this.activeTabId = null;
    this.listeners = new Set();
  }

  register(id, config) {
    // config: { label, icon, content, type: 'agent'|'surface'|'workspace', agentId?, provider? }
    this.tabs.set(id, config);
    console.log('[TabRegistry] Registered:', id);
    this.notifyListeners();
  }

  unregister(id) {
    this.tabs.delete(id);
    if (this.activeTabId === id) {
      this.activeTabId = null;
    }
    console.log('[TabRegistry] Unregistered:', id);
    this.notifyListeners();
  }

  activate(id) {
    if (!this.tabs.has(id)) {
      console.warn('[TabRegistry] Tab not found:', id);
      return false;
    }
    this.activeTabId = id;
    console.log('[TabRegistry] Activated:', id);
    this.notifyListeners();
    return true;
  }

  getActiveTab() {
    return this.tabs.get(this.activeTabId);
  }

  getAgentTabs() {
    return Array.from(this.tabs.entries())
      .filter(([id, config]) => config.type === 'agent');
  }

  getSurfaceTabs(agentId = null) {
    return Array.from(this.tabs.entries())
      .filter(([id, config]) => {
        if (config.type !== 'surface') return false;
        if (agentId && config.agentId !== agentId) return false;
        return true;
      });
  }

  get(id) {
    return this.tabs.get(id);
  }

  getAll() {
    return Array.from(this.tabs.entries());
  }

  // Listener system for reactive updates
  subscribe(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener); // unsubscribe function
  }

  notifyListeners() {
    this.listeners.forEach(listener => {
      try {
        listener(this);
      } catch (e) {
        console.error('[TabRegistry] Listener error:', e);
      }
    });
  }
}

// Singleton instance
export const tabRegistry = new TabRegistry();