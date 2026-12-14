// forge/js/core/project.js — the one place that knows where the project lives.
import { workspaceStore } from './store.js';
import { getGlobalData } from './state.js';
export const getProjectPath = () => String(workspaceStore.get().projectPath || '').trim();
export const getProjectName = () => getGlobalData().currentProject || 'Default';