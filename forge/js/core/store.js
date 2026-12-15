// forge/js/core/store.js
import { map, listenKeys } from 'nanostores';
import { setMany, getMany, delMany, clear } from 'idb-keyval';
import { getActiveChatId, chatIdsOf, dropProjectChats, renameProjectChats, touchChatFromHistory } from './chats.js';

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

// The chat with id "main" owns the original key, so transcripts from before chats existed need no migration.
export const chatHistoryKey = (projectName, chatId) =>
    `${IDB_PREFIX}${projectName}-chatHistory` + (chatId && chatId !== 'main' ? '-' + chatId : '');
export const CHAT_HISTORY_IDB_KEY = (projectName, chatId = getActiveChatId(projectName)) => chatHistoryKey(projectName, chatId);

export async function saveChatHistoryToIDB(projectName, history, chatId = getActiveChatId(projectName)) {
    const key = CHAT_HISTORY_IDB_KEY(projectName, chatId);   // resolved now: a later chat switch must not redirect this write
    try {
        let h = Array.isArray(history) ? history : [];
        if (h.length > 300) h = h.slice(-300);
        // Full prompts are huge. Keep them only for the last 12 messages.
        const keepFrom = Math.max(0, h.length - 12);
        h = h.map((m, i) => (i < keepFrom && m.fullPrompt) ? { ...m, fullPrompt: '' } : m);
        await setMany([[key, h]]);
        touchChatFromHistory(projectName, chatId, h);
    } catch (e) {
        console.warn('IDB chat history save failed:', e);
    }
}

export async function loadChatHistoryFromIDB(projectName, chatId = getActiveChatId(projectName)) {
    try {
        const values = await getMany([CHAT_HISTORY_IDB_KEY(projectName, chatId)]);
        return Array.isArray(values[0]) ? values[0] : [];
    } catch (e) {
        console.warn('IDB chat history load failed:', e);
        return [];
    }
}

export async function deleteChatHistoryFromIDB(projectName, chatId) {
    try { await delMany([chatHistoryKey(projectName, chatId)]); }
    catch (e) { console.warn('IDB chat delete failed:', e); }
}

export async function deleteLargeFieldsFromIDB(projectName) {
    try { 
        await delMany([
            ...LARGE_FIELDS.map(f => idbKey(projectName, f)),
            ...chatIdsOf(projectName).map(id => chatHistoryKey(projectName, id))
        ]); 
    }
    catch (e) { console.warn('IDB delete failed:', e); }
    dropProjectChats(projectName);
}

// idb-keyval's default store is used only by Prometheus (folder handles use their own DB).
export async function clearAllLargeFieldsIDB() {
    try { await clear(); } catch (e) { console.warn('IDB clear failed:', e); }
}

// Rename: copy the big fields and the chat history to the new name, then remove the old keys.
export async function renameProjectInIDB(oldName, newName) {
    try {
        const moves = [
            ...LARGE_FIELDS.map(f => [idbKey(oldName, f), idbKey(newName, f)]),
            ...chatIdsOf(oldName).map(id => [chatHistoryKey(oldName, id), chatHistoryKey(newName, id)])
        ];
        const values = await getMany(moves.map(m => m[0]));
        const pairs = [];
        moves.forEach((m, i) => { if (values[i] !== undefined) pairs.push([m[1], values[i]]); });
        if (pairs.length) await setMany(pairs);
        await delMany(moves.map(m => m[0]));
        renameProjectChats(oldName, newName);
        return true;
    } catch (e) {
        console.warn('IDB rename failed:', e);
        return false;
    }
}

// Expose to window for console debugging
window.workspaceStore = workspaceStore;