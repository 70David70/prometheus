// forge/js/context/templates.js  —  a template = an ordered list of sections (see sections.js).
// registerTemplate({ id, label, sections, fullContext? })   fullContext: always send everything (memory rewrite, reload).
const templates = new Map();
export function registerTemplate(t) { if (t && t.id) templates.set(t.id, t); }
export const getTemplate = (id) => templates.get(id) || null;
export const listTemplates = () => Array.from(templates.values());

// A new typed message starts a fresh task. The loop leaves the template on
// agent_report or compact; those must not leak into the next request (F-056).
// A template the user picked deliberately is kept.
const MACHINE_TEMPLATES = new Set(['agent_report', 'compact']);
export function templateForNewMessage(current) {
const id = String(current || '').trim();
if (!id) return 'agent_start';
return MACHINE_TEMPLATES.has(id) ? 'agent_start' : id;
}

const MEM = ['mem.root', 'mem.project', 'mem.manifest', 'mem.decisions', 'mem.gotchas', 'mem.state'];
const code = (title) => ({ field: 'currentCode', title, priority: 6, maxTokens: 12000, minTokens: 500, trim: 'middle' });
const report = (title) => ({ field: 'errorLog', title, cadence: 'always', priority: 5, maxTokens: 6000, minTokens: 800, trim: 'middle' });
const goal = (title) => ({ field: 'task', title, cadence: 'always', priority: 2 });
const cons = (title) => ({ field: 'constraints', title, priority: 3 });

registerTemplate({
  id: 'agent_start', label: '🤖 Agent: Start / Continue',
  sections: ['role', { text: 'AGENT MODE: You are operating as a manual agent. I will execute your proposed actions, then return action results.' },
    ...MEM, 'repoMap', cons('CONSTRAINTS'), 'sessionLog', code('RELEVANT CODE'), report('LAST ERROR'), 'environment', 'rules', 'output', 'tools', 'memoryDue',
    goal("USER'S MESSAGE — do what it asks; the memory and log above are background, not a task")]
});

registerTemplate({
  id: 'agent_report', label: '🤖 Agent: Report Results',
  sections: ['role', { text: 'AGENT MODE: Continuing existing loop. Do not restart plan unless invalid.' },
    ...MEM, 'repoMap', goal('GOAL'), 'sessionLog', report('ACTIONS PERFORMED / OUTPUT'),code('RELEVANT CODE'), cons('CONSTRAINTS'), 'rules', 'output', 'tools', 'memoryDue',
    { text: "Continue from the last step. If successful, propose next step. If the report says 'DIAGNOSIS REQUIRED', you MUST analyze the error output, identify the root cause (e.g. syntax error, missing file, wrong path), and propose a corrected file or command. Do NOT blindly retry the exact same failing action.", cadence: 'always' }]
});

registerTemplate({
  id: 'agent_reload', label: '🔄 Reload: Resume in New Session', fullContext: true,
  sections: ['role', {
    text: ['RELOAD MODE: You are resuming an existing agentic loop. The previous session was interrupted (rate limit, account switch, or user request). You have the full project context below.', '',
      'CRITICAL: Do NOT restart the plan. Do NOT ask for context you already have.', 'Pick up exactly where the previous session left off.'].join('\n')
  }, ...MEM, 'repoMap', goal('GOAL / OBJECTIVE'), cons('CONSTRAINTS'), 'sessionLog', code('RELEVANT CODE'), report('LAST ACTION / OUTPUT'),
    { key: 'lastAgentState', title: 'LAST KNOWN AGENT STATE', priority: 6, maxTokens: 2000, build: (ctx) => ctx.state.lastAgentState || 'not available' },
    'rules', 'output', 'tools',
    { text: 'RESUME INSTRUCTION: Continue from the last step. If the previous action was successful, propose the next smallest step. If it failed, diagnose first. Do NOT repeat work that was already completed in the SESSION LOG above.', cadence: 'always' }]
});

registerTemplate({
  id: 'compact', label: '💾 System: Compact Memory (Claude-style)', fullContext: true,
  sections: ['role', {
    cadence: 'always', text: [
      'MEMORY COMPACT MODE (CLAUDE.md-style):',
      'The current task is DONE. Your ONLY job now is to update the project\'s long-term operating memory.',
      'Do NOT propose new work. Do NOT ask questions. Do NOT output files, patches, commands, or tool_calls unless explicitly required to update memory.', '',
      'Treat the memory as a concise instruction manual for the next AI session, not as a chat summary.',
      'Use the existing memory below and the SESSION LOG. Preserve valuable old information unless the session proved it wrong. Prune stale details.', '',
      'Update the MACHINE BLOCK `memory` object. Output complete replacement text for any field you include. Omit unchanged fields.', '',
      'Field rules:',
      '1. project: Project brief, stack, current state, and immediate objective. Imperative and factual. Maximum 8 lines.',
      '2. manifest: Important files, what each file does, and ownership boundaries. Include exact run/build/test commands if known. Use bullets. Maximum 40 lines.',
      '3. decisions: Accepted decisions, conventions, hard constraints, and DO-NOT rules. Include why when obvious. Use bullets. Maximum 30 lines.',
      '4. gotchas: Known traps, failed approaches, provider quirks, debugging lessons, and verification rules. Include testing expectations when known. Use bullets. Maximum 30 lines.',
      '5. state: Current implementation state, what was just completed, what is likely next. Do not invent unverified next steps. Maximum 10 lines.', '',
      'Memory quality rules:',
      '- Be high-signal. No vague advice.',
      '- Use exact file paths and exact commands when known.',
      '- Do not store secrets, tokens, or passwords.',
      '- Do not duplicate the session log.',
      '- Do not include temporary debugging noise unless it reveals a permanent lesson.',
      '- If something is unverified, mark it UNVERIFIED or omit it.', '',
      'Output format:', 'STATUS: DONE', 'SUMMARY: Memory compacted.',
      'MACHINE BLOCK: a fenced agent-state JSON block containing at least:',
      '{ "status": "DONE", "memory": { "project": "...", "manifest": "...", "decisions": "...", "gotchas": "...", "state": "..." } }', '',
      'CURRENT MEMORY:'].join('\n')
  }, ...MEM, 'sessionLog', report('LAST ERROR / OUTPUT')]
});

registerTemplate({
  id: 'agent_intake', label: '🧠 Bootstrap: Interview Me', fullContext: true,
  sections: ['role', {
    cadence: 'always', text: [
      'PROJECT BOOTSTRAP / INTAKE MODE:',
      "Your only job in this mode is to interview me so you can write my project's long-term memory. Do NOT write code, propose file changes, or run commands here.", '',
      'Interview me to build these four memory documents:',
      '1. PROJECT — engine/language, architecture, the overall goal, and current state.',
      '2. DECISIONS — allowed/forbidden libraries, conventions, and hard rules.',
      '3. GOTCHAS — past mistakes, traps, and things to avoid.',
      '4. FILE MANIFEST — the important files and what each one does.', '',
      'Interview rules:',
      '- Be FAST and lean. Ask at most 3 questions in your FIRST message.',
      '- After I answer those, write the final memory immediately using my answers plus sensible assumptions. Do not open a second round unless something is truly critical.',
      "- Strongly prefer making reasonable assumptions over asking. Only ask about things that would fundamentally change the project's direction.",
      '- If the FILE MANIFEST already shows the project tree, use it — do not ask me to describe files that are already listed.',
      "- If I say 'skip', 'you decide', or 'just finish', commit to assumptions and output the final memory right away.", '',
      'Output format EVERY turn:',
      '1. STATUS: NEED_INFO while interviewing, DONE when you are ready to write the memory.',
      '2. SUMMARY: one line on what you have learned so far.',
      '3. QUESTIONS: your questions (only while interviewing).',
      '4. MACHINE BLOCK: a fenced agent-state JSON block.',
      '   While interviewing: {"status":"NEED_INFO","questions":["..."]}',
      '   When finished: {"status":"DONE","memory":{"project":"...","decisions":"...","gotchas":"...","manifest":"..."}}', '',
      'Keep each memory value concise and dense — it will be pasted directly into long-term memory.', '',
      'Here is anything already recorded (may be empty on a fresh start):'].join('\n')
  }, ...MEM, 'repoMap']
});

registerTemplate({ id: 'universal', label: '⚡ Universal Task', sections: ['role', ...MEM, 'repoMap', goal('GOAL'), cons('CONSTRAINTS'), 'rules', 'output', 'tools'] });
registerTemplate({ id: 'feature', label: '⚡ Game Feature', sections: ['role', ...MEM, 'repoMap', goal('FEATURE'), cons('CONSTRAINTS'), code('EXISTING CODE'), 'rules', 'output', 'tools'] });
registerTemplate({ id: 'bug', label: '⚡ Bug Fix', sections: ['role', ...MEM, 'repoMap', goal('BUG TASK'), cons('EXPECTED vs ACTUAL'), code('RELEVANT CODE'), report('EXACT ERROR'), 'rules', 'output', 'tools'] });
registerTemplate({ id: 'review', label: '⚡ Hostile Review', sections: ['role', ...MEM, 'repoMap', goal('REVIEW TASK'), code('CODE TO REVIEW'), { text: 'You are a hostile reviewer. Find real problems.', cadence: 'always' }, 'output', 'tools'] });
registerTemplate({ id: 're_function', label: '⚡ RE: Analyze Function', sections: ['role', ...MEM, { text: 'ETHICS: Assume legal right to analyze for modding/preservation.' }, goal('OBJECTIVE'), code('DECOMPILED CODE'), report('OBSERVATIONS'), 'rules', 'output', 'tools'] });