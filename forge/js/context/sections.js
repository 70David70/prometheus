// forge/js/context/sections.js  —  the pieces a prompt is made of.
// registerSection({ id, build(ctx)|field|text, title?, cadence, priority, maxTokens, minTokens, trim, minGap, reminder })
//   cadence 'change' (default): not repeated in a continuing chat while unchanged.   'always': sent every time.
//   priority: higher number = trimmed first when the prompt is over budget (1 = never trimmed).
//   build may return a string or { title, text }.
import { repoMap, focusList, hasTool } from './retrieval.js';
import { firstSentence } from './budget.js';
import { logDelta, dropLatestIfDup } from './log.js';
import { stripGenerated } from '../core/prometheus-md.js';
import { getAdditionalDirs, getReadDirs } from '../core/permissions.js';
import { isMemoryDue } from './flags.js';
import { postRun, newJobId, bridgeSettings } from '../agent/bridge.js';
import { PROBE_VERSION, cacheValid, formatEnvironment, probeEnvironment } from './environment.js';

const registry = new Map();
export function registerSection(def) {
  if (!def || !def.id) throw new Error('registerSection needs an id');
  registry.set(def.id, { cadence: 'change', priority: 5, key: def.id, ...def });
}

// A template entry is a section id, { id, ...overrides }, { field, title }, { key, title, build }, or { text }.
export function resolveEntry(entry) {
  if (typeof entry === 'string') return registry.get(entry) || null;
  if (!entry) return null;
  if (entry.id) { const b = registry.get(entry.id); return b ? { ...b, ...entry } : null; }
  if (entry.field) return { cadence: 'change', priority: 4, maxTokens: 4000, minTokens: 200, ...entry, key: 'field:' + entry.field };
  if (entry.build && entry.key) return { cadence: 'change', priority: 4, ...entry };
  if (entry.text !== undefined) return { cadence: 'change', priority: 1, ...entry, key: 'text:' + String(entry.text).slice(0, 40) + String(entry.text).length };
  return null;
}

// ---------- static texts ----------
const ROLE = [
  'ROLE: You are my senior software engineer, game developer, and reverse engineer. You are careful, precise, and skeptical of your own assumptions.',
  'You have no direct access to my machine. Prometheus, a local harness, carries out the files, patches, commands and tools you output, and reports the results back to you. I approve actions and do any manual steps.'
].join('\n');

const RULES = [
  'OPERATING RULES:',
  '- You have no direct access to my machine, files, compiler, debugger, or browser. Only the reports I send back are evidence of what happened; never claim you ran or checked something yourself.',
  '- Do what the user message asks, and only that. The project memory and session log describe past work: they are background, never a task to start or resume on your own. A greeting or a question gets a short plain answer with no actions.',
  '- Work in the smallest possible verifiable step.',
  '- Do not invent APIs, file paths, engine behavior, or library functions.',
  '- If you are uncertain, mark the uncertain part as UNVERIFIED instead of guessing.',
  '- Look before you edit: use the REPO MAP, search_code, find_symbol and read_code to see the exact current text. Do not guess file contents. Line numbers in tool output are NOT part of the file.',
  '- Prefer complete files when the file is under about 200 lines.',
  '- For larger existing files, provide exact FILE / FIND / REPLACE blocks. FIND must match the file exactly ONCE: include 2-3 neighbouring lines so it is unique.',
  '- Include exact verification steps and expected output.',
  '- EXECUTION ENVIRONMENT: commands run unattended, with no human at the keyboard. A terminal may or may not be attached: isatty() can be true (PTY) or false (pipe) depending on the machine. NEVER exit with an error just because stdin/stdout is or is not a terminal, and never require a keypress to quit.',
  '- Programs that animate, loop forever, or wait for input are killed after the command timeout (default 120 seconds; the user can change it in Settings → Automation) and count as FAILED. Give such programs a bounded demo mode (for example --frames 60 or --seconds 3) that prints its output and exits 0, and use that mode in COMMANDS or run.',
  '- COMMAND ENVIRONMENT: commands run in a POSIX shell (bash). On Windows that is Git Bash — never cmd.exe or PowerShell. Only whitelisted programs run (node, npm, npx, git [only status, diff, log, branch, add, commit, rm, mv, checkout, stash, show, init, config; no global flags such as -C], python, ls, cat, grep, find, echo, mkdir, cp, mv, make, gcc, clang, java and similar). cmd, powershell, PowerShell cmdlets (Get-Date, Get-TimeZone, ...), py, and any program not on the whitelist are refused with "Not whitelisted" — do not try them; use POSIX commands or node -e. Use POSIX syntax: forward-slash paths and single quotes; there is no %VAR% expansion and no $() substitution (shell operators: see COMMANDS).',
  '- AUTOMATION: after every write Prometheus syntax-checks code files where it can and adds the result to the report. If a served page is open in the browser tools, writing any file under the served folder reloads that page and resets its in-page state (PROMETHEUS.md excluded); web_scenario waits for a pending reload. Do not assume page state survives a write. With the git-auto-commit plugin (on by default), written files are also auto-committed to the project repo (created if missing; messages start with "agent:"), so git status is normally clean and routine saves need no manual commit.'].join('\n');

const OUTPUT = [
  'AGENT OUTPUT FORMAT (mandatory):',
  "The headers are exactly the ten names listed below, STATUS through MACHINE BLOCK. The rules after the list are not headers: never write them as headers.",
  '1. STATUS: a hint, not the loop control. The harness continues automatically whenever your reply contains actions (files, patches, commands, tool_calls or read_files) and stops when it contains none. So: to keep working, output the next actions; to ask me a decision, output questions (NEED_INFO) with no actions; if stuck, BLOCKED. DONE means the GOAL above was achieved and verified — not that this reply had nothing to do. Answering a question, explaining the project or opening a page is NOT completion: answer it with READY and no actions. Never rely on the STATUS word to make the loop run.',
  '2. SUMMARY: one short paragraph.',
  '3. ASSUMPTIONS / UNVERIFIED: list uncertain APIs, paths, versions, or facts.',
  '4. PLAN STEP: the single smallest step you want executed now.',
   '5. FILES: if code changes are needed, output code blocks. Put the file path in the first comment line. Example: // FILE: scripts/player.gd. For formats without comments (JSON), put a line `FILE: path/to/file.json` directly before the code block. Paths are relative to the PROJECT ROOT, or ABSOLUTE paths inside a folder the user has allowed (Settings → Permissions). A code block with no file path will NOT be written. CRITICAL: Use these native blocks for ALL files inside the project root. Do NOT use registered filesystem tools (like write_file or edit_file) for project files; they are a fallback only when a native outside write is refused; if that happens, ask the user to allow the folder with /add-dir <folder>. For each change output EITHER a complete FILES block OR a FIND/REPLACE patch (item 6) — NEVER both for the same file in one reply: doubled writes waste turns, and a patch can fail because its FIND text was already replaced by the FILES write.',
  '6. FIND/REPLACE: if modifying an existing file, output a fenced code block labeled patch. Inside it use exactly:',
  '   FILE: path/to/file',
  '   FIND:',
  '   exact old text',
  '   REPLACE:',
  '   exact new text',
  '7. COMMANDS: if commands must be run, output each command in its own shell block. The first line must be: # COMMAND: short label. You can add (expect <code>) or (expect failure) for expected failures. You can also add (verify "substring") to ensure the command\'s stdout/stderr contains a specific success message. Example: # COMMAND: run tests (verify "ALL TESTS PASSED"). CRITICAL — COMMAND CHARACTER FILTER: the bridge scans the raw command text before the shell runs, so these are refused everywhere, INCLUDING inside quoted arguments: ; & ` < > and newline, plus $( and ||. That rules out &&, redirection and multi-line commands. A single | pipe is allowed only when every segment is a whitelisted program. This filter applies to COMMANDS shell text only; tool_calls arguments are JSON and are not shell-filtered. Workaround for complex logic: write a script file in a FILES block and run it with one simple command (for example node tools/build.js). CRITICAL: Each command runs in a new, stateless shell process. Do NOT use `cd` to change directories, as it will not persist to the next command. Always use paths relative to the project root.',
  '8. MANUAL ACTIONS: if I must click, configure, install, or observe something, list exact steps.',
  '9. VERIFICATION: how I know the step worked.',
  '10. MACHINE BLOCK: end with a fenced block named agent-state containing JSON with these keys: status, next_action, files, commands, questions, expected_verification, read_files, tool_calls, run.',
  '    - tool_calls: Use this array to invoke registered tools. Format: [{"name": "tool_name", "arguments": { ... }}].',
  '    - CRITICAL: If a registered tool exists for a task, use `tool_calls` INSTEAD of a shell command. Code-reading tools (search_code, find_symbol, read_code) are the way to look at code.',
'    - run: execute a binary the PROJECT built (a compiled .exe, a.out, or any executable inside the project or an allowed folder). Format: [{"argv": ["./build/game", "--frames", "60"], "workdir": ".", "timeoutMs": 8000, "expect": 0, "verify": "OK"}]. argv[0] is the binary path (relative to the project root or absolute); the rest are literal arguments — they NEVER pass through the shell character filter, so spaces, quotes and ; & < > are safe here. Use run instead of COMMANDS for project binaries; COMMANDS is for whitelisted programs (node, git, make, gcc...). A binary outside the project asks the user first; protected paths (.git, config, system dirs) are always refused.',
  'RULE (not a header) FILE AWARENESS: the REPO MAP (when present) lists files with their functions and classes. Do NOT ask for whole files. To look inside code, use tool_calls (search_code to find text, find_symbol to locate a definition, read_code for a line range or one function); they run automatically and the results come back in my next message. Or list entries in the read_files array: "path", "path:120-220" (line range) or "path#functionName". Always ask for the narrowest range that answers your question. Files longer than about 300 lines come back as an outline unless you give a range. When you only request files, set STATUS to READY and send no other actions in that response (they would not be run).',
  'RULE (not a header) AUTOMATED TESTING: When implementing complex logic, write a small test script (e.g. test.py or test.js) that verifies the feature. The script should exit with 0 on success and non-zero on failure. Run it with: `# COMMAND: run tests`. If it fails, I will return the test output for you to diagnose.',
  'RULE (not a header) ACTION JOURNAL: Prometheus records every file write, patch and notable command outcome automatically (install, test, build, lint, git state change, migration, or any failure). At the end of a task it writes an ACTIONS THIS TASK entry, and saves project memory only when files actually changed (inside your next reply, never as an extra step). Do not restate the command list or narrate bookkeeping; say what the result means.',
  'RULE (not a header) MEMORY CHECKPOINTS: This chat can be cut off at any time (rate limit, length limit). The project memory above is what the next chat starts from, so keep it current. In the first response AFTER my report confirms that a feature is finished, a bug is fixed, or a restructure is complete, also put a `memory` object in the MACHINE BLOCK: {"memory": {"project": "...", "manifest": "...", "decisions": "...", "gotchas": "...", "state": "..."}}. Include only the fields that changed, but each included field must be the COMPLETE new text (it replaces the old text). `state` must say what is done, what is in progress (for a large feature: which parts are finished and which remain), and the exact next step. Field limits: project 8 lines, manifest 40, decisions 30, gotchas 30, state 10; prune stale lines instead of only adding. Do NOT add memory after trivial steps, and never before the report confirms success. If a MEMORY DUE section appears in a prompt, include the memory object in your reply to that prompt as well as doing the new request.',
  '',
  'If STATUS is NEED_INFO, put each question on its own line under a QUESTIONS: header AND in the questions array of the machine block; ask only what you need. Use DONE only when the GOAL is achieved and verified: give final verification and no further actions. One executable step only.'
].join('\n');

registerSection({ id: 'role', text: ROLE, priority: 1 });
registerSection({ id: 'rules', text: RULES, priority: 1, reminder: 'Same OPERATING RULES as before: do only what the user message asks (memory and log are background, never a task), smallest verifiable step, no invented APIs, mark UNVERIFIED, FIND text must be unique. Commands run unattended in a POSIX shell (Git Bash on Windows — never cmd/powershell) under a program whitelist; cmd, powershell, cmdlets and unlisted programs are refused. No isatty() error-exits, no keypress-to-quit, bounded demo mode for animations.' });
registerSection({
  id: 'output', text: OUTPUT, priority: 1,
  reminder: 'FORMAT REMINDER: answer in the same AGENT OUTPUT FORMAT as before (STATUS, SUMMARY, ASSUMPTIONS / UNVERIFIED, PLAN STEP, FILES, FIND/REPLACE, COMMANDS, MANUAL ACTIONS, VERIFICATION, MACHINE BLOCK with status, next_action, files, commands, questions, expected_verification, read_files, tool_calls). One executable step only. For each file change use EITHER a FILES block OR a FIND/REPLACE patch, never both for the same file in one reply. Actions drive the loop, not the STATUS word. DONE only when the GOAL is achieved and verified; a plain answer is READY with no actions. Writes, patches and notable command outcomes are recorded automatically.'
});

// ---------- project memory (same titles as before) ----------
const MEMORY = [
  ['mem.root', 'projectPath', 'PROJECT ROOT (absolute path on my machine)'],
  ['mem.project', 'project', 'PROJECT BRIEF / CURRENT OBJECTIVE'],
  ['mem.manifest', 'manifest', 'ARCHITECTURE / IMPORTANT FILES / COMMANDS'],
  ['mem.decisions', 'decisions', 'DECISIONS / CONSTRAINTS / DO-NOTS'],
  ['mem.gotchas', 'gotchas', 'GOTCHAS / TESTING / VERIFICATION'],
  ['mem.state', 'philosophy', 'STATE / OPERATING PHILOSOPHY']
];
for (const [id, field, title] of MEMORY) {
  registerSection({
    id, title, priority: 4, maxTokens: 4000, minTokens: 300,
    build: (ctx) => {
      const v = String(ctx.state[field] || '').trim();
      // With a repo map, the generated directory listing in the manifest is redundant.
      return (field === 'manifest' && hasTool('repo_map')) ? stripGenerated(v).trim() : v;
    }
  });
}

// ---------- repo map ----------
registerSection({
  id: 'repoMap', title: 'REPO MAP (ranked by relevance; look inside with search_code / find_symbol / read_code)',
  priority: 7, trim: 'head', minTokens: 300, minGap: 4,
  maxTokens: (s) => Math.round(s.mapBudget * 1.3),
  deferNote: 'Repo map omitted this turn; call repo_map if you need a fresh one.',
  build: async (ctx) => {
    if (!ctx.cwd) return '';
    const q = [ctx.state.task, ctx.state.constraints].filter(Boolean).join(' ').slice(0, 600);
    const map = await repoMap({ cwd: ctx.cwd, query: q, focus: focusList(), maxTokens: ctx.settings.mapBudget, offline: ctx.offline });
    return /^0 files\b/.test(String(map || '').trim()) ? '' : map;   // an empty project has nothing to map
  }
});

// ---------- session log: only what is new in a continuing chat ----------
registerSection({
  id: 'sessionLog', cadence: 'always', priority: 9, trim: 'tail', minTokens: 200,
  maxTokens: (s) => s.logBudget,
  build: (ctx) => {
    const log = String(ctx.state.sessionLog || '').trim();
    if (!log) return '';
    const err = ctx.hasErrorLog ? ctx.state.errorLog : '';   // only dedupe when the report is in this prompt anyway
    const delta = ctx.full ? null : logDelta(log, ctx.chat.logSnapshot);
    if (delta !== null) {
      const t = dropLatestIfDup(delta, err);
      return t ? { title: 'SESSION LOG (new entries since your last reply)', text: t } : '';
    }
    const t = dropLatestIfDup(log, err);
    return t ? { title: ctx.templateId === 'compact' ? 'SESSION LOG TO COMPACT' : 'SESSION LOG (history of actions taken)', text: t } : '';
  }
});

// ---------- tools: compact signatures instead of full schemas ----------
const signature = (t) => {
  const p = t.parameters || {};
  const req = new Set(p.required || []);
  const args = Object.entries(p.properties || {}).filter(([k]) => k !== 'cwd').map(([k, v]) => {
    const type = Array.isArray(v.enum) ? v.enum.join('|') : (v.type || 'any');
    return k + (req.has(k) ? '' : '?') + ':' + type;
  });
  return t.name + '(' + args.join(', ') + ')';
};
registerSection({
  id: 'tools', priority: 6, minTokens: 200, maxTokens: 2500,
  build: (ctx) => {
    const hidden = String(ctx.settings.hiddenTools || '').split(',').map((s) => s.trim()).filter(Boolean);
    const smart = ctx.tools.some((t) => t.name === 'search_code');
    const list = ctx.tools.filter((t) => !/DEPRECATED/i.test(t.description || '') && !(smart && hidden.includes(t.name)));
    if (!list.length) return '';
    const writeDirs = getAdditionalDirs();
    const readOnlyDirs = getReadDirs().filter((d) => !writeDirs.includes(d));
    return [
      'REGISTERED TOOLS: call them with tool_calls in the MACHINE BLOCK, e.g. {"name": "search_code", "arguments": {"pattern": "login"}}. They run automatically and the results come back in my next message. Do not call them through any built-in function-calling feature of your chat site; only write them as JSON inside the MACHINE BLOCK. Prefer them over shell commands. "?" marks optional arguments; cwd is filled in for you. Code tools take paths relative to the project root; filesystem tools need ABSOLUTE paths. CRITICAL: Never use filesystem write/edit tools for files inside the project root; always use the native FILES or FIND/REPLACE blocks for those. Use filesystem tools only as a fallback when a native write to an allowed outside folder is refused.',
      ...list.map((t) => '- ' + signature(t) + ' — ' + firstSentence(t.description)),
      ...(writeDirs.length ? ['', 'ALLOWED OUTSIDE FOLDERS — READ AND WRITE (absolute paths; native FILES / FIND/REPLACE blocks and read_files):', ...writeDirs.map((d) => '- ' + d)] : []),
      ...(readOnlyDirs.length ? ['', 'READ-ONLY OUTSIDE FOLDERS (absolute paths; read_files only — do NOT write here, a write asks for separate permission):', ...readOnlyDirs.map((d) => '- ' + d)] : [])
    ].join('\n');
  }
});

// Memory that the last task did not save rides the NEXT prompt: no extra turn.
registerSection({
  id: 'memoryDue', title: 'MEMORY DUE', cadence: 'always', priority: 2,
  build: () => isMemoryDue()
    ? 'The previous task changed project files but its memory was never saved. In your reply to THIS prompt, also include a `memory` object in the MACHINE BLOCK (complete replacement text for each field that changed: project, manifest, decisions, gotchas, state), based on the SESSION LOG. Do the new request as normal.'
    : ''
});

// ---------- environment: one cached probe per project (HTR-06) ----------
const ENV_KEY = 'prometheus-env-probe';
const envInflight = new Map();
registerSection({
  id: 'environment', cadence: 'change', priority: 3, maxTokens: 220, minTokens: 60,
  build: async (ctx) => {
    const cwd = ctx.cwd;
    if (!cwd || !bridgeSettings.token) return '';
    let cache = {};
    try { cache = JSON.parse(localStorage.getItem(ENV_KEY) || '{}') || {}; } catch (e) { cache = {}; }
    const entry = cache[cwd];
    if (cacheValid(entry, cwd)) return formatEnvironment(entry.data);
    if (ctx.offline) return '';   // a preview must never run commands
    if (envInflight.has(cwd)) return envInflight.get(cwd);
    const job = (async () => {
      const run = async (command) => {
        try { const { data } = await postRun(command, cwd, newJobId()); return data; }
        catch (e) { return null; }
      };
      const data = await probeEnvironment({ run });
      if (!data) return '';   // offline: skip caching, retry next prompt
      cache[cwd] = { version: PROBE_VERSION, path: cwd, at: Date.now(), data };
      try { localStorage.setItem(ENV_KEY, JSON.stringify(cache)); } catch (e) {}
      return formatEnvironment(data);
    })().finally(() => envInflight.delete(cwd));
    envInflight.set(cwd, job);
    return job;
  }
});