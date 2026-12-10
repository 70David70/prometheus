// forge/js/core/parser.js
// AST-Based Response Parser using `marked`.
// Replaces fragile regex with structured token walking.

import { marked } from 'marked';

// Narrative sections: code blocks here are examples/expected output, not actions.
const NON_ACTION_SECTIONS = new Set(['SUMMARY', 'ASSUMPTIONS', 'VERIFICATION', 'MANUAL ACTIONS', 'QUESTIONS']);
// A line like "FILE: package.json" (optionally bold/backticked) before a code block.
const FILE_HINT_RE = /^[*_`\s>#\/-]*FILE\s*:[*_\s]*[`"']?([^`"'\s*]+)[`"']?[*_`\s]*$/i;

// A FILE hint written as a code comment on the first line of a block:
// "<!-- FILE: index.html -->", "// FILE: a.js", "# FILE: a.py", "/* FILE: a.css */".
const FILE_COMMENT_RE = /^\s*(?:<!--|\/\/|#|\/\*)\s*(?:FILE|PATH|FILENAME)\s*[:=]\s*["']?([^"'\r\n]+?)["']?\s*(?:-->|\*\/)?\s*$/i;
function fileCommentHint(line) {
  const m = String(line == null ? '' : line).match(FILE_COMMENT_RE);
  if (!m) return null;
  const name = m[1].replace(/\s*(?:-->|\*\/)\s*$/, '').trim();
  return name || null;
}

function addUniquePatch(arr, patch) {
  const exists = arr.some(x => x.path === patch.path && x.find === patch.find && x.replace === patch.replace);
  if (!exists) arr.push(patch);
}

function parseFindReplaceBlocks(text) {
  const patches = [];
  if (!text) return patches;
  const regex = /FILE:\s*([^\r\n]+)\s*[\r\n]+FIND:\s*[\r\n]+([\s\S]*?)[\r\n]+REPLACE:[ \t]*(?:[\r\n]+([\s\S]*?))?(?=[\r\n]+FILE:\s*[^\r\n]+[\r\n]+FIND:|$)/gi;
  let match;
  while ((match = regex.exec(text)) !== null) {
    patches.push({
      path: match[1].trim().replace(/^["'`]+|["'`]+$/g, ""),
      find: match[2].replace(/\s+$/, ""),
      replace: (match[3] || "").replace(/\s+$/, "")
    });
  }
  return patches;
}

function extractAgentState(block) {
  const code = block.code || "";
  const langOk = block.lang === "json" || block.lang === "agent-state";
  const mentionsAgent = /"status"\s*:/.test(code) || /"next_action"\s*:/.test(code);
  if (!langOk && !mentionsAgent) return null;

  const start = code.indexOf("{");
  const end = code.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;

  const rawJson = code.substring(start, end + 1);
  let jsonStr = rawJson
    .replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-').replace(/[\u2026]/g, '...')
    .replace(/[\u00A0]/g, ' ').replace(/,\s*([\]}])/g, '$1');

  try {
    let parsed;
    try { parsed = JSON.parse(rawJson); }   // valid JSON is never rewritten: typographic quotes inside values are legitimate
    catch (firstErr) { parsed = JSON.parse(jsonStr); }
    if (!parsed || typeof parsed !== "object") return null;
    const hasStatus = parsed.status !== undefined;
    const hasAgentKey = parsed.next_action !== undefined || parsed.questions !== undefined ||
      parsed.files !== undefined || parsed.commands !== undefined ||
      parsed.expected_verification !== undefined || parsed.memory !== undefined ||
      parsed.read_files !== undefined || parsed.tool_calls !== undefined;
    if (hasStatus && hasAgentKey) return parsed;
  } catch (e) {
    console.debug('[Parser] Agent state JSON parse failed:', e.message);
  }
  return null;
}

function inferFilename(code, lang, index) {
  const lines = String(code || "").split(/\r?\n/).slice(0, 10);
  const joined = lines.join('\n');

  const fileMatch = joined.match(/(?:\/\/|#|\/\*|<!--)\s*(?:FILE|PATH|FILENAME)\s*[:=]\s*["']?([^"'\r\n]+)["']?/i);
  if (fileMatch && fileMatch[1]) return { filename: fileMatch[1].trim().replace(/^[\/\\]+/, ""), isFallback: false };

  const firstLine = lines[0] || "";
  const trimmed = firstLine.trim().replace(/^\u003C!--\s*/, "").replace(/\s*--\u003E$/, "");
  // Strip markdown emphasis (bold/italic/code) before matching a path.
  const stripped = trimmed.replace(/^[*_`]+|[*_`]+$/g, "").trim();
  const pathMatch = stripped.match(/^[\s\/\*#;<>-]*([A-Za-z0-9_\-.\/\\]+\.[A-Za-z0-9]{1,10})[\s*\/]*$/);
  if (pathMatch && pathMatch[1]) return { filename: pathMatch[1].replace(/^[\/\\]+/, ""), isFallback: false };

  const fileInComment = joined.match(/(?:file|path|name)\s*[:=]\s*["']?([A-Za-z0-9_\-.]+\.[A-Za-z0-9]{1,10})["']?/i);
  if (fileInComment && fileInComment[1]) return { filename: fileInComment[1], isFallback: false };

  const classMatch = joined.match(/class\s+([A-Za-z_][A-Za-z0-9_]*)/);
  const moduleMatch = joined.match(/module\s+([A-Za-z_][A-Za-z0-9_]*)/);

  const extMap = { js: "js", ts: "ts", py: "py", gd: "gd", cs: "cs", html: "html", css: "css", json: "json", md: "md", sh: "sh", c: "c", cpp: "cpp", h: "h", java: "java", rb: "rb", php: "php" };
  const ext = extMap[String(lang || "").toLowerCase()] || "txt";

  if (classMatch && classMatch[1]) return { filename: classMatch[1].toLowerCase() + '.' + ext, isFallback: false };
  if (moduleMatch && moduleMatch[1]) return { filename: moduleMatch[1].toLowerCase() + '.' + ext, isFallback: false };

  return { filename: "code-" + (index + 1) + "." + ext, isFallback: true };
}

function parseFileList(text) {
  return String(text || "").split(/\r?\n/).map(l => l.trim())
    .map(l => l.replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/, ""))
    .map(l => l.replace(/^["'`]+|["'`]+$/g, ""))
    .filter(l => l && l.length > 0 && !/^read\s*files\s*:?\s*$/i.test(l));
}

export function parseAgentResponse(text) {
  const result = {
    status: "", summary: "", assumptions: "", plan: "",
    manualActions: "", verification: "", questions: "",
    files: [], commands: [], patches: [], agentState: null, readFiles: []
  };

  if (!text) return result;

  // Generate the Abstract Syntax Tree
  const tokens = marked.lexer(text);

  let currentSection = null;
  const sectionContent = {};
  let fileHint = null;

  const knownHeaders = [
    "STATUS", "SUMMARY", "ASSUMPTIONS", "UNVERIFIED", "PLAN STEP",
    "PLAN", "FILES", "COMMANDS", "MANUAL ACTIONS", "VERIFICATION",
    "QUESTIONS", "MACHINE BLOCK", "PATCHES", "READ FILES",
    // Headers from the output contract that carry no data for the app. Listing
    // them only stops their text being swallowed by the section before them.
    "FIND/REPLACE", "FILE AWARENESS", "AUTOMATED TESTING"
  ];

  function normalizeHeader(rawText) {
    // Strip markdown bold/italics and colons
    let clean = rawText.replace(/[*_]/g, '').replace(/:/g, '').trim().toUpperCase();
    if (clean === "PLAN") return "PLAN STEP";
    if (clean === "UNVERIFIED") return "ASSUMPTIONS";
    if (knownHeaders.includes(clean)) return clean;
    for (const h of knownHeaders) {
      if (!clean.startsWith(h)) continue;
      const rest = clean.slice(h.length).trim();
      if (!rest || /^[(\/\-\d]/.test(rest) || /^TO\s/.test(rest)) return h;
    }
    return null;
  }

  for (const token of tokens) {
    // 1. Detect Section Headers (Markdown Headings)
    if (token.type === 'heading') {
      const normalized = normalizeHeader(token.text);
      if (normalized) {
        currentSection = normalized;
        if (!sectionContent[currentSection]) sectionContent[currentSection] = [];
        continue;
      }
    }

    // 1b. Detect Section Headers (Plain Text Paragraphs like "STATUS: READY")
    // This handles cases where the AI omits the ### markdown prefix as instructed.
    if (token.type === 'paragraph') {
      // A paragraph can hold several header lines (no blank lines between them),
      // so check EVERY line, not just the first one.
      const lines = (token.text || token.raw || '').split(/\r?\n/);
      for (const line of lines) {
        const m = line.trim().match(/^([A-Z0-9\s\/]+?):\s*(.*)$/);
        const normalized = m ? normalizeHeader(m[1]) : null;
        if (normalized) {
          currentSection = normalized;
          if (!sectionContent[currentSection]) sectionContent[currentSection] = [];
          if (m[2].trim()) sectionContent[currentSection].push(m[2].trim());
        } else {
          const fh = line.match(FILE_HINT_RE);
          if (fh) fileHint = fh[1];
          if (currentSection) sectionContent[currentSection].push(line);
        }
      }
      continue;
    }

    // 2. Process Code Blocks (Files, Commands, Patches, JSON)
    if (token.type === 'code') {
      const lang = (token.lang || "").toLowerCase();
      const code = token.text; // marked gives us the raw code string, no scraper artifacts!

      // Agent State (JSON)
      if (lang === 'json' || lang === 'agent-state' || code.trim().startsWith('{')) {
        const agentState = extractAgentState({ lang, code });
        if (agentState) { result.agentState = agentState; continue; }
      }

      // Commands
      const announcedAsFile = !!fileHint || /^\s*#\s*(?:FILE|PATH)\s*:/i.test(code);
      if (!announcedAsFile && (lang === 'shell' || lang === 'bash' || lang === 'sh' || code.trim().startsWith('# COMMAND:'))) {
        // Shell advice in a narrative section ("VERIFICATION: run ./a.out") is not an
        // instruction to execute unless it carries the # COMMAND: marker.
        if (NON_ACTION_SECTIONS.has(currentSection) && !/^#\s*COMMAND:/im.test(code)) {
          sectionContent[currentSection].push(token.raw || '');
          continue;
        }
        const cmdLines = code.split('\n');
        let currentExpect = 0, currentVerify = null;
        for (let line of cmdLines) {
          line = line.trim();
          if (!line) continue;
          if (line.toUpperCase().startsWith('# COMMAND:')) {
            currentExpect = 0; currentVerify = null;
            const cmdMatch = line.match(/^#\s*COMMAND:\s*.+?(?:\s*\(expect\s+(-?\d+|failure|success)\))?(?:\s*\(verify\s+"([^"]+)"\))?$/i);
            if (cmdMatch) {
              if (cmdMatch[1]) {
                const val = cmdMatch[1].toLowerCase();
                if (val === 'failure') currentExpect = -1;
                else if (val === 'success') currentExpect = 0;
                else currentExpect = parseInt(val, 10);
              }
              if (cmdMatch[2]) currentVerify = cmdMatch[2];
            }
            continue;
          }
          if (line.startsWith('#')) continue;
          result.commands.push({ text: line, expect: currentExpect, verify: currentVerify });
          currentExpect = 0; currentVerify = null;   // metadata belongs to ONE command
        }
        continue;
      }

      // Patches
      if (lang === 'patch' || lang === 'diff' || (code.trim().startsWith('FILE:') && code.includes('FIND:') && code.includes('REPLACE:'))) {
        const foundPatches = parseFindReplaceBlocks(code);
        foundPatches.forEach(p => addUniquePatch(result.patches, p));
        continue;
      }

      // Files
      // Blocks inside narrative sections are examples/expected output, not files
      // (unless an explicit "FILE: path" line announced them).
      if (NON_ACTION_SECTIONS.has(currentSection) && !fileHint) {
        sectionContent[currentSection].push(token.raw || '');
        continue;
      }
      // PLAN STEP is a one-line plan, not a file list: an UNNAMED snippet there is an example.
      if (currentSection === 'PLAN STEP' && !fileHint && !fileCommentHint(String(code).split(/\r?\n/)[0])) {
        sectionContent[currentSection].push(token.raw || '');
        continue;
      }
      // A first-line comment FILE hint names the file AND is stripped from the      // written content, so "// FILE:" never lands inside a .py file as code.
      let fileCode = code;
      const commentHint = fileCommentHint(String(code).split(/\r?\n/)[0]);
      if (commentHint) fileCode = String(code).split(/\r?\n/).slice(1).join('\n');
      const inferred = inferFilename(fileCode, lang, result.files.length);
      if (commentHint) { inferred.filename = commentHint; inferred.isFallback = false; }
      else if (inferred.isFallback && fileHint) { inferred.filename = fileHint; inferred.isFallback = false; }
      
      // GUARD: Reject filenames that contain code-expression characters.
      // This catches AI hallucinations like "FILE: path.join(__dirname, 'server.js')"
      // which would otherwise create a junk file named "path.join" or similar.
      if (!inferred.isFallback && /[(){}[\]'"`\s]/.test(inferred.filename)) {
        inferred.isFallback = true;
        const ext = (inferred.filename && inferred.filename.includes('.')) 
          ? inferred.filename.split('.').pop() 
          : (lang || "txt");
        inferred.filename = "code-" + (result.files.length + 1) + "." + ext;
      }

      fileHint = null;
      result.files.push({ filename: inferred.filename, isFallback: inferred.isFallback, code: fileCode, lang: lang });
      continue;
    }

    // 3. Append text to current section
    if (currentSection) {
      sectionContent[currentSection].push(token.raw || token.text || '');
    }
  }

  // Map section content to result object
  for (const [key, val] of Object.entries(sectionContent)) {
    const content = val.join('\n').trim();
    if (key === "STATUS") result.status = content;
    else if (key === "SUMMARY") result.summary = content;
    else if (key === "ASSUMPTIONS") result.assumptions = content;
    else if (key === "PLAN STEP") result.plan = content;
    else if (key === "MANUAL ACTIONS") result.manualActions = content;
    else if (key === "VERIFICATION") result.verification = content;
    else if (key === "QUESTIONS") result.questions = content;
    else if (key === "READ FILES") result.readFilesText = content;
  }

  // Recovery: if the capture lost the ``` fences, the machine block arrives as
  // plain text. Find the JSON object around "status" and parse it anyway.
  let recovered = false;
  if (!result.agentState) {
    const at = text.search(/"status"\s*:/);
    if (at !== -1) {
      const open = text.lastIndexOf('{', at);
      const close = text.lastIndexOf('}');
      if (open !== -1 && close > open) {
        const st = extractAgentState({ lang: 'json', code: text.slice(open, close + 1) });
        if (st) { result.agentState = st; recovered = true; }
      }
    }
  }

  // Command recovery: models sometimes omit the ```bash fences and put the
  // commands only in the MACHINE BLOCK. The machine block is part of the same
  // output contract, and every command still passes the bridge whitelist /
  // blocklist / forbidden-character checks, so this does not weaken safety.
  // Only used when NO fenced commands were found, so a normal reply can never
  // run the same command twice.
  if (result.commands.length === 0 && result.agentState && Array.isArray(result.agentState.commands)) {
    for (const c of result.agentState.commands) {
      const text = typeof c === 'string'
        ? c
        : (c && typeof c.text === 'string' ? c.text : (c && typeof c.command === 'string' ? c.command : ''));
      if (text.trim()) result.commands.push({ text: text.trim(), expect: 0, verify: null });
    }
  }

  // Merge requested files and questions
  const requested = [];
  if (result.agentState && Array.isArray(result.agentState.read_files)) {
    result.agentState.read_files.forEach(f => { if (typeof f === "string" && f.trim()) requested.push(f.trim()); });
  }
  if (result.readFilesText) {
    parseFileList(result.readFilesText).forEach(f => requested.push(f));
  }
  result.readFiles = [...new Set(requested)];

  if (result.agentState && Array.isArray(result.agentState.questions) && !result.questions) {
    result.questions = result.agentState.questions.join('\n');
  }

  // A recovered block was also swallowed into the QUESTIONS text. Prefer the
  // structured list; otherwise cut the text at the first JSON-looking line.
  if (recovered) {
    const qs = Array.isArray(result.agentState.questions)
      ? result.agentState.questions.filter(q => typeof q === 'string' && q.trim())
      : [];
    if (qs.length) {
      result.questions = qs.join('\n');
    } else {
      const lines = (result.questions || '').split('\n');
      const cut = lines.findIndex(l => /^\s*[{`]/.test(l));
      result.questions = (cut === -1 ? lines : lines.slice(0, cut)).join('\n').trim();
    }
  }

  return result;
}