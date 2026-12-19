// forge/js/core/prompts.js  —  thin facade. The real work is in forge/js/context/.
import { $ } from '../ui/dom.js';
import { getCurrentState } from './state.js';
import { buildContextPrompt, listTemplates } from '../context/index.js';

export const buildPrompt = buildContextPrompt;

export function populateTemplateSelect() {
  const select = $('template');
  select.innerHTML = '';
  const agentGroup = document.createElement('optgroup');
  agentGroup.label = '🤖 Agent Loop';
  const directGroup = document.createElement('optgroup');
  directGroup.label = '⚡ Direct Tasks';
  for (const t of listTemplates()) {
    const option = document.createElement('option');
    option.value = t.id;
    option.textContent = t.label;
    (t.id.startsWith('agent_') ? agentGroup : directGroup).appendChild(option);
  }
  select.appendChild(agentGroup);
  select.appendChild(directGroup);
  select.value = getCurrentState().template || 'agent_start';
}

// Put in front of the first prompt sent into a brand-new chat.
export function newChatNotice() {
  return [
    '=== NEW CHAT ===',
    'This is a NEW chat session. You have no memory of earlier conversations about this project.',
    'The project memory below was loaded from PROMETHEUS.md, and the SESSION LOG lists what has already been done. They are background only: do not redo finished work, and do only what the user message at the end asks.',
    '', ''
  ].join('\n');
}