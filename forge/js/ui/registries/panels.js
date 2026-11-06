// Panel Registry - manages collapsible panels (left, center, right)
// Used by the UI to register/unregister panels dynamically.

export class PanelRegistry {
  constructor() {
    this.panels = new Map();
  }

  register(id, config) {
    // config: { element, position: 'left'|'center'|'right', collapsible: bool, component?: string }
    this.panels.set(id, config);
    console.log('[PanelRegistry] Registered:', id);
  }

  unregister(id) {
    this.panels.delete(id);
    console.log('[PanelRegistry] Unregistered:', id);
  }

  get(id) {
    return this.panels.get(id);
  }

  getAll() {
    return Array.from(this.panels.entries());
  }

  getByPosition(position) {
    return Array.from(this.panels.entries())
      .filter(([id, config]) => config.position === position);
  }
}

// Singleton instance
export const panelRegistry = new PanelRegistry();