// forge/js/core/store.js
import { map, listenKeys } from 'nanostores';
import { setMany, getMany, delMany, clear } from 'idb-keyval';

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
    const unsubscribe = listenKeys(workspaceStore, [storeKey], (state) => {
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
const idbKey = (projectName, field) => `${IDB_PREFIX}${projectName}-${field}`;

export async function saveLargeFieldsToIDB(projectName, state) {
    try {
        await setMany(LARGE_FIELDS.map(f => [idbKey(projectName, f), state[f] || '']));
    } catch (e) {
        console.warn('IDB save failed:', e);
    }
}

export async function loadLargeFieldsFromIDB(projectName, state) {
    try {
        const values = await getMany(LARGE_FIELDS.map(f => idbKey(projectName, f)));
        // IDB is authoritative once it has a value (even an empty one).
        // Before the first save it is undefined, so legacy data is kept.
        LARGE_FIELDS.forEach((f, i) => { if (typeof values[i] === 'string') state[f] = values[i]; });
    } catch (e) {
        console.warn('IDB load failed:', e);
    }
    return state;
}

export const CHAT_HISTORY_IDB_KEY = (projectName) => `${IDB_PREFIX}${projectName}-chatHistory`;

export async function saveChatHistoryToIDB(projectName, history) {
    try {
        let h = Array.isArray(history) ? history : [];
        if (h.length > 300) h = h.slice(-300);
        // Full prompts are huge. Keep them only for the last 12 messages.
        const keepFrom = Math.max(0, h.length - 12);
        h = h.map((m, i) => (i < keepFrom && m.fullPrompt) ? { ...m, fullPrompt: '' } : m);
        await setMany([[CHAT_HISTORY_IDB_KEY(projectName), h]]);
    } catch (e) {
        console.warn('IDB chat history save failed:', e);
    }
}

export async function loadChatHistoryFromIDB(projectName) {
    try {
        const values = await getMany([CHAT_HISTORY_IDB_KEY(projectName)]);
        return Array.isArray(values[0]) ? values[0] : [];
    } catch (e) {
        console.warn('IDB chat history load failed:', e);
        return [];
    }
}

export async function deleteLargeFieldsFromIDB(projectName) {
    try { 
        await delMany([
            ...LARGE_FIELDS.map(f => idbKey(projectName, f)),
            CHAT_HISTORY_IDB_KEY(projectName)
        ]); 
    }
    catch (e) { console.warn('IDB delete failed:', e); }
}

// idb-keyval's default store is used only by Prometheus (folder handles use their own DB).
export async function clearAllLargeFieldsIDB() {
    try { await clear(); } catch (e) { console.warn('IDB clear failed:', e); }
}

// Rename: copy the big fields and the chat history to the new name, then remove the old keys.
export async function renameProjectInIDB(oldName, newName) {
    try {
        const fields = [...LARGE_FIELDS, 'chatHistory'];
        const oldKeys = fields.map(f => idbKey(oldName, f));
        const values = await getMany(oldKeys);
        const pairs = [];
        fields.forEach((f, i) => { if (values[i] !== undefined) pairs.push([idbKey(newName, f), values[i]]); });
        if (pairs.length) await setMany(pairs);
        await delMany(oldKeys);
        return true;
    } catch (e) {
        console.warn('IDB rename failed:', e);
        return false;
    }
}

// Expose to window for console debugging
window.workspaceStore = workspaceStore;