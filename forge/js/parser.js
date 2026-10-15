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

// Strip scraper artifacts: a leading bare language label followed by a run
// of ascending line numbers (e.g. "json\n1\n2\n3\n...").
function cleanCodeBlock(code) {
  const lines = String(code).split(/\r?\n/);
  let i = 0;
  while (i < lines.length && lines[i].trim() === "") i++;
  if (i < lines.length && /^[a-z0-9+#_.-]{1,20}$/i.test(lines[i].trim())) {
    let j = i + 1, count = 0, expected = 1;
    while (j < lines.length) {
      const t = lines[j].trim();
      if (/^\d+$/.test(t) && parseInt(t, 10) === expected) { count++; expected++; j++; }
      else break;
    }
    if (count >= 2) i = j;
  }
  return lines.slice(i).join("\n");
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

  try {
    const parsed = JSON.parse(code.substring(start, end + 1));
    if (!parsed || typeof parsed !== "object") return null;
    const hasStatus = parsed.status !== undefined;
    const hasAgentKey =
      parsed.next_action !== undefined || parsed.questions !== undefined ||
      parsed.files !== undefined || parsed.commands !== undefined ||
      parsed.expected_verification !== undefined || parsed.memory !== undefined;
    if (hasStatus && hasAgentKey) return parsed;
  } catch (e) {}
  return null;
}

function inferFilename(code, lang, index) {
  let firstLine = String(code || "").split(/\r?\n/)[0] || "";
  let trimmed = firstLine.trim();

  trimmed = trimmed.replace(/^\u003C!--\s*/, "").replace(/\s*--\u003E$/, "");
  trimmed = trimmed.replace(/^\/\*\s*/, "").replace(/\s*\*\/$/, "");
  trimmed = trimmed.replace(/^\/\//, "").replace(/^#/, "");
  trimmed = trimmed.trim();

  const explicit = trimmed.match(/(?:filename|file|path)\s*[:=]\s*["']?([^"'\r\n]+)["']?/i);
  if (explicit && explicit[1]) return explicit[1].trim();

  const pathLike = trimmed.match(/^[\s\/\*#;<>-]*([A-Za-z0-9_\-./\\]+\.[A-Za-z0-9]{1,10})[\s*\/]*$/);
  if (pathLike && pathLike[1]) return pathLike[1];

  const extMap = {
    js: "js", ts: "ts", py: "py", gd: "gd", cs: "cs",
    html: "html", css: "css", json: "json", md: "md", sh: "sh"
  };

  const ext = extMap[String(lang || "").toLowerCase()] || "txt";
  return "code-" + (index + 1) + "." + ext;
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

  const blockRegex = /```([\w+#.-]*)\r?\n?([\s\S]*?)```/g;
  let match;
  const codeBlocks = [];

  while ((match = blockRegex.exec(text)) !== null) {
    codeBlocks.push({
      lang: match[1] || "",
      code: cleanCodeBlock(String(match[2] || "").replace(/\s+$/, ""))
    });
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

    result.files.push({
      filename: inferFilename(block.code, block.lang, index),
      code: block.code,
      lang: block.lang
    });
  });

  const textWithoutCodeBlocks = text.replace(/```[\s\S]*?```/g, "");
  parseFindReplaceBlocks(textWithoutCodeBlocks).forEach(p => addUniquePatch(result.patches, p));

  const lines = text.split(/\r?\n/);
  let currentSection = null;
  const sections = {};
  let inCodeBlock = false;

  const knownHeaders = [
    "STATUS", "SUMMARY", "ASSUMPTIONS", "UNVERIFIED", "PLAN STEP",
    "PLAN", "FILES", "COMMANDS", "MANUAL ACTIONS", "VERIFICATION",
    "QUESTIONS", "MACHINE BLOCK", "PATCHES", "READ FILES"
  ];

  const headerRegex = new RegExp(`^(?:#+\\s*)?(${knownHeaders.join("|")})\\s*:?\\s*(.*)$`, "i");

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

  return result;
}