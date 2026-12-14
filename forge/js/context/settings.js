// forge/js/context/settings.js  —  limits for what the AI sees. Edit in Settings -> AI context.
const KEY = 'prometheus-context';
export const CONTEXT_DEFAULTS = {
  delta: true,              // in a continuing chat, send only what changed
  refreshEvery: 8,          // resend everything every N prompts (0 = never); long chats forget the start
  promptBudget: 24000,      // max tokens per prompt
  mapBudget: 1800,          // tokens for the repo map
  logBudget: 3000,          // tokens of session log in a NEW chat
  toolResultTokens: 4500,   // max tokens per tool result in a report
  outputLines: 120,         // max lines of command output in a report
  readTotalChars: 48000,    // max characters loaded by read_files per request
  readFileLines: 300,       // files longer than this come back as an outline
  chatWindow: 64000,        // size of the AI site's chat window (for the warning)
  diagnostics: true,        // syntax-check files after they are written
  memoryCompactTokens: 8000, // session log size above which memory gets its own turn (else it rides the next prompt)
  hiddenTools: 'read_file,read_text_file,read_media_file,read_multiple_files,list_allowed_directories,list_directory_with_sizes,directory_tree,search_files'
};

let cur = null;
const subs = new Set();
export function getContextSettings() {
  if (!cur) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(KEY) || '{}') || {}; } catch (e) { }
    cur = { ...CONTEXT_DEFAULTS, ...saved };
  }
  return cur;
}
export function setContextSetting(k, v) {
  getContextSettings()[k] = v;
  try { localStorage.setItem(KEY, JSON.stringify(cur)); } catch (e) { }
  subs.forEach((f) => { try { f(); } catch (e) { } });
}
export function onContextSettings(f) { subs.add(f); return () => subs.delete(f); }