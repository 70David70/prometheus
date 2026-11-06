// forge/js/prompts.js
// Prompt construction: context blocks, operating rules, output format,
// built-in templates, prompt building, and template dropdown population.

import { $ } from '../ui/dom.js';
import { getCurrentState } from './state.js';
import { fetchTools } from '../agent/bridge.js';

function section(title, body) {
  const text = String(body || "").trim();
  return text ? title + ":\n" + text : "";
}

function contextBlock(v) {
  return [
    section("PROJECT ROOT (absolute path on my machine)", v.projectPath),
    section("PROJECT BRIEF / CURRENT OBJECTIVE", v.project),
    section("ARCHITECTURE / IMPORTANT FILES / COMMANDS", v.manifest),
    section("DECISIONS / CONSTRAINTS / DO-NOTS", v.decisions),
    section("GOTCHAS / TESTING / VERIFICATION", v.gotchas),
    section("STATE / OPERATING PHILOSOPHY", v.philosophy)
  ].filter(Boolean).join("\n\n");
}

function commonRules() {
  return [
    "OPERATING RULES:",
    "- You do not have access to my machine, files, compiler, debugger, or browser.",
    "- I will run commands and paste results back to you.",
    "- Work in the smallest possible verifiable step.",
    "- Do not invent APIs, file paths, engine behavior, or library functions.",
    "- If you are uncertain, mark the uncertain part as UNVERIFIED instead of guessing.",
    "- Prefer complete files when the file is under about 200 lines.",
    "- For larger existing files, provide exact FILE / FIND / REPLACE blocks.",
    "- Include exact verification steps and expected output."
  ].join("\n");
}

function roleLine() {
  return "ROLE: You are my senior software engineer, game developer, and reverse engineer. You are careful, precise, and skeptical of your own assumptions.";
}

function noMachineLine() {
  return "You do not have access to my machine. I will be your hands. I will run commands, copy files, click buttons, and paste results.";
}

function agentOutputFormat() {
  return [
    "AGENT OUTPUT FORMAT (mandatory):",
    "IMPORTANT: Use EXACTLY the section headers below on their own lines. Do NOT use bullet points, dashes, or markdown formatting for section headers. Each section must start with the header name (e.g., 'STATUS:') at the beginning of a line.",
    "1. STATUS: one of READY, NEED_INFO, BLOCKED, or DONE. READY = you have a step for me to execute, INCLUDING asking me to load files (read_files) or running tools. NEED_INFO = ONLY when you need an ANSWER FROM ME (a decision or fact that cannot be found by reading files or running commands). NEVER use NEED_INFO to ask for files or tools.",
    "2. SUMMARY: one short paragraph.",
    "3. ASSUMPTIONS / UNVERIFIED: list uncertain APIs, paths, versions, or facts.",
    "4. PLAN STEP: the single smallest step you want executed now.",
    "5. FILES: if code changes are needed, output code blocks. Put the file path in the first comment line. Example: // FILE: scripts/player.gd. For formats without comments (JSON), put a line `FILE: path/to/file.json` directly before the code block. Paths are relative to the PROJECT ROOT. A code block with no file path will NOT be written.",
    "6. FIND/REPLACE: if modifying an existing file, output a fenced code block labeled patch. Inside it use exactly:",
    "   FILE: path/to/file",
    "   FIND:",
    "   exact old text",
    "   REPLACE:",
    "   exact new text",
    "7. COMMANDS: if commands must be run, output each command in its own shell block. The first line must be: # COMMAND: short label. You can add (expect <code>) or (expect failure) for expected failures. You can also add (verify \"substring\") to ensure the command's stdout/stderr contains a specific success message. Example: # COMMAND: run tests (verify \"ALL TESTS PASSED\"). CRITICAL: Do NOT use shell operators like &&, ||, pipes |, or redirection >, <. The local bridge security filter blocks these characters. Use simple, separate commands. CRITICAL: Each command runs in a new, stateless shell process. Do NOT use `cd` to change directories, as it will not persist to the next command. Always use paths relative to the project root.",
    "8. MANUAL ACTIONS: if I must click, configure, install, or observe something, list exact steps.",
    "9. VERIFICATION: how I know the step worked.",
    "10. MACHINE BLOCK: end with a fenced block named agent-state containing JSON with these keys: status, next_action, files, commands, questions, expected_verification, read_files, tool_calls.",
    "    - tool_calls: Use this array to invoke registered plugins/tools. Format: [{\"name\": \"tool_name\", \"arguments\": { ... }}].",
    "    - CRITICAL: If a registered tool exists for a task (except reading files, see 11), use `tool_calls` INSTEAD of a shell command. Paths inside tool_calls arguments MUST be ABSOLUTE (start with the PROJECT ROOT); relative paths do not resolve against the project.",
    "11. FILE AWARENESS: the FILE MANIFEST above shows the project tree. To see the contents of existing files, list their paths (relative to the PROJECT ROOT) in the read_files array of the machine block, e.g. \"read_files\": [\"myCowsay.c\", \"Makefile\"], and set STATUS to READY. I will load them and return them under RELEVANT CODE in my next message. Do this INSTEAD of a read tool, and send no other actions in that response (they would not be run).",
    "12. AUTOMATED TESTING: When implementing complex logic, write a small test script (e.g. test.py or test.js) that verifies the feature. The script should exit with 0 on success and non-zero on failure. Run it with: `# COMMAND: run tests`. If it fails, I will return the test output for you to diagnose.",
    "13. MEMORY CHECKPOINTS: This chat can be cut off at any time (rate limit, length limit). The project memory above is what the next chat starts from, so keep it current. In the first response AFTER my report confirms that a feature is finished, a bug is fixed, or a restructure is complete, also put a `memory` object in the MACHINE BLOCK: {\"memory\": {\"project\": \"...\", \"manifest\": \"...\", \"decisions\": \"...\", \"gotchas\": \"...\", \"state\": \"...\"}}. Include only the fields that changed, but each included field must be the COMPLETE new text (it replaces the old text). `state` must say what is done, what is in progress (for a large feature: which parts are finished and which remain), and the exact next step. Do NOT add memory after trivial steps, and never before the report confirms success.",
    "",
    "If STATUS is NEED_INFO, put each question on its own line under a QUESTIONS: header AND in the questions array of the machine block; ask only what you need. If STATUS is DONE, provide final verification and no further actions. One executable step only."
  ].join("\n");
}

const templates = {
  agent_start: {
    label: "🤖 Agent: Start / Continue",
    build: (v) => [
      roleLine(), noMachineLine(), "",
      "AGENT MODE: You are operating as a manual agent. I will execute your proposed actions, then return action results.",
      "", contextBlock(v), "",
      section("GOAL / OBJECTIVE", v.task), "",
      section("CONSTRAINTS", v.constraints), "",
      section("SESSION LOG", v.sessionLog), "",
      section("RELEVANT CODE", v.currentCode), "",
      section("LAST ERROR", v.errorLog), "",
      commonRules(), "",
      agentOutputFormat()
    ].join("\n")
  },
  agent_report: {
    label: "🤖 Agent: Report Results",
    build: (v) => [
      roleLine(), noMachineLine(), "",
      "AGENT MODE: Continuing existing loop. Do not restart plan unless invalid.",
      "", contextBlock(v), "",
      section("GOAL", v.task), "",
      section("SESSION LOG", v.sessionLog), "",
      section("ACTIONS PERFORMED / OUTPUT", v.errorLog), "",
      section("RELEVANT CODE", v.currentCode), "",
      section("CONSTRAINTS", v.constraints), "",
      commonRules(), "",
      agentOutputFormat(), "",
      "Continue from the last step. If successful, propose next step. If the report says 'DIAGNOSIS REQUIRED', you MUST analyze the error output, identify the root cause (e.g. syntax error, missing file, wrong path), and propose a corrected file or command. Do NOT blindly retry the exact same failing action."
    ].join("\n")
  },
  agent_reload: {
    label: "🔄 Reload: Resume in New Session",
    build: (v) => [
      roleLine(), noMachineLine(), "",
      "RELOAD MODE: You are resuming an existing agentic loop. The previous session",
      "was interrupted (rate limit, account switch, or user request). You have the",
      "full project context below.",
      "",
      "CRITICAL: Do NOT restart the plan. Do NOT ask for context you already have.",
      "Pick up exactly where the previous session left off.",
      "",
      contextBlock(v), "",
      section("GOAL / OBJECTIVE", v.task), "",
      section("CONSTRAINTS", v.constraints), "",
      section("SESSION LOG (history of actions taken)", v.sessionLog), "",
      section("RELEVANT CODE", v.currentCode), "",
      section("LAST ACTION / OUTPUT", v.errorLog), "",
      section("LAST KNOWN AGENT STATE", v.lastAgentState || "not available"), "",
      commonRules(), "",
      agentOutputFormat(), "",
      "RESUME INSTRUCTION:",
      "Continue from the last step. If the previous action was successful, propose",
      "the next smallest step. If it failed, diagnose first. Do NOT repeat work that",
      "was already completed in the SESSION LOG above."
    ].join("\n")
  },
  compact: {
    label: "💾 System: Compact Memory (Claude-style)",
    build: (v) => [
      roleLine(), noMachineLine(), "",

      "MEMORY COMPACT MODE (CLAUDE.md-style):",
      "The current task is DONE. Your ONLY job now is to update the project's long-term operating memory.",
      "Do NOT propose new work. Do NOT ask questions. Do NOT output files, patches, commands, or tool_calls unless explicitly required to update memory.",
      "",

      "Treat the memory as a concise instruction manual for the next AI session, not as a chat summary.",
      "Use the existing memory below and the SESSION LOG. Preserve valuable old information unless the session proved it wrong. Prune stale details.",
      "",

      "Update the MACHINE BLOCK `memory` object. Output complete replacement text for any field you include. Omit unchanged fields.",
      "",

      "Field rules:",
      "1. project:",
      "   - Project brief, stack, current state, and immediate objective.",
      "   - Imperative and factual.",
      "   - Maximum 8 lines.",
      "",
      "2. manifest:",
      "   - Important files, what each file does, and ownership boundaries.",
      "   - Include exact run/build/test commands if known.",
      "   - Use bullets.",
      "   - Maximum 40 lines.",
      "",
      "3. decisions:",
      "   - Accepted decisions, conventions, hard constraints, and DO-NOT rules.",
      "   - Include why when obvious.",
      "   - Use bullets.",
      "   - Maximum 30 lines.",
      "",
      "4. gotchas:",
      "   - Known traps, failed approaches, provider quirks, debugging lessons, and verification rules.",
      "   - Include testing expectations when known.",
      "   - Use bullets.",
      "   - Maximum 30 lines.",
      "",
      "5. state:",
      "   - Current implementation state, what was just completed, what is likely next.",
      "   - Do not invent unverified next steps.",
      "   - Maximum 10 lines.",
      "",

      "Memory quality rules:",
      "- Be high-signal. No vague advice.",
      "- Use exact file paths and exact commands when known.",
      "- Do not store secrets, tokens, or passwords.",
      "- Do not duplicate the session log.",
      "- Do not include temporary debugging noise unless it reveals a permanent lesson.",
      "- If something is unverified, mark it UNVERIFIED or omit it.",
      "",

      "Output format:",
      "STATUS: DONE",
      "SUMMARY: Memory compacted.",
      "MACHINE BLOCK: a fenced agent-state JSON block containing at least:",
      `{ "status": "DONE", "memory": { "project": "...", "manifest": "...", "decisions": "...", "gotchas": "...", "state": "..." } }`,
      "",

      "CURRENT MEMORY:",
      contextBlock(v), "",

      section("SESSION LOG TO COMPACT", v.sessionLog), "",
      section("LAST ERROR / OUTPUT", v.errorLog)
    ].join("\n")
  },
  agent_intake: {
    label: "🧠 Bootstrap: Interview Me",
    build: (v) => [
      roleLine(), noMachineLine(), "",
      "PROJECT BOOTSTRAP / INTAKE MODE:",
      "Your only job in this mode is to interview me so you can write my project's long-term memory. Do NOT write code, propose file changes, or run commands here.",
      "",
      "Interview me to build these four memory documents:",
      "1. PROJECT — engine/language, architecture, the overall goal, and current state.",
      "2. DECISIONS — allowed/forbidden libraries, conventions, and hard rules.",
      "3. GOTCHAS — past mistakes, traps, and things to avoid.",
      "4. FILE MANIFEST — the important files and what each one does.",
      "",
      "Interview rules:",
      "- Be FAST and lean. Ask at most 3 questions in your FIRST message.",
      "- After I answer those, write the final memory immediately using my answers plus sensible assumptions. Do not open a second round unless something is truly critical.",
      "- Strongly prefer making reasonable assumptions over asking. Only ask about things that would fundamentally change the project's direction.",
      "- If the FILE MANIFEST already shows the project tree, use it — do not ask me to describe files that are already listed.",
      "- If I say 'skip', 'you decide', or 'just finish', commit to assumptions and output the final memory right away.",
      "",
      "Output format EVERY turn:",
      "1. STATUS: NEED_INFO while interviewing, DONE when you are ready to write the memory.",
      "2. SUMMARY: one line on what you have learned so far.",
      "3. QUESTIONS: your questions (only while interviewing).",
      "4. MACHINE BLOCK: a fenced agent-state JSON block.",
      "   While interviewing: {\"status\":\"NEED_INFO\",\"questions\":[\"...\"]}",
      "   When finished: {\"status\":\"DONE\",\"memory\":{\"project\":\"...\",\"decisions\":\"...\",\"gotchas\":\"...\",\"manifest\":\"...\"}}",
      "",
      "Keep each memory value concise and dense — it will be pasted directly into long-term memory.",
      "",
      "Here is anything already recorded (may be empty on a fresh start):",
      contextBlock(v)
    ].join("\n")
  },
  universal: {
    label: "⚡ Universal Task",
    build: (v) => [
      roleLine(), noMachineLine(), "",
      contextBlock(v), "",
      section("GOAL", v.task), "",
      section("CONSTRAINTS", v.constraints), "",
      commonRules(), "",
      agentOutputFormat()
    ].join("\n")
  },
  feature: {
    label: "⚡ Game Feature",
    build: (v) => [
      roleLine(), noMachineLine(), "",
      contextBlock(v), "",
      section("FEATURE", v.task), "",
      section("CONSTRAINTS", v.constraints), "",
      section("EXISTING CODE", v.currentCode), "",
      commonRules(), "",
      agentOutputFormat()
    ].join("\n")
  },
  bug: {
    label: "⚡ Bug Fix",
    build: (v) => [
      roleLine(), noMachineLine(), "",
      contextBlock(v), "",
      section("BUG TASK", v.task), "",
      section("EXPECTED vs ACTUAL", v.constraints), "",
      section("RELEVANT CODE", v.currentCode), "",
      section("EXACT ERROR", v.errorLog), "",
      commonRules(), "",
      agentOutputFormat()
    ].join("\n")
  },
  review: {
    label: "⚡ Hostile Review",
    build: (v) => [
      roleLine(), noMachineLine(), "",
      contextBlock(v), "",
      section("REVIEW TASK", v.task), "",
      section("CODE TO REVIEW", v.currentCode), "",
      "You are a hostile reviewer. Find real problems.", "",
      agentOutputFormat()
    ].join("\n")
  },
  re_function: {
    label: "⚡ RE: Analyze Function",
    build: (v) => [
      roleLine(), noMachineLine(), "",
      contextBlock(v), "",
      "ETHICS: Assume legal right to analyze for modding/preservation.", "",
      section("OBJECTIVE", v.task), "",
      section("DECOMPILED CODE", v.currentCode), "",
      section("OBSERVATIONS", v.errorLog), "",
      commonRules(), "",
      agentOutputFormat()
    ].join("\n")
  }
};

// First sentence only, capped. Full MCP descriptions cost thousands of tokens per prompt.
function shortToolDesc(d) {
  const s = String(d || "").replace(/\s+/g, " ").trim();
  const first = s.split(/(?<=[.!?])\s/)[0] || s;
  return first.length > 220 ? first.slice(0, 217) + "..." : first;
}

export async function buildPrompt() {
  const state = getCurrentState();
  const pluginTemplate = window.CockpitAPI.getTemplate(state.template);
  const template = pluginTemplate || templates[state.template] || templates.agent_start;
  let promptText = template.build(state);

  // Fetch and inject registered tools
  let toolsSection = "";
  try {
    const tools = ['compact', 'agent_intake'].includes(state.template) ? [] : await fetchTools();
    if (Array.isArray(tools)) {
      if (tools.length > 0) {
        toolsSection = "\n\n### REGISTERED TOOLS (Plugin Capabilities)\n";
        toolsSection += "You have access to the following specialized tools. Use these INSTEAD of shell commands when applicable.\n";
        toolsSection += "To use a tool, add it to the `tool_calls` array in your MACHINE BLOCK, e.g. {\"name\": \"list_directory\", \"arguments\": {\"path\": \"<PROJECT ROOT>\"}}. Tool paths must be absolute. To read files use read_files (see 11), not a read tool.\n\n";
        for (const tool of tools.filter(t => !/DEPRECATED/i.test(t.description || ''))) {
          toolsSection += `- **${tool.name}**: ${shortToolDesc(tool.description)}\n`;
          if (tool.parameters && tool.parameters.properties) {
            const args = Object.entries(tool.parameters.properties)
              .map(([k, v]) => `  - ${k} (${v.type}${tool.parameters.required && tool.parameters.required.includes(k) ? ', required' : ''}${Array.isArray(v.enum) ? ', one of: ' + v.enum.join('|') : ''}): ${v.description || ''}`)
              .join('\n');
            if (args) toolsSection += args + '\n';
          }
        }
      }
    }
  } catch (e) {
    console.warn('[Prometheus] Failed to load tools for prompt:', e);
  }

  const finalPrompt = promptText + toolsSection;
  window.CockpitAPI.emit('promptBuilt', finalPrompt);
  return finalPrompt;
}

export function populateTemplateSelect() {
  const select = $("template");
  select.innerHTML = "";

  const agentGroup = document.createElement("optgroup");
  agentGroup.label = "🤖 Agent Loop";

  const directGroup = document.createElement("optgroup");
  directGroup.label = "⚡ Direct Tasks";

  Object.entries(templates).forEach(([key, template]) => {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = template.label;
    if (key.startsWith("agent_")) agentGroup.appendChild(option);
    else directGroup.appendChild(option);
  });

  select.appendChild(agentGroup);
  select.appendChild(directGroup);
  select.value = getCurrentState().template || "agent_start";
}

// Put in front of the first prompt sent into a brand-new chat.
export function newChatNotice() {
  return [
    "=== NEW CHAT ===",
    "This is a NEW chat session. You have no memory of earlier conversations about this project.",
    "The project memory below was loaded from PROMETHEUS.md, and the SESSION LOG lists what has already been done. Do not redo finished work; continue from the log.",
    "", ""
  ].join("\n");
}