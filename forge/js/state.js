// forge/js/state.js
// Workspace state: defaults, persistence keys, load/save, project switching, migration.
// NOTE: the storage key names below are legacy Qwen/Cockpit identifiers and must NOT be
// renamed without a migration plan — existing browser workspace data lives under them.

import { $, toast } from './dom.js';

export const stateFields = [
  "project", "decisions", "gotchas", "manifest",
  "task", "constraints", "currentCode", "errorLog",
  "sessionLog", "aiResponse", "template", "projectPath"
];

const STORAGE_KEY = "qwen-prompt-cockpit-v1";
const GLOBAL_STORAGE_KEY = "qwen-prompt-cockpit-global-v1";

export const defaultProjectState = {
  project: "", decisions: "", gotchas: "", manifest: "",
  task: "", constraints: "", currentCode: "", errorLog: "",
  sessionLog: "", aiResponse: "", template: "agent_start", projectPath: ""
};

// Single source of truth for workspace data.
// Accessed through getters/setters so ES module bindings stay live.
let globalData = { currentProject: "Default", projects: {} };

export function getGlobalData() { return globalData; }
export function setGlobalData(data) { globalData = data; }

export function saveGlobal(data) {
  try { localStorage.setItem(GLOBAL_STORAGE_KEY, JSON.stringify(data)); } catch (e) {}
}

export function clearAllData() {
  try {
    localStorage.removeItem(GLOBAL_STORAGE_KEY);
    localStorage.removeItem(STORAGE_KEY);
  } catch (e) {}
}

export function migrateAndLoadGlobal() {
  try {
    const rawGlobal = localStorage.getItem(GLOBAL_STORAGE_KEY);
    if (rawGlobal) {
      const parsed = JSON.parse(rawGlobal);
      if (parsed.projects && parsed.currentProject) return parsed;
    }
  } catch (e) {}

  let oldState = {};
  try {
    const rawOld = localStorage.getItem(STORAGE_KEY);
    if (rawOld) {
      oldState = JSON.parse(rawOld);
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch (e) {}

  return {
    currentProject: "Default",
    projects: { "Default": { ...defaultProjectState, ...oldState } }
  };
}

export function getCurrentState() {
  return globalData.projects[globalData.currentProject] || { ...defaultProjectState };
}

export function updateCurrentStateFromUI() {
  const state = {};
  for (const id of stateFields) {
    const el = $(id);
    state[id] = el ? el.value : "";
  }
  globalData.projects[globalData.currentProject] = state;
}

export function loadCurrentStateToUI() {
  const state = getCurrentState();
  for (const id of stateFields) {
    const el = $(id);
    if (el && state[id] !== undefined) el.value = state[id];
  }
  renderProjectSelect();
}

export function scheduleSave() {
  updateCurrentStateFromUI();
  saveGlobal(globalData);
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

export function switchProject(projectName) {
  updateCurrentStateFromUI();
  globalData.currentProject = projectName;
  loadCurrentStateToUI();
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