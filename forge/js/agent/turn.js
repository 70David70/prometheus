//forge/js/agent/turn.js
// Structural turn decision (Claude Code idea): the loop continues iff the
// reply contains executable actions. STATUS is only a hint, never the driver.
export function hasExecutableActions(p) {
const toolCalls = (p && p.agentState && Array.isArray(p.agentState.tool_calls)) ? p.agentState.tool_calls : [];
const runs = (p && p.agentState && Array.isArray(p.agentState.run)) ? p.agentState.run : [];
return !!((p && p.files && p.files.length) || (p && p.patches && p.patches.length) ||
(p && p.commands && p.commands.length) || toolCalls.length || runs.length || (p && p.readFiles && p.readFiles.length));
}
export function decideTurn(parsed) {
  const p = parsed || {};
  const status = String((p.agentState && p.agentState.status) || p.status || '').split('\n')[0].trim().toUpperCase();
  const questions = String(p.questions || '').trim();
  if (questions) return { kind: 'question', status };
  if (hasExecutableActions(p)) return { kind: 'continue', status };
  if (status.indexOf('DONE') !== -1) return { kind: 'done', status };
  if (status.indexOf('BLOCKED') !== -1) return { kind: 'blocked', status };
  return { kind: 'stop', status };
}

// ---- Task ledger (12.9 step 2) ----
// A command is notable when it changes project state or verifies it. Routine
// reads are not recorded. A failed command is always notable.
const READ_HEADS = new Set(['ls','cat','head','tail','grep','find','echo','pwd','wc','which','type','dir','tree','stat','file','whoami','date']);
const GIT_READ = new Set(['status','diff','log','show','branch','remote','config','rev-parse','ls-files','describe']);
const NOTABLE = [
/^(npm|pnpm|yarn|bun)\s+(i|install|ci|add|remove|uninstall|update|upgrade|link|prune|publish)\b/,
/^(npm|pnpm|yarn|bun)\s+(run\s+)?(test|tests|build|lint|typecheck|check|verify|e2e)\b/,
/^(npx|pytest|jest|vitest|mocha|tsc|eslint|prettier|make|cmake|gradle|mvn|cargo)\b/,
/^(pip|pip3)\s+(install|uninstall|download|wheel)\b/,
/^git\s+(init|commit|merge|rebase|reset|checkout|switch|restore|stash|apply|am|tag|clean|add|rm|mv|push|pull|fetch|clone)\b/,
/^(node|deno|bun|python|python3|py|bash|sh)\s+\S*(test|spec|verify|check|build|lint|migrate)\S*/,
/^[./\w-]*(test|spec|verify|lint|build)[\w.-]*\.(sh|js|mjs|cjs|py|bat|ps1)\b/,
/\b(migrate|migration|migrations)\b/
];
export function isNotableCommand(text, ok = true) {
if (ok === false) return true;
const c = String(text || '').trim().replace(/\s+/g, ' ').toLowerCase();
if (!c) return false;
const parts = c.split(' ');
if (READ_HEADS.has(parts[0])) return false;
if (parts[0] === 'git' && GIT_READ.has(parts[1] || '')) return false;
return NOTABLE.some(re => re.test(c));
}
export function journalLine(command, code, ok) {
const c = String(command || '').trim().replace(/\s+/g, ' ');
const short = c.length > 120 ? c.slice(0, 117) + '...' : c;
const exit = (code === undefined || code === null) ? '' : ' (exit ' + code + ')';
return '- ' + short + ' -> ' + (ok ? 'ok' : 'FAILED') + exit;
}

// One control for the whole turn. Stop must stay visible while the loop is
// executing actions or sending a report, not only while a reply is pending.
export function isBusy(state) {
  const s = state || {};
  return !!s.pendingRequestId || !!s.loopEnabled;
}

// Memory is decided by evidence, never by the word DONE (F-055). A rewrite
// needs a finished turn AND at least one successful file write or patch.
export function shouldCompact(state) {
  const s = state || {};
  if (!s.ended) return false;            // a question or a continuing turn
  if (!s.autoCompact) return false;      // user turned it off
  if (s.isMemoryTurn) return false;      // never compact a compact/intake turn
  if (s.alreadySaved) return false;      // once per task
  if (s.pendingCompact) return false;    // one in flight
  return Number(s.mutations || 0) > 0;
}

// Plan for memory at the end of a task. 'none' | 'defer' | 'compact'.
// defer = no extra turn: the next prompt carries a MEMORY DUE section (Claude Code and
// Codex never spend a dedicated end-of-task turn on memory).
// compact = the session log is too big, so one dedicated turn is worth it.
export function memoryPlan(state) {
  const s = state || {};
  if (!s.ended || s.isMemoryTurn || s.pendingCompact) return 'none';
  if (!s.autoCompact) return 'none';
  if (Number(s.mutations || 0) <= 0) return 'none';
  if (s.memorySaved) return 'none';   // the reply already carried memory inline
  const at = Number(s.compactAtTokens);
  if (at > 0 && Number(s.logTokens || 0) >= at) return 'compact';
  return 'defer';
}

// Notable commands and changed files are recorded even when no AI round trip follows.
export function taskJournalEntry(journal, files) {
  const lines = Array.isArray(journal) ? journal.filter(l => typeof l === 'string' && l.trim()) : [];
  const changed = Array.isArray(files) ? [...new Set(files.filter(f => typeof f === 'string' && f.trim()))] : [];
  if (!lines.length && !changed.length) return '';
  const out = ['--- ACTIONS THIS TASK ---'];
  if (changed.length) out.push('Files changed: ' + changed.slice(0, 30).join(', ') + (changed.length > 30 ? ' (+' + (changed.length - 30) + ' more)' : ''));
  return out.concat(lines).join('\n');
}

// ---- HTR-05: report truth (F-088, F-096) ----

// A new typed message starts a new task. Its fields: the trimmed task text and
// an EMPTY errorLog, so the previous task's failure (DIAGNOSIS REQUIRED) cannot
// steer it. The session log is history and is deliberately not touched here.
export function newTaskFields(typed) {
  return { task: String(typed || '').trim(), errorLog: '' };
}

// Provenance labels for one command result. [harness] = Prometheus wrote it;
// [program] = the command's own output. A command that never ran (refused or
// bridge error) has no program output: its error text is harness text.
export function reportLabels(r) {
  const ran = !!(r && r.ran === true);
  return {
    command: '[harness] COMMAND: ',
    exit: '[harness] EXIT CODE: ',
    stdout: ran ? '[program] STDOUT:' : '[harness] STDOUT (not run):',
    stderr: ran ? '[program] STDERR:' : '[harness] REFUSED / ERROR (not program output):',
    checks: '[harness] CHECKS (which annotation failed):',
    notes: '[harness] FORGE NOTES (Prometheus analysis, not program output):'
  };
}