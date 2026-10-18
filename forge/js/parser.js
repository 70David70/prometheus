// forge/js/parser.js
// Response parsing: extracts structured data from AI responses.
// Handles status/summary/plan sections, code blocks, FIND/REPLACE patches,
// shell commands, agent-state JSON, and requested file lists.
// Pure logic module — no DOM or state dependencies.

function addUniquePatch(arr, patch) {
  const exists = arr.some(x =>
    x.path === patch.path &&
    x.find === patch.find &&
    x.replace === patch.replace
  );
  if (!exists) arr.push(patch);
}

function parseFindReplaceBlocks(text) {
  const patches = [];
  if (!text) return patches;

  const regex = /FILE:\s*([^\r\n]+)\s*[\r\n]+FIND:\s*[\r\n]+([\s\S]*?)[\r\n]+REPLACE:\s*[\r\n]+([\s\S]*?)(?=[\r\n]+FILE:\s*[^\r\n]+[\r\n]+FIND:|$)/gi;
  let match;

  while ((match = regex.exec(text)) !== null) {
    patches.push({
      path: match[1].trim().replace(/^["'`]+|["'`]+$/g, ""),
      find: match[2].replace(/\s+$/, ""),
      replace: match[3].replace(/\s+$/, "")
    });
  }

  return patches;
}

// Strip scraper artifacts: leading language labels, leading line numbers, and trailing line numbers.
function cleanCodeBlock(code) {
  let lines = String(code).split(/\r?\n/);
  
  // 1. Strip leading language label (if present) + line numbers
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i++;
  if (i < lines.length && /^[a-z0-9+#_.-]{1,20}$/i.test(lines[i].trim())) {
    let j = i + 1, count = 0, expected = 1;
    while (j < lines.length) {
      const t = lines[j].trim();
      if (/^\d+$/.test(t) && parseInt(t, 10) === expected) { count++; expected++; j++; }
      else break;
    }
    if (count >= 2) {
      i = j; // Strip language label + line numbers
    } else if (/^(bash|shell|sh|javascript|js|python|py|json|c|cpp|java|ruby|rb|php|html|css|markdown|md|patch|diff|agent-state)$/i.test(lines[i].trim())) {
      i = i + 1; // Strip just the language label if it's a known language
    }
  }
  lines = lines.slice(i);

  // 2. Strip any remaining leading line numbers (in case language label was already stripped or missing)
  i = 0;
  while (i < lines.length && lines[i].trim() === "") i++;
  let count = 0, expected = 1;
  let j = i;
  while (j < lines.length) {
    const t = lines[j].trim();
    if (/^\d+$/.test(t) && parseInt(t, 10) === expected) { count++; expected++; j++; }
    else break;
  }
  if (count >= 2) lines = lines.slice(j);

  // 3. Strip trailing line numbers (scraper sometimes appends them at the end)
  let trailingNumberCount = 0;

  for (let i = lines.length - 1; i >= 0; i--) {
      if (!/^\d+$/.test(lines[i].trim())) break;
      trailingNumberCount++;
  }

  // A single numeric source line may be valid code.
  // Only strip a multi-line trailing run, which is more likely to be scraper noise.
  if (trailingNumberCount >= 2) {
      lines.splice(lines.length - trailingNumberCount, trailingNumberCount);
  }

  return lines.join("\n");
}

// Pull the agent-state machine block out of a code block, tolerating
// surrounding junk (scraped line numbers, missing language tag, etc.).
function extractAgentState(block) {
  const code = block.code || "";
  const langOk = block.lang === "json" || block.lang === "agent-state";
  const mentionsAgent = /"status"\s*:/.test(code) || /"next_action"\s*:/.test(code);
  if (!langOk && !mentionsAgent) return null;

  const start = code.indexOf("{");
  const end = code.lastIndexOf("}");
  if (start === -1 || end === -1 || end <= start) return null;

  let jsonStr = code.substring(start, end + 1);
  
  // Sanitize common scraper artifacts
  jsonStr = jsonStr
    .replace(/[\u2018\u2019]/g, "'")   // smart single quotes
    .replace(/[\u201C\u201D]/g, '"')   // smart double quotes
    .replace(/[\u2013\u2014]/g, '-')   // em/en dashes
    .replace(/[\u2026]/g, '...')       // ellipsis
    .replace(/[\u00A0]/g, ' ')         // non-breaking space
    .replace(/,\s*([\]}])/g, '$1');    // trailing commas (AI often adds these)

  try {
    const parsed = JSON.parse(jsonStr);
    if (!parsed || typeof parsed !== "object") return null;
    const hasStatus = parsed.status !== undefined;
    const hasAgentKey =
      parsed.next_action !== undefined || parsed.questions !== undefined ||
      parsed.files !== undefined || parsed.commands !== undefined ||
      parsed.expected_verification !== undefined || parsed.memory !== undefined ||
      parsed.read_files !== undefined;
    if (hasStatus && hasAgentKey) return parsed;
  } catch (e) {
    console.warn('[Parser] Agent state JSON parse failed:', e.message);
  }
  return null;
}

function inferFilename(code, lang, index) {
  const lines = String(code || "").split(/\r?\n/).slice(0, 10); // Check first 10 lines
  const joined = lines.join('\n');
  
  // 1. Explicit FILE: directive (most reliable)
  const fileMatch = joined.match(/(?:\/\/|#|\/\*|<!--)\s*(?:FILE|PATH|FILENAME)\s*[:=]\s*["']?([^"'\r\n]+)["']?/i);
  if (fileMatch && fileMatch[1]) {
    return { filename: fileMatch[1].trim().replace(/^[\/\\]+/, ""), isFallback: false };
  }
  
  // 2. Path-like first line (e.g., "// scripts/player.gd")
  const firstLine = lines[0] || "";
  const trimmed = firstLine.trim().replace(/^\u003C!--\s*/, "").replace(/\s*--\u003E$/, "");
  const pathMatch = trimmed.match(/^[\s\/\*#;<>-]*([A-Za-z0-9_\-.\/\\]+\.[A-Za-z0-9]{1,10})[\s*\/]*$/);
  if (pathMatch && pathMatch[1]) {
    return { filename: pathMatch[1].replace(/^[\/\\]+/, ""), isFallback: false };
  }
  
  // 3. Look for filename patterns in comments (e.g., "File: example.js")
  const fileInComment = joined.match(/(?:file|path|name)\s*[:=]\s*["']?([A-Za-z0-9_\-.]+\.[A-Za-z0-9]{1,10})["']?/i);
  if (fileInComment && fileInComment[1]) {
    return { filename: fileInComment[1], isFallback: false };
  }
  
  // 4. Look for class/module names that suggest a filename
  const classMatch = joined.match(/class\s+([A-Za-z_][A-Za-z0-9_]*)/);
  const moduleMatch = joined.match(/module\s+([A-Za-z_][A-Za-z0-9_]*)/);
  
  const extMap = {
    js: "js", ts: "ts", py: "py", gd: "gd", cs: "cs",
    html: "html", css: "css", json: "json", md: "md", sh: "sh",
    c: "c", cpp: "cpp", h: "h", java: "java", rb: "rb", php: "php"
  };
  
  const ext = extMap[String(lang || "").toLowerCase()] || "txt";
  
  if (classMatch && classMatch[1]) {
    return { filename: classMatch[1].toLowerCase() + '.' + ext, isFallback: false };
  }
  if (moduleMatch && moduleMatch[1]) {
    return { filename: moduleMatch[1].toLowerCase() + '.' + ext, isFallback: false };
  }
  
  // 5. Fallback to language-based extension
  return { filename: "code-" + (index + 1) + "." + ext, isFallback: true };
}

function parseFileList(text) {
  return String(text || "")
    .split(/\r?\n/)
    .map(function (l) { return l.trim(); })
    .map(function (l) { return l.replace(/^\s*(?:[-*•]\s+|\d+[.)]\s+)/, ""); })
    .map(function (l) { return l.replace(/^["'`]+|["'`]+$/g, ""); })
    .filter(function (l) { return l && l.length > 0 && !/^read\s*files\s*:?\s*$/i.test(l); });
}

export function parseAgentResponse(text) {
  const result = {
    status: "",
    summary: "",
    assumptions: "",
    plan: "",
    manualActions: "",
    verification: "",
    questions: "",
    files: [],
    commands: [],
    patches: [],
    agentState: null,
    readFiles: []
  };

     // Line-by-line parser: only recognize ``` at the start of a line as fences.
  const codeBlocks = [];
  const outsideFenceLines = [];
  const lines = String(text || "").split('\n');
  let currentBlock = null;
  
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    
    // Opening fence: ``` possibly with language tag
    if (!currentBlock && trimmed.startsWith('```')) {
      const lang = trimmed.slice(3).trim();
      currentBlock = { lang, lines: [] };
      continue;
    }
    
    // Closing fence: ``` alone on the line
    if (currentBlock && trimmed === '```') {
      codeBlocks.push({
        lang: currentBlock.lang,
        // FIX: Strip extension scraper artifacts (line numbers/language labels)
        code: cleanCodeBlock(currentBlock.lines.join('\n').replace(/\s+$/, ""))
      });
      currentBlock = null;
      continue;
    }
    
    // Add to current block
    if (currentBlock) {
    currentBlock.lines.push(line);
    } else {
        outsideFenceLines.push(line);
    }
  }

  codeBlocks.forEach((block, index) => {
    // Robustly detect the agent-state machine block even if the scraper
    // captured extra chrome (line numbers / language label) around the JSON.
    const agentCandidate = extractAgentState(block);
    if (agentCandidate) {
      result.agentState = agentCandidate;
      return;
    }

    const isCommand =
      block.lang === "shell" ||
      block.lang === "bash" ||
      block.lang === "sh" ||
      block.code.trim().startsWith("# COMMAND:");

        if (isCommand) {
      const lines = block.code.split("\n");
      let currentExpect = 0;
      let currentVerify = null;
      for (let line of lines) {
        line = line.trim();
        if (!line) continue;
        
        const cmdMatch = line.match(/^#\s*COMMAND:\s*.+?(?:\s*\(expect\s+(-?\d+|failure|success)\))?(?:\s*\(verify\s+"([^"]+)"\))?$/i);
        if (line.toUpperCase().startsWith("# COMMAND:")) {
          currentExpect = 0;
          currentVerify = null;
          if (cmdMatch) {
            if (cmdMatch[1]) {
              const val = cmdMatch[1].toLowerCase();
              if (val === 'failure') currentExpect = -1;
              else if (val === 'success') currentExpect = 0;
              else currentExpect = parseInt(val, 10);
            }
            if (cmdMatch[2]) {
              currentVerify = cmdMatch[2];
            }
          }
          continue;
        }
        
        // Skip other comment lines
        if (line.startsWith("#")) continue;
        
        result.commands.push({ text: line, expect: currentExpect, verify: currentVerify });
      }
      return;
    }

    const trimmedCode = block.code.trim();
    const startsAsPatch =
      /^FILE:\s*/i.test(trimmedCode) &&
      /FIND:/i.test(trimmedCode) &&
      /REPLACE:/i.test(trimmedCode);

    if (block.lang === "patch" || block.lang === "diff" || startsAsPatch) {
      const foundPatches = parseFindReplaceBlocks(block.code);
      if (foundPatches.length) {
        foundPatches.forEach(p => addUniquePatch(result.patches, p));
        return;
      }
    }

    const inferred = inferFilename(block.code, block.lang, index);
    result.files.push({
      filename: inferred.filename,
      isFallback: inferred.isFallback,
      code: block.code,
      lang: block.lang
    });
  });

  const textWithoutCodeBlocks = outsideFenceLines.join("\n");
  parseFindReplaceBlocks(textWithoutCodeBlocks).forEach(p => addUniquePatch(result.patches, p));

  let currentSection = null;
  const sections = {};
  let inCodeBlock = false;

    const knownHeaders = [
    "STATUS", "SUMMARY", "ASSUMPTIONS", "UNVERIFIED", "PLAN STEP",
    "PLAN", "FILES", "COMMANDS", "MANUAL ACTIONS", "VERIFICATION",
    "QUESTIONS", "MACHINE BLOCK", "PATCHES", "READ FILES"
  ];

  // Tolerant regex: handles "- STATUS:", "**STATUS:**", "### STATUS:", bullet points, etc.
    // Handles: "STATUS:", "- STATUS:", "**STATUS:**", "### STATUS:", "1. STATUS:"
    // Handles colons inside or outside bold markers: "**STATUS:**", "**STATUS**:", "STATUS:", etc.
  const headerRegex = new RegExp(`^(?:\\d+\\.\\s*)?(?:[-*•]\\s*)?(?:#{1,3}\\s*)?(?:\\*{1,2})?(${knownHeaders.join("|")})\\s*:?\\s*(?:\\*{1,2})?\\s*:?\\s*(.*)$`, "i");

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    if (line.trim().startsWith("```")) {
      inCodeBlock = !inCodeBlock;
      continue;
    }
    if (inCodeBlock) continue;

    const headerMatch = line.match(headerRegex);
    if (headerMatch) {
      currentSection = headerMatch[1].toUpperCase();
      if (currentSection === "PLAN") currentSection = "PLAN STEP";
      if (currentSection === "UNVERIFIED") currentSection = "ASSUMPTIONS";
      if (currentSection === "MACHINE BLOCK") currentSection = null;

      if (!sections[currentSection]) sections[currentSection] = [];
      if (headerMatch[2].trim()) sections[currentSection].push(headerMatch[2].trim());
    } else if (currentSection) {
      sections[currentSection].push(line);
    }
  }

  for (const [key, val] of Object.entries(sections)) {
    const content = val.join("\n").trim();
    if (key === "STATUS") result.status = content;
    else if (key === "SUMMARY") result.summary = content;
    else if (key === "ASSUMPTIONS") result.assumptions = content;
    else if (key === "PLAN STEP") result.plan = content;
    else if (key === "MANUAL ACTIONS") result.manualActions = content;
    else if (key === "VERIFICATION") result.verification = content;
    else if (key === "QUESTIONS") result.questions = content;
    else if (key === "READ FILES") result.readFilesText = content;
  }

  // Phase 7.5: merge requested files from machine block + READ FILES section
  const requested = [];
  if (result.agentState && Array.isArray(result.agentState.read_files)) {
    result.agentState.read_files.forEach(function (f) {
      if (typeof f === "string" && f.trim()) requested.push(f.trim());
    });
  }
  if (result.readFilesText) {
    parseFileList(result.readFilesText).forEach(function (f) { requested.push(f); });
  }
  result.readFiles = [...new Set(requested)];

  // Merge questions from agent-state if not already in text
  if (result.agentState && Array.isArray(result.agentState.questions) && !result.questions) {
    result.questions = result.agentState.questions.join('\n');
  }

  return result;
}