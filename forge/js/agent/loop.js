// forge/js/agent/loop.js
// Phase 8 loop runner: state machine, approval gate, action execution,
// automatic reporting, retry logic, and circuit breaker.

import { $, toast, sleep, setTransport, updateLoopStatus } from '../ui/dom.js';
import { scheduleSave } from '../core/state.js';
import { workspaceStore } from '../core/store.js';
import { buildPrompt } from '../core/prompts.js';
import { ensureProjectDir, writeFileByPath, writeFileVerified, applyPatch, readFileByPath } from '../core/filesystem.js';
import { receiptLine } from '../core/write-stats.js';
import { recordChange } from '../core/changes.js';
import { executeTool } from './bridge.js';
import { sendPrompt } from './transport.js';
import { classifyAction, payloadFailure } from '../core/safety.js';
import { getPermissionMode, isPathAllowed, getAllowedDirs } from '../core/permissions.js';
import { isAbsolutePath } from '../core/paths.js';
import { askOutsidePermission } from '../ui/consent.js';
import { clipOutput, clipToolResult, clipLogEntry } from '../context/budget.js';
import { getContextSettings } from '../context/settings.js';
import { prepareToolArgs, runDiagnostics, touchFile } from '../context/retrieval.js';
import { isNotableCommand, journalLine, reportLabels } from './turn.js';
import { binaryPolicy } from '../../../shared/command-policy.mjs';

export const loopState = {
  enabled: false,
  autoParse: true,
  autoExecute: true,
    requireApproval: false,   // ask toggle lives in Settings; out-of-project + dangerous still ask/block
  autoReport: true,
  autoCompact: true,      // Automatically compact memory on DONE
  pendingCompact: false,  // True while waiting for the compact response
  maxRetries: 2,
  consecutiveFailures: 0,
  lastErrorSig: null,
  autoTurns: 0,           // automatic action rounds since the user's last message (safety cap)
  taskMutations: 0,       // successful file writes + patches this task (memory evidence)
  taskJournal: [],        // notable command outcomes this task
  taskFiles: [],          // paths written or patched this task
  journalRecorded: false, // journal already written to the session log for this task
  memorySaved: false      // memory compact already run for this task
};

// Safety cap: stop after this many automatic action rounds for one user message.
export const LOOP_TURN_CAP = 25;

export function startLoop(opts) {
  loopState.enabled = true;
  loopState.consecutiveFailures = 0;
  loopState.lastErrorSig = null;
  $("loopToggleBtn").textContent = "Disable Auto-Loop";
  $("loopToggleBtn").style.background = "#166534";
  $("loopToggleBtn").style.borderColor = "#15803d";
  $("loopStopBtn").style.display = "inline-block";
  updateLoopStatus("armed. Send a prompt to begin.");
  if (!(opts && opts.silent)) toast("Auto-Loop armed");
}

export function stopLoop(reason) {
  loopState.enabled = false;
  loopState.pendingCompact = false;
  $("loopToggleBtn").textContent = "Enable Auto-Loop";
  $("loopToggleBtn").style.background = "";
  $("loopToggleBtn").style.borderColor = "";
  $("loopStopBtn").style.display = "none";
  updateLoopStatus(reason || "stopped");
  if (reason) toast(reason);
}

/**
 * Check if an action is allowed by the permission system.
 * Returns {allowed: boolean, reason: string} 
 * In manual mode, shows the approval gate if the action is outside allowed directories.
 * In auto mode, uses the classifier to decide.
 */
// Out-of-project consent card moved to ui/consent.js (shared with the read path).

/**
 * Check if an action is allowed by the permission system.
 * Auto mode: the classifier decides. Manual mode: out-of-project writes/patches
 * ask the user (Phase 18); dangerous commands are refused in both modes.
 */
async function checkPermission(action) {
const mode = getPermissionMode();
const allowedDirs = getAllowedDirs();
const projectRoot = String(workspaceStore.get().projectPath || '').trim();
const classification = classifyAction(action, allowedDirs, { projectRoot });
// HTR-03: deleting the project root itself always asks once, in every mode.
if (action.type === 'command' && classification.rm === 'root-ask') {
const ok = confirm('Delete the PROJECT ROOT itself?\n\n' + (projectRoot || '(project folder)') + '\n\nThis removes the whole project folder and cannot be undone.');
return ok
? { allowed: true, reason: 'User confirmed project-root deletion', rmRootConsent: true }
: { allowed: false, reason: 'User refused project-root deletion' };
}
// HTR-03: an out-of-project rm asks in Ask mode and remembers the folder (B3).
if (action.type === 'command' && classification.rm === 'ask' && mode === 'manual') {
for (const t of (classification.rmTargets || [])) {
const ok = await askOutsidePermission('rm', t);
if (!ok) return { allowed: false, reason: 'User refused the out-of-project rm: ' + t };
}
return { allowed: true, reason: 'User approved and remembered the folder' };
}
// HTR-04: a project binary outside the allowed folders asks (manual) or is refused (auto).
if (action.type === 'binary') {
const pol = binaryPolicy({ path: action.path, workdir: action.workdir, cwd: projectRoot, projectRoot, allowedDirs });
if (pol.verdict === 'block') return { allowed: false, reason: pol.reason };
if (pol.verdict === 'ask') {
if (mode === 'auto') return { allowed: false, reason: 'Binary is outside the allowed folders (Auto mode refuses): ' + action.path };
const ok = await askOutsidePermission('run', action.path);
return ok ? { allowed: true, reason: 'User approved and remembered the folder' } : { allowed: false, reason: 'User refused the out-of-project binary: ' + action.path };
}
return { allowed: true, reason: 'Binary inside the project' };
}
if (mode === 'auto') {
return { allowed: classification.allowed, reason: classification.reason };
}

  // Manual mode: an out-of-project write/patch asks the user.
  if (action.type === 'write' || action.type === 'patch') {
    const path = action.path || '';
    if (path && !isPathAllowed(path)) {
      const ok = await askOutsidePermission(action.type, path);
      return ok
        ? { allowed: true, reason: 'User approved and remembered the folder' }
        : { allowed: false, reason: 'User refused the out-of-project ' + action.type + ': ' + path };
    }
  }

  // Dangerous commands are refused in both modes (the server blocks them too).
  if (action.type === 'command' && !classification.allowed) {
    return { allowed: false, reason: classification.reason };
  }

  return { allowed: true, reason: 'Allowed' };
}

function errorSignature(results) {
  return results
    .filter(r => !r.ok)
    .map(r => {
      const action = r.command || r.path || "unknown action";
      const code = r.code === undefined || r.code === null
        ? "n/a"
        : String(r.code);
      const detail = String(r.stderr || r.error || "")
        .trim()
        .slice(0, 150);

      return `${action}|code:${code}|${detail}`;
    })
    .join(" | ");
}

// Shared report builder (used by the manual button AND the loop)
export async function buildAndSendReport(status, output) {
  if (!output || !output.trim()) {
    toast("Report is empty — nothing to send.");
    return false;
  }
  let clean = output.trim();
  const REPORT_MAX = 12000;
  if (clean.length > REPORT_MAX) {
    clean = clean.slice(0, 3000) +
      "\n\n[Prometheus: " + (clean.length - REPORT_MAX) + " characters omitted from the middle]\n\n" +
      clean.slice(-9000);
  }
  const errorLogVal = "ACTION REPORT:\nStatus: " + status.toUpperCase() + "\nOutput:\n" + clean;
  workspaceStore.setKey('errorLog', errorLogVal);

  const previousLog = (workspaceStore.get().sessionLog || "").trim();
  const newEntry = "--- Latest Action (" + status.toUpperCase() + ") ---\n" + clipLogEntry(clean);   // the prompt carries the full report once

  const combinedLog = previousLog ? previousLog + "\n\n" + newEntry : newEntry;

  const MAX_SESSION_LOG_CHARS = 60000;
  const TRUNCATION_MARKER = "[Earlier session history trimmed to keep Prometheus responsive]\n";

  const finalLog = combinedLog.length > MAX_SESSION_LOG_CHARS
    ? TRUNCATION_MARKER + combinedLog.slice(-(MAX_SESSION_LOG_CHARS - TRUNCATION_MARKER.length))
    : combinedLog;

  workspaceStore.setKey('sessionLog', finalLog);
  workspaceStore.setKey('template', "agent_report");

  const reportPrompt = await buildPrompt();
  $("promptOut").value = reportPrompt;
  $("reportOutput").value = "";
  const radio = document.querySelector('input[name="stepStatus"][value="' + status + '"]');
  if (radio) radio.checked = true;
  scheduleSave();
  const sent = await sendPrompt(reportPrompt, { waitMs: 20000 });
  if (!sent) {
    if (loopState.enabled) stopLoop("⚠️ Could not send the report to the AI. Loop stopped; fix the tab, then resend.");
    return false;
  }
  // no toast: the composer already shows Stop and the timer
  return true;
}

async function loopWriteFiles(files) {
  if (!await ensureProjectDir()) return { ok: false, results: files.map(f => ({ path: f.filename, ok: false, error: 'No project folder is set. Ask the user to pick the project folder (sidebar: Open folder…).' })) };
  const results = [];
  for (const f of files) {
    if (f.isFallback) {
      results.push({ path: f.filename, ok: false, error: 'No file path was given for this code block, so nothing was written. Put "// FILE: path" as its first line (or a "FILE: path" line before JSON blocks).' });
      continue;
    }
    
    // Phase 18: permission check before write
    const check = await checkPermission({ type: 'write', path: f.filename });
    if (!check.allowed) {
      results.push({ path: f.filename, ok: false, error: 'Permission denied: ' + check.reason });
      continue;
    }
    
    // What the file held before, for the Changes pane. A missing file is a new file; any other failure means "unknown".
    let before = null, known = true;
    try { before = await readFileByPath(f.filename); }
    catch (e) { if (!/not found|ENOENT|no such file/i.test(String((e && e.message) || ''))) known = false; }
    try {
      const w = await writeFileVerified(f.filename, f.code);
      results.push({ path: f.filename, ok: w.ok, stats: w.stats, cmp: w.cmp, error: w.ok ? '' : w.cmp.reason });
      if (w.ok) recordChange({ path: f.filename, kind: 'write', before, after: f.code, known });
    }
    catch (e) { results.push({ path: f.filename, ok: false, error: e.message }); }
  }
  return { ok: results.every(r => r.ok), results };
}

async function loopApplyPatches(patches) {
  if (!await ensureProjectDir()) return { ok: false, results: patches.map(p => ({ path: p.path, ok: false, error: 'No project folder is set. Ask the user to pick the project folder (sidebar: Open folder…).' })) };
  const results = [];
  for (const p of patches) {
    
    // Phase 18: permission check before patch
    const check = await checkPermission({ type: 'patch', path: p.path });
    if (!check.allowed) {
      results.push({ path: p.path, ok: false, error: 'Permission denied: ' + check.reason });
      continue;
    }
    
    try {
      await applyPatch(p);
      results.push({ path: p.path, ok: true });
      recordChange({ path: p.path, kind: 'patch', find: p.find, replace: p.replace });
    }
    catch (e) { results.push({ path: p.path, ok: false, error: e.message }); }
  }
  return { ok: results.every(r => r.ok), results };
}

const commandText = (c) => (typeof c === 'object' && c && c.text) ? c.text : String(c);

async function loopRunCommands(commands) {
  const results = [];
  let skipped = [];
  for (let i = 0; i < commands.length; i++) {
    const c = commands[i];
    const cmd = (typeof c === 'object' && c.text) ? c.text : c;
    const expect = (typeof c === 'object' && c.expect !== undefined) ? c.expect : 0;
    const verify = (typeof c === 'object' && c.verify) ? c.verify : null;

    // Phase 18: permission check before command
    const check = await checkPermission({ type: 'command', command: cmd });
    if (!check.allowed) {
      results.push({ command: cmd, code: -1, ok: false, stderr: 'Permission denied: ' + check.reason, blocked: true });
loopState.taskJournal.push(journalLine(cmd, -1, false) + ' [refused]');
skipped = commands.slice(i + 1).map(commandText);
break;
    }

    updateLoopStatus("Running: " + cmd);
const res = await window.CockpitAPI.runCommand(cmd, { silent: true, rmRootConsent: check.rmRootConsent === true });
    const blocked = res.blocked === true;
    const failed = blocked || (res.error !== undefined && res.code === undefined);

    let ok = false;
    let exitOk = false;   // F-005: did the exit code match the expectation?
    let verifyFailed = false;
    const interactive = !failed && res.interactive === true;
    if (interactive) {
      ok = true;   // stopped on purpose: a verified run, not a failure
    } else if (!failed) {
      exitOk = expect === -1 ? res.code !== 0 : res.code === expect;
      ok = exitOk;

      // Output verification
      if (ok && verify) {
        const output = (res.stdout || "") + "\n" + (res.stderr || "");
        if (!output.toLowerCase().includes(verify.toLowerCase())) {
          ok = false;
          verifyFailed = true;
        }
      }
    }

    results.push({
      command: cmd,
      code: failed ? -1 : (interactive ? 0 : res.code),
      interactive: interactive,
      brief: String(res.brief || ''),
      expected: expect,
      verify: verify,
      exitOk: exitOk,
      ran: !failed && !interactive,
      verifyFailed: verifyFailed,
      stdout: res.stdout || "",
      stderr: res.stderr || res.error || "",
      blocked: blocked,
      ok: ok
    });
    if (isNotableCommand(cmd, ok)) {
loopState.taskJournal.push(journalLine(cmd, failed ? -1 : (interactive ? 0 : res.code), ok));
}
await sleep(300);
if (!ok) { skipped = commands.slice(i + 1).map(commandText); break; }   // a later step must not run on top of a failed one
  }
  return { ok: results.every(r => r.ok), results, skipped };
}
const runDisplay = (r) => (Array.isArray(r && r.argv) ? r.argv.join(' ') : String((r && r.argv) || ''));
async function loopRunBinaries(runs) {
const results = [];
let skipped = [];
for (let i = 0; i < runs.length; i++) {
const r = runs[i] || {};
const argv = Array.isArray(r.argv) ? r.argv.map(String) : [];
const display = argv.join(' ');
if (!argv.length || !argv[0].trim()) {
results.push({ command: '(empty run)', code: -1, ok: false, stderr: 'A run entry needs argv: ["./binary", "arg", ...].', blocked: true, ran: false });
skipped = runs.slice(i + 1).map(runDisplay);
break;
}
const expect = r.expect !== undefined ? r.expect : 0;
const verify = r.verify || null;
const check = await checkPermission({ type: 'binary', path: argv[0], workdir: r.workdir || '.' });
if (!check.allowed) {
results.push({ command: display, code: -1, ok: false, stderr: 'Permission denied: ' + check.reason, blocked: true, ran: false });
loopState.taskJournal.push(journalLine(display, -1, false) + ' [refused]');
skipped = runs.slice(i + 1).map(runDisplay);
break;
}
updateLoopStatus('Running: ' + display);
const res = await window.CockpitAPI.runBinary(argv, { workdir: r.workdir || '.', timeoutMs: r.timeoutMs, silent: true });
const blocked = res.blocked === true;
const failed = blocked || (res.error !== undefined && res.code === undefined);
let ok = false, exitOk = false, verifyFailed = false;
const interactive = !failed && res.interactive === true;
if (interactive) ok = true;
else if (!failed) {
exitOk = expect === -1 ? res.code !== 0 : res.code === expect;
ok = exitOk;
if (ok && verify) {
const output = (res.stdout || '') + '\n' + (res.stderr || '');
if (!output.toLowerCase().includes(String(verify).toLowerCase())) { ok = false; verifyFailed = true; }
}
}
results.push({
command: display,
code: failed ? -1 : (interactive ? 0 : res.code),
interactive: interactive, brief: String(res.brief || ''),
expected: expect, verify: verify, exitOk: exitOk, ran: !failed && !interactive, verifyFailed: verifyFailed,
stdout: res.stdout || '', stderr: res.stderr || res.error || '',
blocked: blocked, ok: ok
});
loopState.taskJournal.push(journalLine(display, failed ? -1 : (interactive ? 0 : res.code), ok));
await sleep(300);
if (!ok) { skipped = runs.slice(i + 1).map(runDisplay); break; }
}
return { ok: results.every(r => r.ok), results, skipped };
}

async function loopExecuteTools(toolCalls) {
  if (!toolCalls || !Array.isArray(toolCalls) || toolCalls.length === 0) {
    return { ok: true, results: [] };
  }
  const results = [];
  for (const call of toolCalls) {
    if (!call.name) continue;
    
    // Phase 18: permission check before tool execution
    const check = await checkPermission({ type: 'tool', toolName: call.name });
    if (!check.allowed) {
      results.push({ name: call.name, args: call.arguments, ok: false, result: 'Permission denied: ' + check.reason });
      continue;
    }
    
    updateLoopStatus("Executing tool: " + call.name);
    try {
      const data = await executeTool(call.name, await prepareToolArgs(call.name, call.arguments));   // cwd is forced to the project root
      const failure = data.success === true ? payloadFailure(data.result) : '';
      const ok = data.success === true && !failure;
      const clipped = clipToolResult(data.result !== undefined ? data.result : (data.error || "No result returned"), getContextSettings().toolResultTokens);
      results.push({ name: call.name, args: call.arguments, ok, result: failure ? '(the tool ran but reported a failure: ' + failure + ') ' + clipped : clipped });
      try { window.CockpitAPI.emit('toolExecuted', { name: call.name, args: call.arguments, ok, result: clipped }); } catch (e) {}
    } catch (e) {
      results.push({ name: call.name, args: call.arguments, ok: false, result: "Network error: " + e.message });
    }
    await sleep(200);
  }
  return { ok: results.every(r => r.ok), results };
}

// F-004/F-006: Forge's own analysis of a failed command. Returns hint lines,
// or '' when nothing matched. It never returns process output — STDOUT and
// STDERR are reported separately, so hints must not masquerade as stderr.
function diagnosisHints(stdout, stderr) {
  const text = ((stderr || "") + "\n" + (stdout || "")).trim();
  if (!text) return "";
  const hints = [];

  if (/command not found/i.test(text)) hints.push("Command not found. Check if it's installed or in the PATH.");
  if (/no such file or directory|ENOENT/i.test(text)) hints.push("File or directory not found. Verify the path or create it first.");
  if (/syntaxerror|syntax error|error:/i.test(text)) hints.push("Syntax or compile error. Fix the code based on the reported line number.");
  if (/permission denied/i.test(text)) hints.push("Permission denied. Check file permissions.");
  if (/timeout/i.test(text)) hints.push("Command timed out. It might be stuck in an infinite loop or waiting for input.");
  if (/module not found/i.test(text)) hints.push("Missing dependency. Install the required module/package.");
  if (/test(s)? failed|assertionerror|expected|received|assert/i.test(text)) hints.push("Test failed. Read the assertion error to see what the code produced vs what was expected.");

  return hints.length ? "- " + hints.join("\n- ") : "";
}

export async function executeLoopActions(parsed) {
  if (!parsed) return;
  loopState.autoTurns = (loopState.autoTurns || 0) + 1;
  if (loopState.autoTurns > LOOP_TURN_CAP) {
    stopLoop("⏸ Paused after " + LOOP_TURN_CAP + " automatic rounds. Send a message to continue.");
    return;
  }
  let allOk = true;
  const reportParts = [];
  const execResults = [];

  if (parsed.files && parsed.files.length) {
    updateLoopStatus("Writing " + parsed.files.length + " file(s)...");
    const wr = await loopWriteFiles(parsed.files);
if (!wr.ok) allOk = false;
execResults.push(...wr.results);
const okW = wr.results.filter(r => r.ok);
loopState.taskMutations += okW.length;
loopState.taskFiles.push(...okW.map(r => r.path));
if (okW.length) loopState.memorySaved = false;   // changes made after an earlier save need saving again
    reportParts.push("[harness] FILES WRITTEN:\n" + wr.results.map(r => {
      if (r.stats && r.cmp) return receiptLine(r.path, r.stats, r.cmp);
      if (r.ok) return "  ✓ " + r.path;
      const hint = /no such file|ENOENT/i.test(r.error) ? " [HINT: Parent directory might not exist. Create it first.]" :
        /permission/i.test(r.error) ? " [HINT: Permission denied.]" : "";
      return "  ✗ " + r.path + " — " + r.error + hint;
    }).join("\n"));
  }

  if (parsed.patches && parsed.patches.length) {
    updateLoopStatus("Applying " + parsed.patches.length + " patch(es)...");
    const pr = await loopApplyPatches(parsed.patches);
if (!pr.ok) allOk = false;
execResults.push(...pr.results);
const okP = pr.results.filter(r => r.ok);
loopState.taskMutations += okP.length;
loopState.taskFiles.push(...okP.map(r => r.path));
if (okP.length) loopState.memorySaved = false;
    reportParts.push("[harness] PATCHES APPLIED:\n" + pr.results.map(r => {
      if (r.ok) return "  ✓ " + r.path;
      const hint = /hidden|dot file/i.test(r.error) ? " [HINT: dot files cannot be read for patching. Send the whole file in a FILES block instead.]" :
        /more than one place/i.test(r.error) ? " [HINT: include more neighbouring lines so the FIND text is unique.]" :
        /FIND text not found/i.test(r.error) ? " [HINT: FIND text didn't match exactly. Check whitespace, line endings, or request the file to see current content.]" :
        /not found/i.test(r.error) ? " [HINT: that file does not exist. Create it with a FILES block.]" : "";
      return "  ✗ " + r.path + " — " + r.error + hint;
    }).join("\n"));
  }

  // Syntax check of everything just written. Reported to the AI; it does not stop the loop by itself.
  const touched = execResults.filter(r => r.ok && r.path).map(r => r.path);
  if (touched.length) {
    touched.forEach(touchFile);
    const diag = await runDiagnostics(touched);
    if (diag) reportParts.push("[harness] " + diag);
  }

  // 3. Execute Registered Tools (from MACHINE BLOCK)
  if (parsed.agentState && parsed.agentState.tool_calls && parsed.agentState.tool_calls.length) {
    const tr = await loopExecuteTools(parsed.agentState.tool_calls);
    if (!tr.ok) allOk = false;
    execResults.push(...tr.results.map(r => ({
      command: `TOOL:${r.name}`,
      ok: r.ok,
      error: typeof r.result === 'object' ? JSON.stringify(r.result) : String(r.result)
    })));
    reportParts.push("[harness] TOOLS EXECUTED:\n" + tr.results.map(r => {
      const statusIcon = r.ok ? "✓" : "✗";
      const argsStr = r.args ? JSON.stringify(r.args) : "{}";
      const resultStr = typeof r.result === 'object' ? JSON.stringify(r.result) : String(r.result);
      return `  ${statusIcon} ${r.name}(${argsStr})\n     -> [program] ${resultStr}`;
    }).join("\n"));
  }

  if (parsed.commands && parsed.commands.length) {
    const cr = await loopRunCommands(parsed.commands);
    if (!cr.ok) allOk = false;
    execResults.push(...cr.results);
    reportParts.push(cr.results.map(r => {
      if (r.interactive) {
        return "[harness] " + (r.brief || ("COMMAND: " + r.command + "\nScreen-redrawing program, stopped automatically. Not an error. Output not shown."));
      }
      const L = reportLabels(r);
      const clipOpts = { lines: getContextSettings().outputLines };
      const output = clipOutput(r.stdout, clipOpts) || "(empty)";
      // F-004/F-006: STDERR shows only the process's real stderr, never hints or stdout.
      const errOutput = clipOutput(r.stderr, clipOpts) || "(empty)";
      const expectStr = (r.expected !== undefined && r.expected !== 0) ? ` (expected: ${r.expected === -1 ? 'failure' : r.expected})` : "";
      const verifyStr = r.verify ? ` (verify: "${r.verify}")` : "";

      // F-005: name exactly which annotation failed.
      let checksStr = "";
      if (r.ran && !r.ok) {
        const want = r.expected === -1 ? "nonzero exit (expect failure)" : "exit " + r.expected;
        const checks = ["- exit-code check [" + want + "]: " + (r.exitOk ? "PASSED" : "FAILED") + " (got " + r.code + ")"];
        if (r.verify) {
          checks.push("- verify check [output must contain \"" + r.verify + "\"]: " +
            (r.verifyFailed ? "FAILED" : (r.exitOk ? "PASSED" : "NOT RUN (exit-code check failed first)")));
        }
        checksStr = "\n" + L.checks + "\n" + checks.join("\n");
      }

      // F-004: Forge's own analysis is labelled and kept out of STDERR.
      let notesStr = "";
      if (!r.ok && !r.blocked) {
        const hints = diagnosisHints(r.stdout, r.stderr);
        if (hints) notesStr = "\n" + L.notes + "\n" + hints;
      }

      return L.command + r.command +
        "\n" + L.exit + r.code + (r.blocked ? " (BLOCKED)" : "") + expectStr + verifyStr +
        "\n" + L.stdout + "\n" + output +
        "\n" + L.stderr + "\n" + errOutput +
        checksStr + notesStr;
    }).join("\n\n"));
    if (cr.skipped && cr.skipped.length) {
      reportParts.push("[harness] NOT RUN: " + cr.skipped.length + " later command(s) were skipped because the command above failed. Fix it, then send them again:\n" + cr.skipped.map(s => "  - " + s).join("\n"));
    }
  }

  const reportOutput = reportParts.join("\n\n");
  const runs = (parsed.agentState && Array.isArray(parsed.agentState.run)) ? parsed.agentState.run : [];
if (runs.length) {
const br = await loopRunBinaries(runs);
if (!br.ok) allOk = false;
execResults.push(...br.results);
reportParts.push(br.results.map(r => {
const L = reportLabels(r);
const clipOpts = { lines: getContextSettings().outputLines };
const output = clipOutput(r.stdout, clipOpts) || "(empty)";
const errOutput = clipOutput(r.stderr, clipOpts) || "(empty)";
const expectStr = (r.expected !== undefined && r.expected !== 0) ? ` (expected: ${r.expected === -1 ? 'failure' : r.expected})` : "";
return L.command + r.command + "\n" + L.exit + r.code + (r.blocked ? " (BLOCKED)" : "") + expectStr + "\n" + L.stdout + "\n" + output + "\n" + L.stderr + "\n" + errOutput;
}).join("\n"));
if (br.skipped && br.skipped.length) {
reportParts.push("[harness] NOT RUN: " + br.skipped.length + " later run(s) were skipped because the one above failed:\n" + br.skipped.map(s => "  - " + s).join("\n"));
}
}
const status = allOk ? "success" : "failed";

  let finalReport = reportOutput;
  if (!allOk) {
    finalReport = "[harness] ⚠️ DIAGNOSIS REQUIRED: The previous action failed. Analyze the STDERR/STDOUT below carefully. Do NOT repeat the exact same command without fixing the root cause. Fix the code or command and try again.\n\n" + reportOutput;
  }

  // Circuit breaker
  if (!allOk) {
    loopState.consecutiveFailures++;
    const sig = errorSignature(execResults);
    if (loopState.consecutiveFailures > loopState.maxRetries) {
      $("reportOutput").value = reportOutput;
      stopLoop("⚠️ Max retries (" + loopState.maxRetries + ") hit. Loop stopped.");
      return;
    }
    if (loopState.lastErrorSig && loopState.lastErrorSig === sig) {
      $("reportOutput").value = reportOutput;
      stopLoop("⚠️ Same error repeated. Loop stopped to avoid infinite retry.");
      return;
    }
    loopState.lastErrorSig = sig;
    updateLoopStatus("Failed (" + loopState.consecutiveFailures + "/" + loopState.maxRetries + "). Asking AI to fix...");
  } else {
    loopState.consecutiveFailures = 0;
    loopState.lastErrorSig = null;
  }

  if (!loopState.enabled) {
// F-058: Stop was pressed while these actions ran. Keep the results for the
// user, but do not send them to the AI or start another turn.
$("reportOutput").value = finalReport;
updateLoopStatus("Stopped. Results are in the report box.");
return;
}
if (loopState.autoReport) {
updateLoopStatus("Sending report to AI...");
const sent = await buildAndSendReport(status, finalReport);
if (sent) updateLoopStatus("Waiting for AI response...");
  } else {
    $("reportOutput").value = finalReport;
    const radio = document.querySelector('input[name="stepStatus"][value="' + status + '"]');
    if (radio) radio.checked = true;
    updateLoopStatus("Actions done. Review the report.");
  }
}

export function showApprovalGate(parsed) {
  // The card sits in the chat, right above the input, where it cannot be missed.
  const host = $("chatActionHost") || $("checklist");
  const old = $("loopApprovalGate");
  if (old) old.remove();

  // Show exactly what will happen. AI output is untrusted, so use textContent only.
  const toolCalls = (parsed.agentState && parsed.agentState.tool_calls) || [];
  const items = [];
  // Show the FULL path so the user sees exactly which folder will be touched.
  // Display only: the write itself still uses the original filename.
  const root = String(workspaceStore.get().projectPath || '').trim().replace(/\/+$/, '');
  const fullPath = (p) => {
    const s = String(p || '');
    const sep = root.includes('\\') ? '\\' : '/';
    return (s && root && !isAbsolutePath(s)) ? root + sep + s : s;
  };
  (parsed.files || []).forEach(f => items.push(["write", fullPath(f.filename)]));
  (parsed.patches || []).forEach(p => items.push(["patch", fullPath(p.path)]));
  toolCalls.forEach(t => {
    const argsStr = (t.arguments && Object.keys(t.arguments).length)
      ? ' ' + JSON.stringify(t.arguments).slice(0, 120)
      : '';
    items.push(["tool", t.name + argsStr]);
  });
  (parsed.commands || []).forEach(c => items.push(["run", typeof c === "object" ? c.text : c]));

  const gate = document.createElement("div");
  gate.className = "action-card";
  gate.id = "loopApprovalGate";

  const title = document.createElement("div");
  title.className = "action-card-title";
  title.textContent = "Approve " + items.length + " action" + (items.length === 1 ? "" : "s") + "?";
  gate.appendChild(title);

  const list = document.createElement("ul");
  list.className = "action-list";

  // Helper to create a safe code block for file previews
  const makeCodeBlock = (code) => {
    const pre = document.createElement("pre");
    pre.className = "gate-code";
    const codeEl = document.createElement("code");
    codeEl.textContent = code; // textContent is safe for untrusted AI output
    pre.appendChild(codeEl);
    return pre;
  };

  // Helper to create a unified diff view for patches
  const makeDiffBlock = (find, replace) => {
    const pre = document.createElement("pre");
    pre.className = "gate-diff";
    const delLine = document.createElement("div");
    delLine.className = "diff-del";
    delLine.textContent = "- " + find.replace(/\n/g, "\n- ");
    const addLine = document.createElement("div");
    addLine.className = "diff-add";
    addLine.textContent = "+ " + replace.replace(/\n/g, "\n+ ");
    pre.append(delLine, addLine);
    return pre;
  };

  let itemCount = 0;
  const MAX_ITEMS = 40;
  const PREVIEW_MAX = 20000;   // characters shown per preview; the real action is unchanged

  // 1. File Writes (Collapsible preview)
  (parsed.files || []).forEach(f => {
    if (itemCount >= MAX_ITEMS) return;
    itemCount++;
    const li = document.createElement("li");
    li.className = "gate-item";
    const head = document.createElement("div");
    head.className = "gate-item-head";
    const t = document.createElement("span");
    t.className = "action-tag";
    t.textContent = "write";
    const v = document.createElement("span");
    v.className = "gate-path";
    v.textContent = fullPath(f.filename);
    head.append(t, v);
    li.appendChild(head);
    
    const details = document.createElement("details");
    details.className = "gate-details";
    const summary = document.createElement("summary");
    summary.textContent = "Preview file (" + f.code.length + " chars" + (f.code.length > PREVIEW_MAX ? ", first " + PREVIEW_MAX + " shown" : "") + ")";
    details.appendChild(summary);
    details.appendChild(makeCodeBlock(f.code.slice(0, PREVIEW_MAX)));
    li.appendChild(details);
    list.appendChild(li);
  });

  // 2. Patches (Open by default, shows red/green diff)
  (parsed.patches || []).forEach(p => {
    if (itemCount >= MAX_ITEMS) return;
    itemCount++;
    const li = document.createElement("li");
    li.className = "gate-item";
    const head = document.createElement("div");
    head.className = "gate-item-head";
    const t = document.createElement("span");
    t.className = "action-tag";
    t.textContent = "patch";
    const v = document.createElement("span");
    v.className = "gate-path";
    v.textContent = fullPath(p.path);
    head.append(t, v);
    li.appendChild(head);
    
    const details = document.createElement("details");
    details.className = "gate-details";
    details.open = true; 
    const summary = document.createElement("summary");
    summary.textContent = "View changes";
    details.appendChild(summary);
    details.appendChild(makeDiffBlock(p.find.slice(0, PREVIEW_MAX), p.replace.slice(0, PREVIEW_MAX)));
    li.appendChild(details);
    list.appendChild(li);
  });

  // 3. Tool Calls (Simple list)
  toolCalls.forEach(tc => {
    if (itemCount >= MAX_ITEMS) return;
    itemCount++;
    const argsStr = (tc.arguments && Object.keys(tc.arguments).length)
      ? ' ' + JSON.stringify(tc.arguments).slice(0, 120)
      : '';
    const li = document.createElement("li");
    li.className = "gate-item-simple";
    const t = document.createElement("span");
    t.className = "action-tag";
    t.textContent = "tool";
    const v = document.createElement("span");
    v.className = "gate-path";
    v.textContent = tc.name + argsStr;
    li.append(t, v);
    list.appendChild(li);
  });

  // 4. Commands (Simple list)
  (parsed.commands || []).forEach(c => {
    if (itemCount >= MAX_ITEMS) return;
    itemCount++;
    const li = document.createElement("li");
    li.className = "gate-item-simple";
    const t = document.createElement("span");
    t.className = "action-tag";
    t.textContent = "run";
    const v = document.createElement("span");
    v.className = "gate-path";
    v.textContent = typeof c === "object" ? c.text : c;
    li.append(t, v);
    list.appendChild(li);
  });

  if (itemCount >= MAX_ITEMS) {
    const li = document.createElement("li");
    li.className = "gate-item-simple hint";
    li.textContent = "… and more actions";
    list.appendChild(li);
  }

  gate.appendChild(list);

  const askLabel = document.createElement("label");
  askLabel.className = "banner-ask";
  const askBox = document.createElement("input");
  askBox.type = "checkbox";
  askBox.checked = loopState.requireApproval;
  askBox.addEventListener("change", () => {
    const legacy = $("loopRequireApproval");
    if (legacy) { legacy.checked = askBox.checked; legacy.dispatchEvent(new Event("change", { bubbles: true })); }
    else loopState.requireApproval = askBox.checked;
  });
  askLabel.append(askBox, document.createTextNode(" Ask me before running (uncheck to run automatically from now on)"));
  gate.appendChild(askLabel);

  const buttons = document.createElement("div");
  buttons.className = "action-card-buttons";
  const pauseBtn = document.createElement("button");
  pauseBtn.id = "loopPauseBtn";
  pauseBtn.textContent = "Pause loop";
  const execBtn = document.createElement("button");
  execBtn.id = "loopExecuteBtn";
  execBtn.className = "btn-primary";
  execBtn.textContent = "Approve & run";
  buttons.appendChild(pauseBtn);
  buttons.appendChild(execBtn);
  gate.appendChild(buttons);

  host.insertBefore(gate, host.firstChild);
  gate.scrollIntoView({ block: "nearest" });

  execBtn.addEventListener("click", async () => {
    const g = $("loopApprovalGate");
    if (g) g.remove();

    if (!loopState.enabled) {
      toast("Loop is stopped; pending actions were not executed.");
      return;
    }

    await executeLoopActions(parsed);
  });
  pauseBtn.addEventListener("click", () => {
    const g = $("loopApprovalGate");
    if (g) g.remove();
    stopLoop("paused at approval gate");
  });
}