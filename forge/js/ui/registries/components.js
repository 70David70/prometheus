// Component Registry - manages UI components (ChatPanel, TerminalPanel, etc.)
// Components are factories that return { render, destroy } functions.

export class ComponentRegistry {
  constructor() {
    this.components = new Map();
  }

  register(id, factory) {
    // factory: (container) => { render, destroy }
    this.components.set(id, factory);
    console.log('[ComponentRegistry] Registered:', id);
  }

  unregister(id) {
    this.components.delete(id);
    console.log('[ComponentRegistry] Unregistered:', id);
  }

  render(id, container, props = {}) {
    const factory = this.components.get(id);
    if (!factory) {
      console.warn('[ComponentRegistry] Component not found:', id);
      return null;
    }
    const component = factory(container, props);
    if (component && typeof component.render === 'function') {
      component.render();
    }
    return component;
  }

  get(id) {
    return this.components.get(id);
  }

  getAll() {
    return Array.from(this.components.keys());
  }
}

// Singleton instance
export const componentRegistry = new ComponentRegistry();