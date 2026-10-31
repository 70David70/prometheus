// forge/js/store.js
import { map } from 'nanostores';
import { get as idbGet, set as idbSet } from 'idb-keyval';

// 1. The Reactive Store (Single source of truth for UI-bound workspace fields)
export const workspaceStore = map({
    project: '',
    decisions: '',
    gotchas: '',
    manifest: '',
    philosophy: '',
    projectPath: '',
    task: '',
    constraints: '',
    currentCode: '',
    errorLog: '',
    sessionLog: 'Starting new agent loop.',
    aiResponse: '',
    template: 'agent_start'
});

// Helper: Inline auto-grow to avoid circular dependencies with dom.js
function autoGrow(el) {
    if (!el || el.tagName !== 'TEXTAREA') return;
    el.style.height = 'auto';
    el.style.height = el.scrollHeight + 'px';
}

// 2. Two-Way DOM Binding
export function bindElement(elementId, storeKey) {
    const el = document.getElementById(elementId);
    if (!el) return () => {};

    // DOM -> Store (User typing/changing)
    el.addEventListener('input', () => {
        workspaceStore.setKey(storeKey, el.value);
    });
    // Handle <select> changes
    el.addEventListener('change', () => {
        workspaceStore.setKey(storeKey, el.value);
    });

        // Store -> DOM (Programmatic updates from AI/Loop)
    const unsubscribe = workspaceStore.listen((state) => {
        const newValue = state[storeKey] || '';
        if (el.value !== newValue) {
            el.value = newValue;
            autoGrow(el);
        }
    });

    // Initial sync
    el.value = workspaceStore.get()[storeKey] || '';
    autoGrow(el);

    return unsubscribe;
}

// 3. IndexedDB Persistence for Large Fields (Prevents localStorage bloat)
const LARGE_FIELDS = ['aiResponse', 'sessionLog', 'currentCode'];
const IDB_PREFIX = 'prometheus-idb-';

export async function saveLargeFieldsToIDB(projectName, state) {
    try {
        for (const field of LARGE_FIELDS) {
            await idbSet(`${IDB_PREFIX}${projectName}-${field}`, state[field] || '');
        }
    } catch (e) {
        console.warn('IDB save failed:', e);
    }
}

export async function loadLargeFieldsFromIDB(projectName, state) {
    try {
        for (const field of LARGE_FIELDS) {
            const idbVal = await idbGet(`${IDB_PREFIX}${projectName}-${field}`);
            // IDB is authoritative once it has a value (even an empty one).
            // Before the first save it is undefined, so legacy data is kept.
            if (typeof idbVal === 'string') {
                state[field] = idbVal;
            }
        }
    } catch (e) {
        console.warn('IDB load failed:', e);
    }
    return state;
}

// Expose to window for console debugging
window.workspaceStore = workspaceStore;