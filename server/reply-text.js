'use strict';
// server/reply-text.js — the part of a model reply a person should read in a chat UI.
// The model answers in a fixed protocol (STATUS / SUMMARY / FILES / PATCHES / COMMANDS / MACHINE BLOCK ...).
// A chat UI shows the SUMMARY (plus the questions when the model needs an answer), never the protocol itself.
// Actions (files, patches, commands, tool calls) are parsed separately and travel as tool calls.

const HEADERS = ['STATUS', 'SUMMARY', 'ASSUMPTIONS', 'UNVERIFIED', 'PLAN STEP', 'PLAN', 'FILES', 'PATCHES', 'FIND/REPLACE',
  'COMMANDS', 'MANUAL ACTIONS', 'VERIFICATION', 'QUESTIONS', 'MACHINE BLOCK', 'READ FILES'];
const NAMES = HEADERS.slice().sort((a, b) => b.length - a.length);   // longest first: "PLAN STEP" before "PLAN"
const CANON = { UNVERIFIED: 'ASSUMPTIONS', PLAN: 'PLAN STEP' };
const WITH_COLON = /^[\s>#*_`-]*([A-Za-z][A-Za-z /]*?)\s*[*_`]*\s*:\s*[*_`]*\s*(.*)$/;      // "SUMMARY: text", "**SUMMARY:** text"
const MARKDOWN = /^\s*(?:#{1,6}\s*|\*\*|__)\s*([A-Za-z][A-Za-z /]*?)\s*(?:\*\*|__)?\s*$/;   // "### SUMMARY", "**SUMMARY**"
const NATIVE_TOOL_NOISE = /^\s*Tool\s+\S+\s+does not exists?\.?\s*$/gim;                     // Qwen's failed native tool call

function headerName(raw) {
  const clean = String(raw).replace(/[*_`]/g, '').trim().toUpperCase().replace(/\s+/g, ' ');
  for (const h of NAMES) {
    if (!clean.startsWith(h)) continue;
    const rest = clean.slice(h.length).trim();
    if (!rest || /^[(\/\-\d]/.test(rest) || /^TO\s/.test(rest)) return CANON[h] || h;   // "PLAN B:" is prose, not a header
  }
  return null;
}

// Splits a reply into { name, lines } sections. A header-looking line inside a code fence is not a header.
function sections(text) {
  const out = [{ name: '', lines: [] }];
  let cur = out[0];
  let fence = false;
  const src = String(text == null ? '' : text).replace(/\r\n/g, '\n').replace(NATIVE_TOOL_NOISE, '');
  for (const line of src.split('\n')) {
    if (/^\s*```/.test(line)) fence = !fence;
    else if (!fence) {
      let m = WITH_COLON.exec(line);
      let name = m && headerName(m[1]);
      let rest = m ? m[2] : '';
      if (!name) { m = MARKDOWN.exec(line); name = m && headerName(m[1]); rest = ''; }
      if (name) {
        cur = { name, lines: [] };
        out.push(cur);
        if (rest.trim()) cur.lines.push(rest);
        continue;
      }
    }
    cur.lines.push(line);
  }
  return out;
}

const stripJsonTail = (s) => {
  const lines = String(s || '').split('\n');
  const cut = lines.findIndex((l) => /^\s*(\{|```)/.test(l));
  return (cut === -1 ? lines : lines.slice(0, cut)).join('\n').trim();
};

function userFacingText(reply) {
  const secs = sections(reply);
  const get = (n) => secs.filter((s) => s.name === n).map((s) => s.lines.join('\n').trim()).filter(Boolean).join('\n\n');
  const status = (get('STATUS').split('\n')[0] || '').toUpperCase();
  let text = get('SUMMARY');
  if (/NEED_INFO/.test(status)) {
    const q = stripJsonTail(get('QUESTIONS'));
    if (q) text = (text ? text + '\n\n' : '') + q;
  }
  if (!text) text = secs[0].lines.join('\n').trim();                 // no SUMMARY: whatever came before the first header
  if (!text) text = stripJsonTail(get('PLAN STEP'));                  // last resort: the plan step, never an action block
  return text.trim();
}

module.exports = { userFacingText, sections };