// forge/js/state.js
// Workspace state: defaults, persistence keys, load/save, project switching, migration.
// NOTE: the storage key names below are legacy Qwen/Cockpit identifiers and must NOT be
// renamed without a migration plan — existing browser workspace data lives under them.

import { $, toast } from './dom.js';
import { workspaceStore, loadLargeFieldsFromIDB, saveLargeFieldsToIDB } from './store.js';

export const stateFields = [
  "project", "decisions", "gotchas", "manifest",
  "task", "constraints", "currentCode", "errorLog",
  "sessionLog", "aiResponse", "template", "projectPath",
  "philosophy"
];

const STORAGE_KEY = "qwen-prompt-cockpit-v1";
const GLOBAL_STORAGE_KEY = "qwen-prompt-cockpit-global-v1";

export const defaultProjectState = {
  project: "", decisions: "", gotchas: "", manifest: "",
  task: "", constraints: "", currentCode: "", errorLog: "",
  sessionLog: "", aiResponse: "", template: "agent_start", projectPath: "",
  philosophy: "",
  lastAgentState: ""
};

// Single source of truth for workspace data.
// Accessed through getters/setters so ES module bindings stay live.
let globalData = { currentProject: "Default", projects: {} };
let saveTimer = null;

function flushScheduledSave() {
    if (saveTimer === null) return;

    clearTimeout(saveTimer);
    saveTimer = null;
    saveGlobal(globalData);
}

if (typeof window !== "undefined") {
    window.addEventListener("pagehide", flushScheduledSave);
}

export function getGlobalData() { return globalData; }
export function setGlobalData(data) { globalData = data; }

// Create a sanitized copy of globalData for localStorage (strips large fields to prevent quota exhaustion)
function createLocalStoragePayload(data) {
    const lsData = { ...data, projects: { ...data.projects } };
    const LARGE_FIELDS = ['aiResponse', 'sessionLog', 'currentCode'];
    
    for (const name of Object.keys(lsData.projects)) {
      const proj = { ...lsData.projects[name] };
      for (const field of LARGE_FIELDS) {
        if (proj[field] && typeof proj[field] === 'string' && proj[field].length > 1000) {
          proj[field] = ''; // IDB is the authoritative source for large fields
        }
      }
      lsData.projects[name] = proj;
    }
    return lsData;
}

export function saveGlobal(data) {
  try {
    const lsData = createLocalStoragePayload(data);
    localStorage.setItem(GLOBAL_STORAGE_KEY, JSON.stringify(lsData));
  } catch (e) {
      console.error(
          "Prometheus failed to save workspace state. Storage may be full or unavailable.",
          e
      );
  }
}

export function clearAllData() {
  try {
    localStorage.removeItem(GLOBAL_STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY);
  } catch (e) {}
}

export async function migrateAndLoadGlobal() {
  let parsed = null;
  try {
    const rawGlobal = localStorage.getItem(GLOBAL_STORAGE_KEY);
    if (rawGlobal) {
      const temp = JSON.parse(rawGlobal);
      if (
        temp.projects &&
        typeof temp.projects === "object" &&
        !Array.isArray(temp.projects) &&
        Object.keys(temp.projects).length > 0
      ) {
        parsed = temp;
      }
    }
  } catch (e) {}

  if (!parsed) {
      parsed = {
          currentProject: "Default",
          projects: { "Default": { ...defaultProjectState } }
      };
  }

  let changed = false;

  // Fix missing current project pointer
  const projectNames = Object.keys(parsed.projects);
  if (!parsed.currentProject || !parsed.projects[parsed.currentProject]) {
      parsed.currentProject = projectNames[0] || "Default";
      if (!parsed.projects["Default"]) parsed.projects["Default"] = { ...defaultProjectState };
      changed = true;
  }

  // Migrate legacy single-workspace storage
  try {
    const rawOld = localStorage.getItem(STORAGE_KEY);
    if (rawOld) {
      const oldState = JSON.parse(rawOld);
      parsed.projects["Default"] = { ...defaultProjectState, ...parsed.projects["Default"], ...oldState };
      localStorage.removeItem(STORAGE_KEY);
      changed = true;
    }
  } catch (e) {}

  // NEW: Migrate large fields from localStorage to IDB to clean up the payload
  const LARGE_FIELDS = ['aiResponse', 'sessionLog', 'currentCode'];
  for (const [name, proj] of Object.entries(parsed.projects)) {
      for (const field of LARGE_FIELDS) {
          if (proj[field] && typeof proj[field] === 'string' && proj[field].length > 1000) {
              await saveLargeFieldsToIDB(name, proj);
              proj[field] = '';
              changed = true;
          }
      }
  }

  if (changed) saveGlobal(parsed);

  return parsed;
}

export function getCurrentState() {
    // THE MAGIC: No more updateCurrentStateFromUI()!
    // We read directly from the reactive store, guaranteeing 100% fresh data.
    const state = { ...globalData.projects[globalData.currentProject] };
    Object.assign(state, workspaceStore.get());
    return state;
}

export function updateCurrentStateFromUI() {
    // DEPRECATED: The reactive store handles this automatically now.
    // Kept as a no-op so existing plugins or loop calls don't crash.
}

export async function loadCurrentStateToUI() {
    const currentName = globalData.currentProject;
    const state = globalData.projects[currentName] || defaultProjectState;
    
    // Ensure large fields are hydrated from IDB before pushing to UI
    await loadLargeFieldsFromIDB(currentName, state);

    // Push the state into the reactive store. 
    // The store's listeners will automatically update the DOM textareas.
    workspaceStore.set({
        project: state.project || '',
        decisions: state.decisions || '',
        gotchas: state.gotchas || '',
        manifest: state.manifest || '',
        philosophy: state.philosophy || '',
        task: state.task || '',
        constraints: state.constraints || '',
        currentCode: state.currentCode || '',
        errorLog: state.errorLog || '',
        sessionLog: state.sessionLog || '',
        aiResponse: state.aiResponse || '',
        template: state.template || 'agent_start'
    });
}

export function scheduleSave() {
    if (saveTimer !== null) {
        clearTimeout(saveTimer);
    }

    saveTimer = setTimeout(async () => {
        saveTimer = null;
        const state = getCurrentState();
        // Offload large fields to IndexedDB
        await saveLargeFieldsToIDB(globalData.currentProject, state);
        // Save the rest to localStorage
        saveGlobal(globalData);
    }, 500); // 500ms debounce
}

function renderProjectSelect() {
  const select = $("projectSelect");
  if (!select) return;
  select.innerHTML = "";
  Object.keys(globalData.projects).sort().forEach(name => {
    const option = document.createElement("option");
    option.value = name;
    option.textContent = name;
    if (name === globalData.currentProject) option.selected = true;
    select.appendChild(option);
  });
}

export async function switchProject(name) {
    if (!globalData.projects[name]) return;
    globalData.currentProject = name;
    
    // Load large fields from IndexedDB before updating the UI
    await loadLargeFieldsFromIDB(name, globalData.projects[name]);
    
    loadCurrentStateToUI();
    saveGlobal(globalData);
    // Dispatch event for main.js to update workspace dropdown
    window.dispatchEvent(new CustomEvent('project-switched', { detail: name }));
}

export function updateLastAgentState(stateJson) {
  const state = getCurrentState();
  state.lastAgentState = stateJson || "";
  saveGlobal(globalData);
}

export function loadStarter() {
  const starter = {
    project: "Project: My 2D game\nEngine: Godot 4.3\nLanguage: GDScript",
    decisions: "- Use GDScript only.\n- JSON for item data.",
    gotchas: "- Do not use Unity APIs.\n- Do not assume Godot 3 syntax.",
    manifest: "- scenes/main.tscn — main scene",
    task: "Create a simple inventory data model.",
    constraints: "Pure GDScript. Testable without editor.",
    currentCode: "",
    errorLog: "",
    sessionLog: "Starting new agent loop.",
    aiResponse: "",
    template: "agent_start"
  };

  globalData.projects[globalData.currentProject] = { ...defaultProjectState, ...starter };
  loadCurrentStateToUI();
  scheduleSave();
  toast("Starter loaded");
}

// Sync Store -> globalData in memory
workspaceStore.listen((newState) => {
    if (!globalData.projects || !globalData.projects[globalData.currentProject]) return;
    
    // SAFETY: Only merge known workspace fields, never overwrite the projects object itself
    const safeState = { ...newState };
    delete safeState.projects; // Prevent accidental overwrite
    delete safeState.currentProject;
    
    Object.assign(globalData.projects[globalData.currentProject], safeState);
});