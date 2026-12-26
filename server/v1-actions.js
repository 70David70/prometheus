// server/v1-actions.js
// OCM-04: parsed reply -> opencode tool calls, and the batch cursor that serves
// them one per response (14.2). Pure logic: no driver, no HTTP, never executes.
'use strict';
const crypto = require('crypto');

const { parseAgentResponse } = require('../shared/parser-core.mjs');
const { marked } = require('../forge/vendor/marked.js');
const { contentText } = require('./v1-session-mapper');
const { userFacingText } = require('./reply-text');

const parse = (text) => parseAgentResponse(text, (t) => marked.lexer(t));
// Arguments that mean the same thing in bash, cmd and PowerShell without quoting.
const SAFE_ARG = /^[A-Za-z0-9_\-./\\:=+]+$/;

function readArgs(spec) {
  let path = String(spec).trim();
  const range = path.match(/^(.*):(\d+)-(\d+)$/);
  if (range) {
    const from = Number(range[2]);
    return { path: range[1], offset: from, limit: Math.max(1, Number(range[3]) - from + 1) };
  }
  path = path.replace(/#[^#\\/]*$/, '');
  return { path };
}

function planTurn(text, toolNames) {
  const p = parse(text);
  const have = new Set(toolNames || []);
  const calls = [];
  const notes = [];
  const add = (name, args, what, expectFail) => {
    if (!have.has(name)) { notes.push('NOT RUN (tool "' + name + '" is not available): ' + what); return; }
    calls.push({ name, args, what, expectFail: expectFail === true });
  };
  const state = p.agentState || {};
  const toolCalls = Array.isArray(state.tool_calls) ? state.tool_calls : [];
  const runs = Array.isArray(state.run) ? state.run : [];

  if (p.readFiles.length) {
    p.readFiles.forEach((f) => add('read', readArgs(f), 'read ' + f));
    if (p.files.length || p.patches.length || p.commands.length || toolCalls.length || runs.length) {
      notes.push('NOT RUN: files, patches and commands in that reply, because it also asked to read files. Send them again if still needed.');
    }
  } else {
    for (const f of p.files) {
      if (f.isFallback) { notes.push('NOT WRITTEN: a code block had no file name. Put "FILE: path" on the line before the block.'); continue; }
      add('write', { path: f.filename, content: f.code }, 'write ' + f.filename);
    }
    for (const x of p.patches) {
      if (!x.find) { notes.push('NOT APPLIED: empty FIND block for ' + x.path); continue; }
      add('edit', { path: x.path, oldString: x.find, newString: x.replace }, 'edit ' + x.path);
    }
    for (const t of toolCalls) {
      if (t && typeof t.name === 'string') add(t.name, t.arguments || {}, 'tool ' + t.name);
    }
    for (const c of p.commands) add('shell', { command: c.text }, c.text, c.expect === -1 || c.expect > 0);
    for (const r of runs) {
      const argv = r && Array.isArray(r.argv) ? r.argv.map(String) : [];
      if (!argv.length || !argv.every((a) => SAFE_ARG.test(a))) {
        notes.push('NOT RUN: a "run" entry has spaces or shell characters in argv; use a COMMANDS block instead.');
        continue;
      }
      const args = { command: argv.join(' ') };
      if (r.workdir && r.workdir !== '.') args.workdir = String(r.workdir);
      if (Number(r.timeoutMs) > 0) args.timeout = Number(r.timeoutMs);
      add('shell', args, args.command, Number(r.expect) > 0);
    }
  }

  const prose = String(text).replace(/```(?:json|agent-state)\s*\{[\s\S]*?"status"[\s\S]*?```/g, '').trim();
  let content = userFacingText(prose) || p.summary || (calls.length ? 'Running ' + calls.length + ' action(s).' : prose);
  if (!calls.length && notes.length) content += '\n\n' + notes.join('\n');
  return { content, calls, notes };
}

// How opencode words a failed tool result is NOT verified yet: these patterns are
// deliberately narrow, and the facade logs raw results so they can be corrected.
function isFailure(name, text) {
  const s = String(text || '').trim();
  if (/^(error\b|\[error\]|tool execution (failed|aborted)|the user (rejected|dismissed))/i.test(s)) return true;
  if (name !== 'shell') return false;
  return /\b(exit(ed)?( with)?( exit)?( code| status)?)\s*[:=]?\s*[1-9]\d*\b/i.test(s.slice(-300));
}

function createCursor() {
  const batches = new Map(); // sessionId -> { calls, pos, notes, seen }

  const issue = (b, seen) => {
    const call = b.calls[b.pos];
    call.id = 'call_prom_' + crypto.randomBytes(6).toString('hex');
    b.pos += 1;
    b.seen = seen;
    return { type: 'call', call };
  };
  const finish = (sid, b, extra) => {
    batches.delete(sid);
    const rest = b.calls.slice(b.pos).map((c) => 'NOT RUN: ' + c.what);
    return { type: 'report', notes: extra.concat(rest, b.notes) };
  };

  return {
    start(sid, plan, messages) {
      batches.delete(sid);
      if (!plan.calls.length) return null;
      const b = { calls: plan.calls, pos: 0, notes: plan.notes, seen: 0 };
      batches.set(sid, b);
      return issue(b, messages.length);
    },
    step(sid, messages) {
      const b = batches.get(sid);
      if (!b) return null;
      const last = b.calls[b.pos - 1];
      const at = messages.findIndex((m) => m.role === 'tool' && m.tool_call_id === last.id);
      if (at === -1) {
        if (messages.length === b.seen) return { type: 'call', call: last }; // provider retry
        return finish(sid, b, ['The action batch was interrupted before "' + last.what + '" reported.']);
      }
      if (messages.slice(at + 1).some((m) => m.role === 'user')) return finish(sid, b, []);
      const result = contentText(messages[at].content);
      const failed = isFailure(last.name, result);
      console.log('[v1-actions] ' + last.name + ' result (failed=' + failed + '): ' + JSON.stringify(result.slice(0, 300)));
      if (failed !== last.expectFail) return finish(sid, b, ['Stopped: "' + last.what + '" did not end as expected.']);
      if (b.pos < b.calls.length) return issue(b, messages.length);
      return finish(sid, b, []);
    },
    clear(sid) { batches.delete(sid); }
  };
}

module.exports = { planTurn, createCursor, isFailure };