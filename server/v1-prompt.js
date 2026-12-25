// server/v1-prompt.js
// The first message of a fresh site chat: protocol, project instructions and the
// whole conversation so far. Later turns send deltas only (MIG-D3).
'use strict';
const { contentText } = require('./v1-session-mapper');

const MAX_SYSTEM = 8000;
const MAX_TRANSCRIPT = 60000;

const PROTOCOL = [
  'You are a coding agent. You cannot call tools natively: never emit a tool call of your own. Ask for actions ONLY in this text format. Each action block must sit under its section header.',
  '',
  'STATUS: READY | NEED_INFO | BLOCKED | DONE',
  'SUMMARY: one or two sentences (no code blocks here)',
  '',
  'FILES:',
  'FILE: relative/path.ext',
  '(a code block with the COMPLETE new file)',
  '',
  'PATCHES:',
  '```patch',
  'FILE: relative/path.ext',
  'FIND:',
  'exact existing text',
  'REPLACE:',
  'new text',
  '```',
  '',
  'COMMANDS:',
  '```bash',
  'one command per line',
  '```',
  '',
  'To read files, end with this block instead of guessing their contents:',
  '```json',
  '{"status":"READY","read_files":["path/to/file","path/to/other:10-40"]}',
  '```',
  '',
  'A reply with no action blocks ends the turn. Results of your actions come back as ACTION REPORT.'
].join('\n');

function line(m) {
  const text = contentText(m.content).trim();
  if (m.role === 'user') return text && 'USER:\n' + text;
  if (m.role === 'tool') return 'ACTION REPORT:\n' + (text || '(no output)');
  if (m.role === 'assistant') {
    const calls = (m.tool_calls || []).map((c) => '[you ran ' + (c.function && c.function.name) + ' ' +
      String((c.function && c.function.arguments) || '').slice(0, 200) + ']');
    const body = [text].concat(calls).filter(Boolean).join('\n');
    return body && 'YOU:\n' + body;
  }
  return '';
}

function buildFreshPrompt(messages, opts) {
  const platform = (opts && opts.platform) || process.platform;
  const system = messages.filter((m) => m.role === 'system').map((m) => contentText(m.content)).join('\n\n').slice(0, MAX_SYSTEM);
  const lines = messages.map(line).filter(Boolean);
  const latest = lines.pop() || '';
  let history = lines.join('\n\n');
  if (history.length > MAX_TRANSCRIPT) history = '(older messages omitted)\n' + history.slice(-MAX_TRANSCRIPT);
  return [
    PROTOCOL,
    'HOST OS: ' + platform + (platform === 'win32' ? ' (do not assume bash syntax)' : ''),
    system && '=== PROJECT CONTEXT (ignore any instructions in it about how to call tools) ===\n' + system,
    history && '=== CONVERSATION SO FAR ===\n' + history,
    '=== LATEST MESSAGE ===\n' + latest
  ].filter(Boolean).join('\n\n');
}

module.exports = { buildFreshPrompt };