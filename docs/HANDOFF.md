PROMETHEUS — MASTER ENGINEERING HANDOFF
=======================================
Revision: 39
Updated: 2026-11-29 (rev 39: Phase 18 permission system COMPLETE — native out-of-project WRITES,
READS and PATCHES all work end-to-end; manual-mode prompt; mode switch; /add-dir; Settings
panel; frontend 41/41; bridge 33/33; Qwen gates (write + read) passed.
rev 37: web-dev Phase 8 network mocking complete [web_mock; §31.16];
Phase 9 chore-turn elimination complete [web_scenario {reload:true}; §31.17];
deterministic suite 79/79; Qwen gates passed; replMode bug fixed [§10 RESOLVED];
permission system design approved [§31.18].
rev 36: handoff cleanup; Phase 7 follow-ups closed; reload-race probe completed.
rev 35: pidfile + orphan reap for managed processes; parser FILE-hint guard
against code expressions; web_process output cursor fix; web_scenario expect error message
improved.
rev 34: web-dev Phase 7 process management complete [web_process;
§31.15]; deterministic suite 64/64; Qwen gate passed; explicit output-cursor fix; expect
error message improved; approval gate args shown.
rev 33: web-dev Phase 6 framework awareness complete [web_project_info;
§31.14]; deterministic suite 55/55; Qwen gate passed; two findings recorded [explicit
web_reload + scenario race; a bare wait step is not a sleep] (§10 P3).
rev 32: web-dev Phase 5 quality gate complete [web_audit + web_responsive;
§31.13]; deterministic suite 50/50; Qwen gate passed; FILES-or-patch exclusivity guidance added
after a double-write observation [§24.6].
rev 31: web-dev Phase 4 `web_scenario` complete [flow runner, crash=fail,
auto-reload settle gate; §31.12]; deterministic suite 46/46; Qwen regression exposed a
patch+scenario auto-reload race, fixed and test-covered.
rev 30: web-dev Phase 3 debugger complete [pause watchdog, auto-trap,
auto-capture crime-scene reports, web_debug/web_debug_wait, §31.11]; deterministic suite 41/41.
rev 29: web-dev Phase 2.5 complete [push snapshots, web_serve, auto-reload,
auto-present, web_open dir]; native-vs-MCP write guidance in the prompt; consolidated duplicated
status text; source re-checked against content-chat, dom-utils, background, parser, main, launcher.
rev 28: capture truncation fix [Phase B], parser FILE-hint fix, duplicate tool rows fixed.
rev 27: browser-control plane + web-dev phases 0-2 [§31]. rev 26: bridge file access, TUI handling [§30].)

Status: Chrome-only. Real Chrome + an MV3 extension drives the AI pages; a local Node server serves
Forge and executes tools. Electron is deleted; there is no fallback shell. Hidden-tab throttling is
solved (§28.3). Tall virtualized code blocks are captured in full (§31.8).
One command runs everything: node scripts/launch-chrome.js   (alias: npm start)
Diagnostics dashboard: extension toolbar icon.
LICENSE: dual PolyForm (Noncommercial OR Small Business), see §2H.

PURPOSE OF THIS FILE
--------------------
Continuity document for future AI sessions. Read it before proposing or changing code. It records
the product goals, architecture, decisions, components, known defects, debugging lessons, test
status and roadmap.

The current source files and observed test results are authoritative. Where this file disagrees
with them, trust the source and fix this file. Update it whenever a finding is confirmed, a fix
lands, a test changes status, or a decision is made. Mark anything unverified as UNVERIFIED.

READING ORDER FOR A NEW SESSION: §2 (rules), §17.1 (how to work with the user), §4 (repo layout),
then the section for the area you will touch: §22 UI, §20 providers/memory, §18 agents, §28 Chrome
driver, §30 bridge file access, §31 web-dev plugin and browser control.

===============================================================================
1. PRODUCT IDEA AND ORIGINAL MOTIVATION
===============================================================================

Prometheus began as a workaround: the user has access to free AI chat websites and wants real
agentic workflows without paid model APIs.

    agentic work = plan -> act -> observe -> correct -> repeat

When a chat service has no agent API, Prometheus supplies local memory, structured requests and
responses, bounded file access, command execution, verification, and a way to feed results back
into the chat. The AI supplies reasoning; Prometheus and the user supply tools, environment,
observation and control.

It must remain a general tool, not installed inside any target project. Forge is the workbench;
target projects are separate directories the user selects.

===============================================================================
2. ENGINEERING PHILOSOPHY — NON-NEGOTIABLE GUIDELINES
===============================================================================

A. Reliability before new features
Do not expand capabilities while the current loop has unverified failure modes. A feature is not
complete because the happy path worked once. Define expected behavior, failure behavior and
regression tests.

B. Small, evidence-driven changes
Inspect the actual current files before editing. One coherent change at a time. Preserve
uncommitted work; never reset, overwrite or clean the repository without explicit permission.

C. Extensibility through interfaces, not scattered special cases
Provider-specific selectors, URLs and state detection belong in providers/<name>/ (adapter.js data,
dom-hooks.js behavior, metadata.js). Generic orchestration belongs in the core. Never hardcode a
provider fact (a URL, class name, project behavior) in server/, agent-page/ or forge/. Do not
hardcode plugin logic into the core.

D. Explicit state and explicit failure
Do not infer success from an empty error field, a visible composer, or an AI-provided DONE.
Unknown status must not silently become success.

E. Safe defaults and safety invariants
Keep command/path checks restrictive. Do not weaken server validation to let the AI use blocked
shell syntax. `new Function` plugin loading is not a sandbox. Keep the server on loopback.

F. Deliberate diagnosis before code (added after the Qwen Dock incident)
For hard UI, extension or provider-DOM bugs:
1. Identify the runtime environment first.
2. Separate observed evidence from interpretation.
3. State competing hypotheses.
4. Request or design the smallest diagnostic that distinguishes them.
5. Change one mechanism at a time.
6. No speculative fallbacks that mask the original failure.
7. No rapid sequence of increasingly complex patches without confirming why the previous one failed.
8. Diagnostic scripts need node limits, time limits, cycle guards and yielding.

G. Verify claims about code you have not seen
A review once claimed code was dead that a provider hook actually used (`D.realClick`). Before
deleting anything, grep for users across forge/, server/, agent-page/, extension/, providers/ and
plugins/ (exclude extension/ai-bundle.js, which is generated). Say "unverified" about files you
could not read.

H. License and ownership (decided 2026-11-01)
Source-available, dual-licensed: PolyForm Noncommercial 1.0.0 OR PolyForm Small Business 1.0.0.
Individuals and small businesses are free, including selling what they build WITH Prometheus;
large companies need a separate license from the author.
- Do not copy GPL/AGPL or otherwise incompatible code into the repo.
- Keep sole copyright: the README says contributors agree the author may relicense.
- Do not suggest switching to MIT/Apache. Do not mention money in the README (user preference).
  The sponsor button comes from .github/FUNDING.yml (GitHub reads only that exact, case-sensitive path).
- Files: LICENSE (header + both official PolyForm texts, unmodified), README.md, .github/FUNDING.yml.

===============================================================================
3. PROJECT HISTORY (condensed)
===============================================================================

Phases 0-7: single-file prompt helper -> modular ES-module frontend + MV3 extension transport +
local Node bridge. Phase 8: agentic loop (auto-parse/execute/report, approval gate, retries,
failure signatures, STOP). Phase 9: reliability sprint (expected exit codes, verification,
requestId correlation, phase state machine, context reload, structural completion check).
Phase 10: nanostores store, marked-based parser, SSE push, Qwen Dock, dock guard. Phase 11:
IndexedDB offloading, Fastify bridge, adapters as pure data. Phase 12: plugin manifests,
capability registry, AI-native tool_calls. Phase 13: MCP client plugin, async plugin init,
per-plugin node_modules. Phase 14: Electron migration (superseded).

2026-10-31  DeepSeek provider, length-limit recovery, memory auto-compact (§20).
2026-11-01  Full code review, provider folders, agent-id refactor, new-session detection,
            memory checkpoints.
2026-11-04/06 Forge UI overhaul (§22): layout, start screen, action cards, drawer, event rows,
            slash commands, palette, chat search, context meter, theme folders. Trusted typing,
            click deadline (§23).
2026-11-07/08 Prompt pipeline rebuilt (§24). DeepSeek account banned (§25). Qwen create-project
            dock bug fixed. Decision: migrate to real Chrome (§27).
2026-11-14  Chrome driver built; throttling solved; diagnostics dashboard (§28).
2026-11-15  Driver bugs fixed; ELECTRON DELETED; repository restructured (§29).
2026-11-20  TUI-program handling, bug sweep, folder flow, bridge file access (§30).
2026-11-21  Browser-control plane and web-dev phases 0-2 (§31).
2026-11-23  Rev 28: capture truncation fix, parser FILE hints, duplicate tool rows.
2026-11-24  Rev 29: web-dev Phase 2.5 complete (§31.10); native-vs-MCP write guidance (§24.6).
2026-11-24  Rev 30: web-dev Phase 3 debugger complete (§31.11); pause watchdog; auto-trap crime-scene reports.
2026-11-27  Rev 31: web-dev Phase 4 `web_scenario` complete (§31.12); scenario auto-reload settle gate;
            deterministic suite 46/46; read_files-before-tool_calls behavior observed in Qwen run.
2026-11-27  Rev 32: web-dev Phase 5 quality gate complete (§31.13); deterministic suite 50/50;
FILES-or-patch exclusivity guidance (§24.6); wrong-gotcha memory evidence recorded.
2026-11-28  Rev 33: web-dev Phase 6 framework awareness complete (§31.14); deterministic suite
55/55; Qwen gate passed; explicit-reload/scenario race observed (§10 P3).
2026-11-28  Rev 34: web-dev Phase 7 process management complete (§31.15); deterministic suite
64/64; Qwen gate passed; server/processes.js service added; web_process tool registered.
2026-11-28  Rev 35: pidfile + orphan reap; parser FILE-hint guard; output cursor fix; expect
error message improved.
2026-11-28  Rev 36: handoff cleanup; Phase 7 follow-ups closed; reload-race probe completed
(20/20, not reproduced); Phase 8 approved.
2026-11-28  Rev 37: web-dev Phase 8 network mocking complete (§31.16); Phase 9 chore-turn
elimination complete (§31.17); suite 79/79; replMode removed from web_eval/evalExpect (async
promises were returned as {} due to Chrome ignoring awaitPromise when replMode:true); permission
system design approved for global additionalDirectories with auto/manual modes.
File paths: first-line comment hint inside a fence (`// FILE: x`, `# FILE:`, `<!-- FILE: -->`,
`/* FILE: */`; the hint line is stripped from the written content), or a `FILE: path` line before
the fence (leading `//` allowed). A block with no path gets a generic fallback name and is flagged.
GUARD: inferred filenames containing code-expression characters `( ) { } [ ] ' " \`` or spaces are
refused and forced to a generic fallback (`code-N.ext`) to prevent junk files when the AI
hallucinates code in the hint.

===============================================================================
4. CURRENT REPOSITORY AND MODULE OWNERSHIP
===============================================================================

qwen-manual-Harness/
├── package.json               # scripts: start, server, dev (nodemon), build:extension, check:imports, test:bridge
├── README.md, LICENSE, ideas.txt
├── Funding.yml                # STRAY at the root; the real one is .github/FUNDING.yml (§17.5 k)
├── .github/FUNDING.yml
├── server/                    # local Node backend, 127.0.0.1:4321
│   ├── server.js              # Fastify: auth hook, /run, /read, /write, /tree, /find, SSE,
│   │                          #   static Forge, plugin host, /agent-ws WebSocket hub
│   ├── chrome-driver.js       # agent registry + request contract + command timeouts
│   ├── providers.js           # loads providers/*/metadata.js (Node side)
│   ├── plugin-loader.js       # scans plugins/, validates manifests, resolves deps
│   ├── plugin-registry.js     # tool registry + service registry (registerService/getService)
│   ├── browser-control.js     # GENERIC CDP surface plane for plugins (§31); knows no plugin
│   ├── processes.js           # Generic managed-process service (§31.15); pidfile + orphan reap
│   └── package.json           # own node_modules (fastify, ws, @fastify/*)
├── extension/                 # the Chrome MV3 extension (the AI driver)
│   ├── manifest.json          # permissions, host_permissions, content_scripts, commands
│   ├── background.js          # service worker: WS relay, tab management, CDP trusted input,
│   │                          #   capture ticks + capture-loss detection, tab hardening,
│   │                          #   diagnostics relay, generic CDP proxy for dev surfaces
│   ├── ai-bundle.js           # GENERATED — do not edit. Built from agent-page/ + providers/
│   ├── offscreen/             # offscreen.html/.js: clipboard write/read without stealing focus
│   └── diagnostics/           # diagnostics.html/.css/.js (toolbar icon), diag-probe.js (content
│                              #   script), diag-worker.js (dedicated Worker: unthrottled clock)
├── agent-page/                # generic scripts injected into every AI page
│   ├── content-chat.js        # capture state machine, prompt injection, __prometheusTick
│   ├── dom-utils.js           # visibility, selectors, markdown, trusted/synthetic input
│   └── dock-manager.js        # project selection automation (Qwen)
├── providers/                 # ALL provider-specific knowledge
│   ├── qwen/                  # metadata.js, adapter.js, dom-hooks.js
│   └── deepseek/              # metadata.js, adapter.js, dom-hooks.js
├── forge/                     # web UI served by the server
│   ├── index.html, tests.html
│   ├── css/                   # style.css (base) < codex.css (layout) < panels.css (modals/drawer)
│   ├── vendor/                # nanostores, idb-keyval, marked, dompurify (import map in index.html)
│   ├── themes/                # one FOLDER per theme (§22.8): index.js, _kit.js, _template/,
│   │                          #   midnight light terminal aurora ember nord sakura
│   └── js/
│       ├── main.js            # entry point and glue (still large)
│       ├── core/              # state, store, prompts (facade), parser, prometheus-md, filesystem
│       ├── agent/             # bridge.js (HTTP client), loop.js, transport.js (seam),
│       │                      #   ws-transport.js (live transport)
│       ├── context/           # WHAT THE AI SEES (§24): index, sections, templates, budget, log,
│       │                      #   chat-state, retrieval, settings
│       └── ui/                # dom, palette, composer, chat-search, context-meter, prefs,
│                              #   settings, tools-modal, drawer, folder-panel (UNUSED),
│                              #   registries/ (panels, tabs, components: NOT wired)
├── plugins/
│   ├── code-intel/            # lib/: languages.js (add a language here), walk, symbols, project,
│   │                          #   checkers, tools (§24.4)
│   ├── mcp-filesystem/        # MCP client for @modelcontextprotocol/server-filesystem (§9.5)
│   ├── git-auto-commit/       # UI-environment plugin (client.js): commits after AI writes (§10, §31.10)
│   ├── example-tool/
│   └── web-dev/               # §31: server.js, fixture.html, fixture.js, lib/{state,layout,shots,
│                              #   overlay,tools,serve,auto-reload,debug,audit,project-info,process}.js,
│                              #   test/run.js, test/reload-race-probe.js
├── scripts/                   # launch-chrome.js, build-extension.js, check-forge-imports.js,
│                              #   ws-probe.js, present-focus-probe.js (§31.10)
├── tests/bridge.test.js       # HTTP/auth tests; needs the server running
└── docs/                      # HANDOFF.md (this file), STRUCTURE.md

Deleted in rev 25 (do not resurrect): electron/ entirely, chrome-paste-probe/, release/,
tests/transport.test.js + transport.golden.json.

Provider folder contract (how-to in §15):
- metadata.js   Node side. { id, label, url, note?, capabilities: { projects } }.
- adapter.js    pure data pushed onto globalThis.CockpitAdapters (selectors, hostTest, textSignals,
                dock config, paste config).
- dom-hooks.js  optional behavior attached as adapter.hooks.

===============================================================================
5. RUNTIME DATA FLOW AND TRUST BOUNDARIES
===============================================================================

There is ONE path (Chrome).

1. Forge builds a prompt from the reactive store (context pipeline §24; tool signatures from
   /api/tools are included except for `compact` and `agent_intake`).
2. Forge posts window.postMessage({type:'FROM_COCKPIT', ...}).
3. forge/js/agent/ws-transport.js relays it over WebSocket to ws://127.0.0.1:4321/agent-ws?token=<bridge-token>.
4. server/server.js upgrades the socket and hands Forge messages to server/chrome-driver.js
   (handleForge). Extension messages go to handleExt.
5. chrome-driver.js keeps the agent registry (agent id == the tabId Forge sees) and sends commands
   to the extension via sendToExt.
6. extension/background.js opens the AI site as a background tab, attaches the CDP debugger and
   hardens the tab (focus emulation, lifecycle active, discard block).
7. background.js forwards INJECT_PROMPT to extension/ai-bundle.js via chrome.tabs.sendMessage.
8. ai-bundle.js (content-chat.js) injects the prompt: clipboard write (service worker, falling back
   to the offscreen document), then a trusted Ctrl+V via CDP Input.dispatchKeyEvent; then clicks
   send via CDP Input.dispatchMouseEvent. DeepSeek turns a multi-line paste into an attachment
   chip; Qwen does not (§25).
9. While the reply streams, content-chat sends RESPONSE_PROGRESS (at most 1/s) through
   chrome.runtime -> background.js -> WS -> chrome-driver -> Forge.
10. On completion content-chat sends RESPONSE_SCRAPED; the same relay pushes RECEIVE_RESPONSE to
    Forge (with tabId, requestId, and for length-limit also partialAnswer and thinkingTail).
    If the AI page reloads or navigates away mid-capture, background.js synthesizes a failed
    RESPONSE_SCRAPED (captureHow 'capture-lost') after a 3 s grace (§28.1).
11. Forge records the reply in chat history, then PARSES EVERY COMPLETE REPLY (parser.js) whether
    the loop is armed or not. Parsing executes nothing. With the loop armed it also executes
    files/patches/commands/tool_calls (loop.js), builds an agent_report prompt and sends it via
    sendPromptGuarded — the ONE place prompts are sent (session check, dock guard, NEW CHAT
    notice, requestId). A failed or partial capture is not parsed; Forge opens the Paste-reply card.
12. On STATUS DONE with auto-compact on, the loop sends the `compact` template and writes
    PROMETHEUS.md. That memory turn is TERMINAL: the loop ends when its reply lands, whatever the
    status wording (§28.5).

Trust boundaries:
A. AI output is untrusted input. Validate before executing. Tool handlers must validate their
   arguments. Parser: a shell block announced as a file ("# FILE:" first line or a FILE: hint) is a
   file, never commands. Anything from the AI rendered in Forge goes through DOMPurify (markdown) or
   textContent.
B. The server is not a shell sandbox. Allowlist + dangerous-pattern blocklist are guardrails.
   `node -e`, `python -c`, `git config` are whitelisted, so a determined command can still do
   harm. Token-protected, loopback-only, AUTH IS DEFAULT-DENY.
C. Content scripts run in an isolated JS world: no page globals (so `window.monaco` is NOT
   visible). Real page access would need CDP Runtime.evaluate, which is deliberately NOT used on AI
   tabs (§23). DEV SURFACES are the exception: the browser-control plane (§31) uses full CDP on
   localhost dev tabs under its own rails. AI tabs stay Input-only.
D. Plugin dependency isolation: each plugin has its own package.json and node_modules.
E. Anti-throttling: three layers (§28.3).
F. WebSocket hub auth: /agent-ws upgrades from chrome-extension:// origins are accepted without a
   token (extension trusted, loopback only). Forge and probe clients MUST present the bridge token
   in the query string. The origin check in server.js is FUNCTIONAL, not a comment.
G. The extension holds the `debugger` permission. Chrome shows no infobar only because the launcher
   passes --silent-debugger-extension-api. On AI tabs only Input.*, Emulation.* and
   Page.enable/Page.setWebLifecycleState are used (§23.1).
H. FILE WRITES/READS: Forge writes and reads project files through the bridge (POST /write,
POST /read) rooted at the project path. Phase 18: BOTH routes also accept an absolute path
inside a user-allowed additional directory; the client sends additionalDirectories and server.js
re-validates every entry (absolute, exists, not root/home/config, no "..", max 20) before
safeWrite/safeRead union it with the project root. safeWrite refuses "..", ".git", symlink
targets and escapes (800 KB cap); safeRead refuses dot files, symlink escapes and >500 KB.
Patches to outside folders work end-to-end because applyPatch reads then writes through the
bridge. The browser folder handle is only a fallback (§7J, §30.4).

===============================================================================
6. AGENT PROTOCOL AND CONTRACTS
===============================================================================

Headers (markdown or plain text): STATUS, SUMMARY, ASSUMPTIONS / UNVERIFIED, PLAN STEP, FILES,
FIND/REPLACE, COMMANDS, MANUAL ACTIONS, VERIFICATION, MACHINE BLOCK, plus QUESTIONS, FILE
AWARENESS, AUTOMATED TESTING. Parser header matching is exact, or a known header followed by "(",
"/", "-", a digit or " TO " (so prose like "PLAN B:" is not a header).

STATUS meanings: READY = a step to execute (including read_files and tool calls). NEED_INFO = ONLY
when an ANSWER FROM THE HUMAN is needed (never for files or tools). BLOCKED. DONE.

Command metadata: (expect <code>), (expect failure), (expect success), (verify "substring"). It
applies to the NEXT command only. Each command runs in a fresh stateless shell: no cd persistence;
chaining/redirection characters are blocked.

MACHINE BLOCK keys: status, next_action, files, commands, questions, expected_verification,
read_files, tool_calls, memory.

Parser recovery: if a captured reply lost its ``` fences, parser.js finds a JSON object around
`"status":`, parses it as the machine block and takes the question list from it. If no fenced
commands exist, commands listed only in the machine block are used (they still pass the bridge
checks). File and command blocks that lose their fences are NOT recovered. Root cause of lost
fences is UNVERIFIED (§10 P2).

File paths: first-line comment hint inside a fence (`// FILE: x`, `# FILE:`, `<!-- FILE: -->`,
`/* FILE: */`; the hint line is stripped from the written content), or a `FILE: path` line before
the fence (leading `//` allowed). A block with no path gets a generic fallback name and is flagged.
Blocks in narrative sections (SUMMARY, ASSUMPTIONS, VERIFICATION, MANUAL ACTIONS, QUESTIONS) are
examples, not files.

Item 13 (MEMORY CHECKPOINTS): in the first reply AFTER a report confirms a feature finished, a bug
fixed or a restructure done, the AI adds `memory: {project, manifest, decisions, gotchas, state}`.
Only changed fields; each field is the COMPLETE new text and REPLACES the old. `state` says what is
done, in progress, and the exact next step. Forge applies memory from ANY reply (deduplicated by
content signature in applyInterviewMemory) and writes PROMETHEUS.md.

Tool contract: if a registered tool exists, use `tool_calls` instead of a shell command; paths for
filesystem tools are ABSOLUTE; code tools take project-relative paths. Reading files uses
`read_files` ("path", "path:120-220", "path#function"). Project files are written ONLY with the
native FILES / FIND/REPLACE blocks; filesystem write/edit tools are for paths outside the project
root (§24.6).

A separate `### PROMETHEUS_PAYLOAD` envelope is deferred; do not add a second envelope without
formally migrating the MACHINE BLOCK.

===============================================================================
7. CURRENT IMPLEMENTATION STATUS
===============================================================================

A. Reactive store: COMPLETE. store.js binds each element to ONE key (listenKeys).
B. Persistence: COMPLETE. Large fields (aiResponse, sessionLog, currentCode) live in IndexedDB
   (idb-keyval default store, one transaction per project). localStorage holds the rest. pagehide
   flushes both. Export hydrates every project from IndexedDB; Import writes back; Clear All and
   Delete Project remove the entries. switchProject/deleteProject set a `switching` flag so writes
   cannot land in the wrong project. Chat history is stored per project in IndexedDB.
C. Parser: COMPLETE (§6).
D. Server: COMPLETE. Fastify; DEFAULT-DENY token hook (only /health, /events [own token check],
   OPTIONS and static files [GET with extension or "/"] are open); /run uses detached process
   groups, 120 s kill of the whole tree, single-settle, stdin closed at once; screen-redrawing
   programs are stopped after 2 KB / 400 ms (§30.1); /find is async and accepts a full absolute
   path; /tree?cwd=&depth= returns { tree, truncated }; POST /write (§5H); unknown routes 404;
   CORS loopback only; `find -exec/-delete` blocked; /favicon.ico answers 204; WebSocket hub on
   /agent-ws (socket 'error' no longer crashes the server).
E. Dock automation: WORKING for Qwen (adapter.dock + dock-manager.js), per agent. Auto-dock on
   connect (§28.5). The FIRST attempt can lose a race with page load ("Could not open sidebar");
   the retry succeeds (§10 P3).
F. DOM extraction: COMPLETE. Tall Qwen code blocks virtualize; capture recovers them via the
   block's Copy button + clipboard read (§31.8).
G. Plugin architecture + tool registry + MCP: COMPLETE. UI plugins and tools load after Forge
   dispatches `bridge-authenticated` (they need the token).
H. Structural completion contract: COMPLETE (balanced fences, no trailing structural header,
   MACHINE BLOCK or VERIFICATION present). An unclosed final block whose braces balance is closed
   by repairFences (§30.5).
I. Provider error auto-retry: COMPLETE, 3 retries 5 s apart, then fail.
J. Memory: auto-compact on DONE, checkpoints during work, PROMETHEUS.md per project folder. Folder
   handle stored PER WORKSPACE ("projectDir:<name>" in the cockpit-fs IndexedDB). OBSERVED: Chrome
   does NOT keep the write permission across launches, so PROMETHEUS.md and all AI file writes/reads
   go through the bridge whenever a command path and token exist. The save is skipped (Forge toasts
   a warning) only with neither a command path nor a linked folder.
K. Length-limit recovery (DeepSeek): §20.2; end-to-end UNVERIFIED.
L. New-session detection: implemented (SESSION_PROBE -> SESSION_INFO); end-to-end UNVERIFIED for
   both providers.
M. Forge UI: COMPLETE (§22). No automated UI tests.
N. Chrome driver: COMPLETE and VERIFIED for Qwen. DeepSeek UNVERIFIED end to end.
O. Browser control + web-dev plugin: phases 0-9 COMPLETE (§31). Phase 9 chore-turn elimination
(§31.17): web_scenario {reload:true} resets page state before the flow, eliminating separate
web_reload turns; deterministic suite 79/79. Phase 8 network mocking (§31.16): web_mock
(add/list/remove/clear) via CDP Fetch domain; Qwen gate passed (16 tool calls, 0 pure
web_reload). Phase 7 process management (§31.15).
Permission system (§31.18) COMPLETE: native out-of-project writes + reads + patches, manual-mode
prompt, mode switch in Settings, /add-dir slash command, Settings → Permissions panel, Qwen gates
passed.

===============================================================================
8. CASE STUDY — QWEN DOCK PROJECT SELECTION
===============================================================================
Lesson: an isolated-world content script cannot see page JS, and synthetic events are
isTrusted:false; diagnose with evidence before inventing hacks (rule F). Concrete fix: §25.3.

===============================================================================
9. MASTER ROADMAP (single authoritative list)
===============================================================================

DONE: Stage 1 foundation. Stage 2 push infrastructure + extensibility. Stage 5b Chrome migration
and restructure (§28, §29). Electron is gone (old Stage 5 superseded). Web-dev phases 0-7 (§31).
Capture-loss detection (code in background.js; end to end UNVERIFIED).

NOT STARTED: Stage 3 ambient agent / gateway. Stage 4 account pooling (isolated, optional).

NEXT, in order (finish and verify one step before the next):
1. Verify §30.6 leftovers: PROMETHEUS.md save after a Chrome restart; a reply ending without a
closing fence; project rename keeps its folder.
2. Verify capture-loss detection end to end (reload an AI tab mid-reply; Forge should get a failed
capture within about 3 s instead of waiting for the watchdog).
3. Web-dev Phase 8 network mocking DONE (§31.16); Phase 9 chore-turn elimination DONE (§31.17).
Permission system DONE (§31.18): writes/reads/patches outside the project root.
Next: 30-minute regression (item 4).
4. 30-minute regression: covered window, hidden AI tab, long reply, memory turn; then update README.
5. Verify DeepSeek on the Chrome driver (throwaway account only).
6. tests/chrome-driver.test.js (timeouts, CMD_RESULT routing, probe).
7. Qwen startNewChat hook, then swarm (§18.3 step 5).
8. More MCP servers (SQLite, GitHub, Puppeteer, Blender); API driver for ban-proof DeepSeek (§27.4);
Android remote viewer (needs real authentication first).
9. Evidence-gated cleanups (NOISE_CLASS, dead Forge code) and the housekeeping list (§17.5 k).
10. Packaging: undecided (plain Node app + unpacked extension, or a store-listed extension).

===============================================================================
9.5 PLUGIN DEVELOPMENT GUIDE
===============================================================================

Layout: plugins/<id>/ with plugin.json (required), package.json (if deps), server.js (bridge env,
optional), client.js (UI env, optional).

plugin.json: { id, name, version, description, dependencies: [], environments: { bridge: {entry},
ui: {entry} }, capabilities: { provides: [...], requires: [...] }, config: {...} }

Bridge env: server.js exports init(app, registry, config) (may be async). Services:
registry.registerService(name, api) / registry.getService(name). The browser-control plane is
registered as 'browser-control' AFTER plugin init, so plugins resolve it lazily at tool-call time
and degrade with a clear error if absent. registry.registerTool(pluginId, {name, description,
parameters, annotations}, async (args) => ...). Validate args (AI output is untrusted). Routes added
with app.get/post are PROTECTED by the token hook unless they look like static files; do not rely
on public plugin routes. A plugin may add Fastify hooks (web-dev auto-reload uses onResponse on
POST /write).

UI env: client.js runs via new Function('CockpitAPI', '$', code) in Forge. CockpitAPI: on(event, cb)
for fileWritten / patchApplied / promptBuilt / responseParsed / commandExecuted / toolExecuted /
pluginLoaded / projectSwitched, runCommand (emits commandExecuted), getField/setField, readFile,
log, registerTemplate, getPluginSettings/setPluginSettings, toast, getState, getSettings (token
redacted). UI plugin source is served at /plugin/<id>/<entry>.js (token required; node_modules
refused). The Tools & plugins modal lists tools and plugins.

Tool metadata: getToolDefinitions() returns name, description, parameters plus `plugin` (manifest
NAME, used for grouping), `pluginId`, and `readOnly` when annotations carry readOnlyHint. Grouping
order: `plugin` field, then a "[Name]" tag at the start of the description, then "prefix__name",
else "Other tools". readOnly falls back to a name-based GUESS (a label only). Tool names are global:
a second plugin registering an existing name is ignored with a warning. A plugin with a missing
dependency is skipped, and so are its dependents.

mcp-filesystem config: plugin.json "config.allowedDirs": [absolute folders] (the old single
"allowedDir" still works; the shipped plugin.json uses it with ONE folder, /home/David/prometheus-r4-test).
Folders must exist (case-sensitive) and cover every project root the AI should reach, or its calls
fail "Access denied". If none exists the plugin does not start. Non-text MCP content is reported as
"[type content not shown]". The MCP child is closed on process exit (best effort, UNVERIFIED after
a hard kill). UNVERIFIED: `npx -y` fetches an unpinned server version on every start.

MCP pattern: spawn with StdioClientTransport, listTools(), register a forwarding handler per tool
(plugins/mcp-filesystem/server.js).

Plugin dependencies: install INSIDE the plugin directory.

===============================================================================
10. SPECIFIC CURRENT BUGS / RISKS TO KEEP VISIBLE
===============================================================================

RESOLVED (kept so nobody re-proposes the old theory):
- Hidden-tab throttling: SOLVED for Qwen on KDE Wayland (§28.3). Other OSes untested.
- Duplicate chat messages: FIXED. Two causes: ws-transport.js held more than one socket (now
  exactly one, with teardown + retry timer), and chrome-driver defaulted unknown CMD_RESULT to
  'SEND', producing phantom SEND_RESULTs. CMD_RESULT is now routed ONLY by a tracked
  requestId+kind. Forge also deduplicates rows by requestId.
- "AI page is idle but no reply was captured" firing instantly: FIXED. The watchdog measures from
  watchPendingAt / watchLastProgress / watchLastAlive, not from lastSessionChange.
- Send stuck as Stop after the paste card appeared: FIXED (abandonPendingRequest; loop stays armed).
- Loop never ending after the memory update: FIXED (compact turn is terminal).
- Auto-dock not firing: FIXED (trigger moved above the "selected tab only" early return).
- Service worker registration failure (status 15): FIXED (invalid chrome.tabs.onDiscarded listener;
  offscreen reason 'BLOBS' not 'CLIPBOARD').
- DeepSeek ban theory "volume and cadence": WRONG for that account (§25.1).
- Offline startup: FIXED (libraries vendored in forge/vendor/).
- Dead Forge functions removed from main.js (openSettingsModalLegacy etc.).
- cmatrix-style programs flooding the report: FIXED (§30.1).
- "No folder permission" after a Chrome restart: FIXED by bridge writes (§30.4). AI file writes
  user-verified; the PROMETHEUS.md save uses the same path but is not yet confirmed.
- Reply ending without its closing ```: mitigated by repairFences (§30.5).
- Commands waiting on stdin hung until 120 s: FIXED. WebSocket 'error' crash: FIXED.
- Double-clicking a provider left an orphan AI tab: FIXED (§28.1).
- Tall code block truncation (Monaco virtualization): FIXED (§31.8).
- Duplicate tool rows in chat (two toolExecuted listeners): FIXED.
- Inside-fence FILE hints leaking into written files: FIXED (parser strips them).
- In-Forge viewer (original Phase 4) attempted and reverted: `web_present`'s separate window is the
  right watch surface; plugin UI must live in `plugins/<id>/client.js`, never `main.js`.
- Parser FILE-hint guard: refuses filenames containing code-expression characters `( ) { } [ ] ' " \`` or spaces, forcing a generic fallback. Prevents junk files like `path.join` when the AI hallucinates code in the hint (verified 2026-11-28).
- web_eval / evalExpect returned {} for any Promise (replMode:true made Chrome ignore awaitPromise; a 2x2 diagnostic isolated replMode, timeout was irrelevant). evalExpect also passed async expects VACUOUSLY ({} is truthy). FIXED by removing replMode from both; async work uses an async IIFE. 4 tests added; suite 68/68 (2026-11-28). Trade-off: let/const redeclaration across calls no longer works (var / globalThis.x still do); no test or call site relied on it.
- Managed process orphan reap: server/processes.js now writes a pidfile in `~/.config/qwen-cockpit/managed-processes.json` and reaps orphans on startup. Linux verifies PID start time via `/proc` to avoid killing recycled PIDs; Windows uses best-effort `taskkill` (verified 2026-11-28).
- Native FILES/FIND-REPLACE AND mcp-filesystem write_file/edit_file used for the same change
  (Phase 2.5 regression): FIXED by guidance, not by hiding tools: the OUTPUT section (item 5) and
  the REGISTERED TOOLS text in forge/js/context/sections.js say "CRITICAL: never use filesystem
  write/edit tools for files inside the project root; use native blocks; filesystem tools only for
  paths outside the root". hiddenTools (settings.js) still hides only the read/list tools, so
  write_file/edit_file stay available for outside-root targets. Weak models may still slip; watch.
- web_serve/web_open could not be batched (web_open needed the URL): FIXED. web_open accepts `dir`
  (a folder already served by web_serve), so both calls fit in one reply (§31.4).
- Phase 4 patch+scenario auto-reload race: FIXED. A native patch and web_scenario batched in one
  reply could reload the page mid-flow (400 ms debounce) and reset page state. auto-reload.js now
  tracks in-flight reloads and exports settle(tabId, ms); web_scenario waits for pending reloads +
  ready before starting, and reports waitedForAutoReload. Test-covered (§31.12).
- Native FILES block AND FIND/REPLACE patch emitted for the SAME change (Phase 5 Qwen run: 6 fixes
  became 12 writes): FIXED by guidance (rev 32). sections.js OUTPUT item 5 and the every-turn output
  reminder now say "EITHER a FILES block OR a FIND/REPLACE patch, never both for the same file in one
  reply". Verified via /preview. Weak models may still slip; watch (§24.6, §31.13).
- Instant reload detection: IMPLEMENTED in extension/background.js (inflight/suspect maps,
LOST_GRACE_MS 3000, synthesized failed RESPONSE_SCRAPED 'capture-lost'). End to end UNVERIFIED.
- web_eval / evalExpect returned {} for any Promise (replMode:true made Chrome ignore awaitPromise;
a 2x2 diagnostic isolated replMode, timeout was irrelevant). evalExpect also passed async expects
VACUOUSLY ({} is truthy). FIXED by removing replMode from both; async work uses an async IIFE.
4 tests added; suite 68/68 (2026-11-28). Trade-off: let/const redeclaration across calls no longer
works (var / globalThis.x still do); no test or call site relied on it.

OPEN:
P2 git-auto-commit (plugins/git-auto-commit/client.js): chat rows showed "git commit ... (exit
   undefined)" (§2D: unknown exit must not read as success), and the commit message always named
   the first file. The user reports this was fixed so that commits happen after a task finishes,
   not after each write. DISCREPANCY: the client.js received for rev 29 still subscribes to
   fileWritten/patchApplied, batches reasons with a 1.5 s debounce and a 3 s minimum interval, and
   runs git status / init / config / add / commit through api.runCommand with `noEvent: true`;
   plugin.json still says "when Forge writes or patches them". It does NOT show a task-done
   trigger. Also CockpitAPI.runCommand in main.js (as pasted earlier) never reads `noEvent`, so
   every git command emits commandExecuted and shows as a chat event row (and, with the loop off,
   the "Command finished" toast). Mechanism of "exit undefined" UNVERIFIED. Diagnostic:
   git -C <project> log --oneline (commits present = display bug; absent = silent failure). Action:
   get the file that actually implements the fix and replace this entry.
P2 Captured replies may lose their ``` fences (seen once: a NEED_INFO reply whose JSON machine block
   arrived as plain text). Provider unknown; suspected in dom-utils.js toMarkdown (DeepSeek splits
   code into spans). Evidence: the "FENCE-LOSS evidence" console line from content-chat finish().
   Fence loss would also stop file/command blocks from being written/run.
P2 NOISE_CLASS in dom-utils.js uses SUBSTRING matching ("rating" matches "operating"). Do not
   change without evidence. Evidence one-liner (run in a provider page on a real reply):
   [...document.querySelectorAll('.response-message-content *, .ds-markdown *')].map(e=>String(e.className)).filter(c=>/(action|toolbar|feedback|operate|footer|thinking|thought|reasoning|rating|menu-trigger|dropdown|collapse)/i.test(c))
P2 Qwen "stuck at generating" after picking one of two replies. Diagnostic: after picking, run in
   the Qwen console document.querySelectorAll('.response-choice,.qwen-chat-message-select-turn-message,[class*="response-choice"],[class*="select-turn-message"]').length
   If > 0 the comparison selectors are too broad; if 0 get the "Entering SETTLING" / PROBE_DOM lines.
P2 Update-only prompts (§24) can make a weaker model drift from the output format. Mitigations:
   format reminder each turn, full resend every 8 prompts, Settings -> AI context.
P2 SSE and WS tokens in query strings: acceptable on loopback; revisit before any non-loopback use.
P2 UI plugins use new Function in the Forge page and can post FROM_COCKPIT messages (they can drive
   AI tabs). Acceptable on loopback; load only trusted plugins.
P2 DeepSeek end-to-end UNVERIFIED on the Chrome driver (paste chip, length-limit, session probe).
   Test on a throwaway account, never a valued one.
P2 A chat reply once showed "Tool read_code does not exists." (not our wording). Hypothesis
   (UNVERIFIED): Qwen's UI saw the tool_calls JSON and tried a native function call. The tools
   section now tells the AI not to use built-in calling.
P2 content-chat forceComplete: a capture with a virtualized code block that is stable for 2x
   SETTLE_MS completes EVEN IF structurally incomplete ('virtualized-forced'), to avoid the
   15-minute hang. If Copy recovery fails the reply may be truncated yet treated as complete.
   Watch for truncated files.
P3 renderChatHistory rebuilds the whole chat on every message (slow near the 300-message cap).
P3 forge/js/ui/folder-panel.js is unused but main.js still imports setupFolderPanel. Remove both,
   then run scripts/check-forge-imports.js.
P3 The context builder asks /api/tools before the token is loaded: one harmless 401 at startup.
P3 A TUI program printing under 2 KB or mostly plain text is not detected (runs to the 120 s kill).
P3 Files over 800 KB cannot be written (the bridge refuses clearly).
P3 First dock attempt can fail "Could not open sidebar"; retry succeeds. Proper fix: wait for a
   sidebar-ready signal.
P3 Ctrl+Shift+D is reserved by Chrome, so the manifest `open-diagnostics` command never fires; the
   toolbar icon works. Delete the entry or rebind. (The `send-test-prompt` command exists in
   background.js; its manifest key binding is UNVERIFIED.)
P3 Human-check (CAPTCHA) detection is a best guess (visible reCAPTCHA/hCaptcha/Cloudflare frames).
   If a real one does not surface: [...document.querySelectorAll('iframe')].map(f => f.src)
P3 "Load project tree" runs before every typed send and writes a tree into the manifest field
   (stripped from prompts and PROMETHEUS.md; wasted work when repo_map exists).
P3 Repo map shows non-code files as "0 lines" (cosmetic).
P3 main.js: the redundant `pendingSince` remains (watchPendingAt replaced it).
P3 MCP child process may be orphaned on a hard kill.
P3 DeepSeek class-hash fragility: bd74640a (send), _52c986b (stop), db183363 (action row). First
   place to look if the DeepSeek adapter breaks.
P3 NEW-SESSION detection runs only after connect/dock. A manual "New chat" mid-session is not
   noticed (§20.5); use /fresh.
P3 Memory checkpoints can replace a field with a worse one (the compact template has line limits;
   the checkpoint rule does not). CONCRETE EVIDENCE (Phase 5 Qwen run, §31.13): the scratch project
   memory learned "web_audit fails if there are console errors" (FALSE: console errors are MEDIUM;
   only HIGH fails the gate) and "always hard reload after patching" (redundant: auto-reload already
   does it). Scratch project only; no cleanup done. Watch for wrong gotchas in real projects.
P3 Server command whitelist includes interpreters; still a guardrail only.
P3 Extension click path is a direct press/release at the target centre (no curved path/jitter).
   Do not add stealth without evidence of an actual block (§2F).
P3 background.js has a READ_CLIPBOARD handler (offscreen readClipboard) that content-chat does not
   use (its Phase B readClipboard reads in the page with an execCommand fallback). Remove or use.
P3 Stale Electron wording in comments (dom-utils.js HAS_CDP block). Cosmetic.
P3 web_scenario has no explicit step-count or total-runtime cap yet. Each step is bounded, but a
   very large steps array can run long. Add a small cap/budget before heavy use; no failure observed.
P3 web_audit / web_responsive do NOT call autoReload.settle (only web_scenario does). A patch batched
   with an audit in one reply could race the 400 ms auto-reload, same class as the Phase 4 race.
   NOT observed yet (the Phase 5 Qwen prompt forbade that batching); do not change without evidence
   (§2F). If observed, add settle + waitedForAutoReload exactly like web_scenario (§31.12).
P3 OBSERVED (Phase 4 Qwen run): when a reply contains both read_files and tool_calls, the loop
   executed the file reads first and deferred the tool calls to the next report. The AI adapted.
   Mechanism in loop.js UNVERIFIED (not read this session); do not "fix" without source evidence.
P3 OBSERVED (Phase 6 Qwen gate, §31.14): a click was LOST when web_reload {hard:true} and
web_scenario were batched in ONE reply (2 clicks -> count "1"); the same shape passed on the next
attempt, so it is a RACE, not a deterministic bug. Hypothesis (UNVERIFIED): after Page.reload,
waitReady can read document.readyState 'complete' from the OLD document, so web_reload reports
ready before the new document exists and a click lands during the navigation. autoReload.settle
only tracks WRITE-triggered reloads, so an explicit web_reload is not covered. The model's own
theory ("clicks too fast, coalesced") is unlikely: each click step glides the cursor (~650 ms) and
waits 450 ms, and the suite's back-to-back double-click test passes every run. Diagnostic before
any fix (§2F): repeat reload+scenario N times against a counter page and record the count, then
repeat without the reload.
P3 A bare `wait` step in web_scenario is NOT a sleep (VERIFIED from tools.js): webWaitFor picks
mode selector -> text -> otherwise 'ready', so {action:'wait', timeoutMs:500} only checks
document.readyState and returns immediately. The Phase 6 model used it twice believing it added a
delay. Decide: clarify the tool description, or make a selector-less/text-less wait actually sleep
(bounded). Not changed yet.
P3 APPROVAL GATE SHOWS ONLY TOOL NAMES, NOT ARGS — FIXED (loop.js, verified 2026-11-28):
showApprovalGate now appends a truncated JSON of the args (up to 120 chars) to the tool name.
The user now sees `tool web_process {"dir":"/home/...","script":"serve"}`.
P3 plugins/web-dev/lib/tools.js: the web_open registration shares a line with the web_console
registration (formatting only). test/run.js has no test for web_open `dir`.

===============================================================================
11. COMPATIBILITY IDENTIFIERS — DO NOT MASS-RENAME
===============================================================================

Legacy "qwen"/"cockpit" names are load-bearing for existing user data:
- localStorage: qwen-cockpit-settings, qwen-prompt-cockpit-v1, qwen-prompt-cockpit-global-v1,
  cockpit-plugin-<id>, prometheus-ui-layout (left sidebar width), and per-workspace landing-url
  keys "prometheus:landing-url:<project>" (written by Qwen's hook in the AI page's origin).
- IndexedDB: "cockpit-fs" (folder handles, keys "projectDir:<workspace>"); idb-keyval default
  store with keys "prometheus-idb-<project>-<field>" (and the chat history).
- Also: prometheus-theme, prometheus-prefs, prometheus-prompt-history, prometheus-draft:<project>,
  prometheus-drawer-h, prometheus-context (§24). Chat history entries may have role "event" (kind
  file/patch/command/tool) besides user/assistant.
- Bridge token file: ~/.config/qwen-cockpit/bridge-token. Env: QWEN_BRIDGE_PORT.
- Chrome profile: ~/.prometheus-chrome (dedicated user-data-dir).
- Old systemd unit qwen-bridge: must stay disabled or port 4321 is taken.
- Forge<->driver message contract: FROM_COCKPIT / TO_COCKPIT; actions PING, PING_RESULT,
  SEND_PROMPT, SEND_RESULT, SELECT_TARGET, SELECT_RESULT, CANCEL_CAPTURE, CANCEL_RESULT, NEW_CHAT,
  NEW_CHAT_RESULT, CONNECT_PROVIDER, CONNECT_PROVIDER_RESULT, CLOSE_AGENT, DOCK_ENSURE,
  DOCK_ENSURE_AND_SYNC, DOCK_STATE, DOCK_RESULT, SESSION_STATE_CHANGED, SESSION_INFO, SESSION_PROBE,
  RESPONSE_PROGRESS, RESPONSE_SCRAPED, RECEIVE_RESPONSE, TARGET_CHANGED, TRANSPORT_READY.
- Extension-internal actions: OPEN_TAB, CLOSE_TAB, TAB_OPENED, TAB_OPEN_FAILED, TAB_CLOSED,
  EXT_HELLO, CMD_RESULT, INJECT_PROMPT, DOCK_SETUP, DOCK_PROGRESS, DOCK_HELLO, TRUSTED_INPUT,
  READ_CLIPBOARD, PROMETHEUS_TICK, DIAG_REPORT, DIAG_CONFIG, DIAG_PING, DIAG_RESET,
  DIAG_SNAPSHOT_REQ, WS_HELLO; browser control: CDP_TABS, CDP_OPEN, CDP_ATTACH, CDP_SEND,
  CDP_DETACH, CDP_CLOSE, CDP_PRESENT, CDP_RESULT, CDP_EVENT, CDP_HELLO, CDP_SURFACE_CLOSED.
  Diag port name 'prometheus-diag'; alarm 'prometheus-keepalive'; storage key 'diagCfg'.
- Globals: CockpitAPI, CockpitDOM, CockpitAdapters, window.loopState, window.workspaceStore,
  globalThis.__prometheusTick, __cockpitChatLoaded, __cockpitDomUtils, __promDiagProbe.
- Agent id == "tabId" in every message to Forge.
- Hidden-UI element ids (§22.3). Renaming them breaks the visible UI.
REMOVED in rev 25: IPC channels transport:*, tabs:*, agents:*; the __PROMETHEUS_THEME__ console
prefix and theme.tabbarCss consumption.

===============================================================================
12. SETUP, TESTING, AND REGRESSION CHECKLIST
===============================================================================

A. Run
   One time:
     systemctl --user disable --now qwen-bridge     # free port 4321
     yay -S google-chrome                          # real Chrome, not Chromium
     npm install && (cd server && npm install)
     chrome://extensions -> Developer mode -> Load unpacked -> select extension/
     chrome://settings/performance -> Memory Saver OFF for this profile
   Every run:
     node scripts/launch-chrome.js        (or: npm start)
   It rebuilds extension/ai-bundle.js and prints its size, starts server/server.js, waits for
   /health (60 tries, 300 ms apart), then launches Chrome (google-chrome-stable on Linux) with the
   anti-throttle flags (§28.3) and opens http://127.0.0.1:4321/. Ctrl+C stops both.
   IMPORTANT: quit EVERY Chrome window first. If Chrome already runs with that profile it hands off
   to the existing instance, the flags do NOT apply, and the launcher exits (it warns when Chrome
   exits within 4 s). Check: pgrep -af prometheus-chrome
   In Forge: Settings -> paste the bridge token -> Test bridge; use the sidebar "Open folder…" to
   pick the project; connect a provider from the pill in the chat input. Qwen auto-docks.

B. What needs a reload/restart
   - forge/** : Ctrl+R in Forge.
   - agent-page/** or providers/** : node scripts/build-extension.js, then chrome://extensions ->
     Reload (the launcher builds automatically).
   - extension/background.js, manifest.json, offscreen/, diagnostics/ : chrome://extensions ->
     Reload. No bundle rebuild.
   - server/** : restart the launcher.
   - plugins/** (server side): restart the launcher; check the tool count in Tools & plugins.
     plugins/*/client.js (UI plugins) : Ctrl+R in Forge.
   - After moving/renaming files under forge/: node scripts/check-forge-imports.js

C. Tests (last results)
   - node tests/bridge.test.js          33 tests, needs the server running. 33/33 (2026-11-29;
includes 6 Phase 18 /write + 5 /read permission tests, all regressions, refusal reason assertions).
   - forge/tests.html                   open http://127.0.0.1:4321/tests.html. Parser/state logic
only. 41/41 (includes FILE-hint stripping + Phase 18 safety/permission tests + project-relative
path regression + addDirectory validation).
   - node plugins/web-dev/test/run.js   79 tests, needs the app + extension running (Node 18+). 79/79
(2026-11-28, after Phase 8 network mocking and Phase 9 chore-turn elimination). Contents in §31.6.
   - node scripts/ws-probe.js           end-to-end over the WS hub; prints "CAPTURE complete N chars".
   - There is NO chrome-driver test yet (§9 NEXT).

D. Greps: always exclude extension/ai-bundle.js (generated) and node_modules.

===============================================================================
13. DEBUGGING PROTOCOL FOR FUTURE SESSIONS
===============================================================================
1. Follow rule 2F. Name the runtime first: Forge page, extension service worker, AI page content
   script, or server process.
2. Ask for real output from the right place: Forge DevTools console (F12); the terminal running the
   launcher (server and driver logs); the AI page's DevTools console ([Prometheus] and
   [Prometheus Dock] lines); the extension service worker console (chrome://extensions -> "Inspect
   views: service worker"); the diagnostics dashboard (toolbar icon).
3. Quote what was observed, list hypotheses, pick the smallest diagnostic.
4. Change one mechanism, have the user verify it, then continue.
5. Provider-DOM bugs: get real element/class evidence before editing adapter.js or dom-hooks.js;
   remember isolated-world limits (§5C).
6. "The fix did nothing" is often a stale bundle. Confirm the launcher printed
   "[launch] built extension/ai-bundle.js (N bytes)" and the extension was reloaded.

===============================================================================
14. DEFINITION OF DONE FOR A CHANGE
===============================================================================
- Expected behavior and failure behavior are defined.
- Relevant regression tests pass (§12C), and a new test exists when logic changed (web-dev changes:
  node plugins/web-dev/test/run.js).
- The user verified it in the running app.
- This handoff is updated (status, risks, ids/contracts touched).
- No unrelated changes.

===============================================================================
15. PROVIDER GUIDE (HOW TO ADD A SITE)
===============================================================================

Create providers/<id>/ with:

1. metadata.js: module.exports = { id, label, url, note?, capabilities: { projects: bool } };
   id unique and not "forge". Invalid metadata is skipped with a warning. projects=true makes the
   driver expect a dock (project sidebar).
2. adapter.js (pure data), wrapped in an IIFE:
   globalThis.CockpitAdapters.push({ id, name, hostTest: /regex/, selectors: { composer, sendButton,
   stopControl, assistantRoot, assistantContent, completion, generating, comparison, errorCard,
   retryButton, codeHeader, codeCopyButton, noise, ...}, textSignals: {comparison: []}, dock?: {...},
   paste?: {...} });  Kill switches: noPaste, noTrustedTyping.
3. dom-hooks.js (optional) attaches adapter.hooks with any of: checkInterruptions(ctx) ->
   {status, reason, data, how} | null; handleChunking(ctx) -> bool; startNewChat(ctx) ->
   Promise<{ok, error?}> (length-limit recovery; swarm needs it for Qwen); detectSession(ctx) ->
   {newSession, detail} (§20.5). It finds its adapter via
   globalThis.CockpitAdapters.find(a => a.id === '<id>').

scripts/build-extension.js discovers provider folders alphabetically, syntax-checks each
adapter+hooks with vm.Script and wraps each in its own function, so one broken provider cannot
break another. It then concatenates agent-page/dom-utils.js, content-chat.js and dock-manager.js
into extension/ai-bundle.js. Generic code (agent-page/, server/, forge/) must never contain a
provider URL, class name or behavior; provider facts found there are bugs.

Also add the site's origin to extension/manifest.json host_permissions AND content_scripts.matches
AND web_accessible_resources.matches, and to AI_HOSTS in extension/background.js (the one remaining
provider fact in generic code; moving it into metadata is a known cleanup).

===============================================================================
16. FINAL GUIDANCE TO THE NEXT AI
===============================================================================

Think like an engineer joining a project with real user data, real provider drift and a working but
fragile automation surface. The central goal is a dependable, extensible local tool that uses free
chat interfaces for real development work without API credits.

Current state: Chrome-only. The driver works end to end on Qwen. Throttling is solved. Electron is
gone. DeepSeek is not yet verified on this driver. The AI can now build, serve, open, test whole
user flows, audit quality/responsiveness, auto-reload and debug a web app on localhost with few
turns (§31); crashes deliver automatic crime-scene reports (§31.11); scenarios wait for pending
auto-reloads (§31.12); one audit call gates overflow + accessibility (§31.13); one read-only call
says what kind of project a folder is and whether it must be built before serving (§31.14).
What to do next: §9.

Do not go in circles. Gather evidence, reason carefully, change one mechanism, prove the result. Do
not skip steps. Do not rewrite working parts. Do not resurrect Electron.

===============================================================================
17. WORKING AGREEMENT, ENVIRONMENT, KNOWN ISSUES
===============================================================================

17.1 WORKING AGREEMENT WITH THE USER
- The user is an absolute beginner. Plain language, one small step at a time, exact instructions.
  Code changes are given as "FIND [exact existing code] / REPLACE WITH [new code]" (and FIND /
  delete). New files are given in full. Say which file, and whether Ctrl+R in Forge, an extension
  reload or a launcher restart is needed.
- Ask the user to paste the current file before editing it; never patch from memory.
- Follow §2F and §2G. Ask for real console/terminal output. Mark unverified claims.
- The user wants a clear UI with no lost functionality, and dislikes redundant controls and status
  text. Remove, do not hide, unless code still writes into the element (§22.3).
- Do not shorten this handoff carelessly when asked to output it. It is a continuity document;
  remove only genuine repetition and finished-planning text.

17.2 ENVIRONMENT
Arch Linux, KDE Plasma, Wayland. Real Chrome (google-chrome-stable) via yay, launched with a
dedicated --user-data-dir=~/.prometheus-chrome. Node for the server and scripts. The old systemd
service qwen-bridge must stay disabled.

17.3 WHAT IS DONE (beyond the roadmap in §9)
Local server + Forge + /agent-ws hub; Chrome extension driver (tabs, trusted input, capture ticks,
hardening, diagnostics); throttling solved and measured; auto-dock, command timeouts, session
probe; one-command launcher; offline Forge start; bridge file writes; TUI handling; folder button;
tall-block capture recovery; web-dev Phases 0-7. NOT DONE: 30-minute covered-window regression,
packaging.

17.4 KNOWN ISSUES (carry forward)
K3  Hidden-tab capture VERIFIED for Qwen on KDE Wayland. DeepSeek hidden streaming UNVERIFIED.
    Other OSes untested.
K10 UNVERIFIED: new-session detection end to end. Read the "[chrome-driver] session probe" line.
K11 UNVERIFIED: length-limit recovery end to end (needs a real DeepSeek limit hit).
K12 UNVERIFIED: memory checkpoint quality over a real multi-feature session. First concrete evidence
    of a WORSE checkpoint landed in the Phase 5 scratch run (§10 P3, §31.13): wrong audit gotchas.
K14 The extension needs `debugger`; no infobar only because of --silent-debugger-extension-api.
    Launching Chrome by hand loses that.
(Resolved, kept for context: port 4321 held by the old systemd service; first prompt after docking
[Qwen replaces the composer element; content-chat re-finds the live one]; dock stuck at "loading"
[DOCK_HELLO re-sends, max 3]; libraries vendored; bridge file access does not depend on the folder
handle.)

17.5 HOUSEKEEPING LIST (low risk, do between features)
- Remove folder-panel.js and its import in main.js; run check-forge-imports.js.
- Remove or rebind the reserved open-diagnostics command.
- rmdir providers/chatgpt and providers/claude if still present (absent in the 2026-11-24 tree).
- Move/delete the stray root Funding.yml (still present 2026-11-24).
- Refresh docs/STRUCTURE.md (a replacement was drafted; applied status UNVERIFIED).
- Replace your-username placeholders in the README.
- Make plugins/mcp-filesystem allowedDirs match the real project folders; pin the MCP server version.
- Move AI_HOSTS out of background.js into provider metadata.
- code-intel check_syntax used ELECTRON_RUN_AS_NODE; verify it now uses plain `node` (UNVERIFIED).
- Add a web-dev test for web_open `dir`; optionally a `test:webdev` script in package.json.

===============================================================================
18. TARGET ARCHITECTURE: AGENTS
===============================================================================

18.1 What the user wants
- Provider picker in the chat input (DONE). Docking depends on site capability: projects (Qwen) vs
  only "new chat" (DeepSeek).
- Two rows: row 1 active agents, row 2 what the selected agent operates on ("surfaces", e.g.
  controlled web pages; the browser-control plane in §31 is the first surface type).
- A MAIN agent can work alone or coordinate others (swarm-like).
- MODE 1 (default): same account; extra agents on the same site dock to the SAME project but each
  starts its OWN new chat; the main agent collects replies.
- MODE 2: account pooling; each agent a different account; manual login first.

18.2 Design notes (proposals, UNVERIFIED until built)
- Same account = several tabs in ONE Chrome profile. Different accounts = one profile per account
  (own --user-data-dir, own window, same flags, extension loaded in each). Each profile's
  background connects to the same hub and must identify its account.
- Orchestration through tool_calls (spawn_agent / send_to_agent / read_agent_reply), handled in
  loop.js by sending transport messages, so orchestration lives in Forge and the driver stays dumb.
- Worker agents need their own prompt template and one requestId per agent. Forge's
  pendingRequestId / lastCaptureStatus / watchPendingAt are SINGLE values today; they must become
  per-agent maps for steps 5/6.
- Several accounts from one IP raise ban risk: opt-in, throwaway accounts first.

18.3 Build order
1-4b. DONE: agent registry keyed by AGENT ID, provider picker, capabilities, auto-dock on connect,
    per-agent close, dockStates (Map by tabId) and freshSessionTabs (Set) in Forge.
5. NEXT: second agent on the same account/project, separate chat. Requires: relax closeAll() in
   chrome-driver.js CONNECT_PROVIDER (it closes every other agent); let a second agent attach to an
   already-connected provider (the reuse branch returns the existing agent); a Qwen startNewChat
   hook; per-agent pendingRequestId / lastCaptureStatus / watchdog timers in Forge; an agent list in
   the UI (Chrome's tab strip shows the tabs, so the old custom tab bar is NOT needed, but Forge
   must show which agent is selected and which needs attention).
6. Orchestration tool calls and worker prompt template.
7. Second row (surfaces).
8. Multi-account mode (one Chrome profile per account).
9. Account pooling plugin and login automation (last, highest risk).

===============================================================================
19. WORKFLOW DECISIONS (permanent)
===============================================================================

19.1 Naming: extension/ now means the Chrome MV3 extension only. Old notes mentioning
electron/ai-page/ or ai-page/adapters.js mean agent-page/ and providers/<id>/ today.

19.2 The user does not intend to watch AI tabs. Do not design UI that assumes an AI tab is visible;
no auto-scroll, focus stealing or "look here" prompts aimed at an AI tab. A passive indicator is
allowed (the provider dot, the needsYouCard). (Dev-surface windows from web_open ARE meant to be
watched; see §31.10.)

19.3 The dock guard only tracks dock state reported during a DOCK_SETUP. If the user changes the
project in Qwen's sidebar, the driver does not notice. Do not add MutationObserver/polling to close
this without an explicit user decision.

19.4 Chrome-only was deliberate: Electron's fingerprint (no window.chrome, no plugins, no
proprietary codecs, UA/brand mismatch) is a class of bot-detection risk that real Chrome removes.
Do not propose going back.

===============================================================================
20. PROVIDERS, LENGTH-LIMIT RECOVERY, MEMORY, NEW-SESSION DETECTION
===============================================================================

20.1 DeepSeek adapter (APPLIED; verified on Electron, UNVERIFIED on Chrome)
- metadata: capabilities.projects=false (auto-dock skipped).
- adapter.js selectors: send = div.ds-button--primary.ds-button--circle.bd74640a; stop = same
  classes :not(.bd74640a); assistantRoot = .ds-message:has(.ds-assistant-message-main-content);
  completion = Read aloud / .db183363; noise = code-block-banner; newChatButton candidates filtered
  by SVG path signature; lengthLimitText regex and toast selectors.
- dom-hooks.js: checkInterruptions (length-limit toast), handleChunking (Continue button, latch,
  retry every 3 s, give up after clicks/15 s), startNewChat, detectSession. LL_PARTIAL_MAX and
  LL_THINK_MAX live here.
- dom-utils: toMarkdown skips role="button"; findCodeBody returns null for a <pre> with several
  content children (DeepSeek splits code into spans); tables convert to markdown tables.

20.2 Length-limit recovery (end-to-end UNVERIFIED, K11)
On the length-limit toast content-chat finishes with captureStatus 'length-limit' and sends
partialAnswer (tail of the visible reply, <= LL_PARTIAL_MAX) and thinkingTail (<= LL_THINK_MAX). The
driver passes both to Forge. Forge (handleLengthLimitCapture) caps at 2 consecutive recoveries,
posts NEW_CHAT (the provider hook clicks its New-chat button; no page reload), then
finishLengthLimitReload builds buildLengthLimitReloadPrompt (the ORIGINAL prompt + an INTERRUPTED
SESSION RECOVERY block) and sends it through sendPromptGuarded({remember:false}). On NEW_CHAT failure
the resume prompt is left in the prompt box for a manual send.

20.3 Design decisions locked
DeepSeek has no projects. Class hashes are the current differentiator for its identical icon
buttons. Non-interactive chrome (role=button, NOISE_CLASS, adapter noise) is skipped by toMarkdown
for all providers. innerText may be CSS-truncated; fallbacks use textContent with a length-ratio
threshold.

20.4 Memory (COMPLETE, partly UNVERIFIED in real use)
Five fields: project, decisions, gotchas, manifest, philosophy (the "state" key in memory objects
maps to philosophy). Paths: (1) auto-compact on DONE (loop sends the `compact` template; 'compact'
and 'agent_intake' replies never trigger another compact; the template is restored to agent_start;
pendingCompact is cleared on stop or send failure; the compact reply is TERMINAL); (2) checkpoints
during work (§6 item 13), applied from any reply; (3) manual Load/Save buttons (hidden legacy UI)
and project-switch / startup load of PROMETHEUS.md. The file format is pure strings
(prometheus-md.js); parsing only recognizes the five known "## " headers, so "## " lines inside a
section body are preserved. The tools section is not appended to compact / agent_intake prompts.

20.5 New-session detection (implemented; UNVERIFIED end to end, K10)
Purpose: when an agent's chat is brand new, the first prompt must carry current memory.
1. chrome-driver.probeSession(agentId, project) sends SESSION_PROBE (4 s timeout, kind 'PROBE');
   content-chat calls adapter.hooks.detectSession(ctx).
2. Dock providers: the probe runs on dock "ready" BEFORE the ready state is published. Non-dock
   providers: on the agent's FIRST SESSION_STATE_CHANGED.
3. The driver pushes SESSION_INFO {tabId, newSession, supported, detail} and logs
   "[chrome-driver] session probe <provider> {...}".
4. Forge: if newSession, add the tab to freshSessionTabs, resetChat, reload PROMETHEUS.md.
   sendPromptGuarded prepends newChatNotice() to the next prompt for that tab (not if the prompt
   already carries a NEW CHAT or RECOVERY block). The flag clears on SEND_RESULT ok.
5. Provider logic only in hooks: DeepSeek = URL equals the base URL and no assistant messages.
   Qwen = the URL equals the project's RECORDED landing URL (first probe of a project with no
   replies records it in localStorage "prometheus:landing-url:<project>").
Design choice: no separate priming message; every template already contains the memory fields.
Limits: detection only after connect/dock; a manual "New chat" mid-session is not noticed (use
/fresh); if localStorage is unusable in the content script the probe detail says so.

===============================================================================
21. CHANGELOG OF THE 2026-11 REVIEW (still in force)
===============================================================================
Forge: main.js compact flow uses the store and waits for send; a failed SEND_RESULT stops the loop;
length-limit uses sendPromptGuarded; export/import/clear hydrate and clean IndexedDB. loop.js:
stopLoop clears pendingCompact; tool-failure signatures use JSON. prompts.js: item 13, newChatNotice,
tools omitted for memory templates. filesystem.js: folder handle per workspace; ".git" blocked.
parser.js: strict header matching. prometheus-md.js: only known headers split sections; CRLF safe.
store.js: listenKeys per binding; setMany/getMany transactions. state.js: single migration write,
`switching` guard, deleteProject. bridge.js: terminal output capped at 3000 nodes. dom.js: toast
timer fix; askUser handles Esc (window.prompt is unusable).
Content scripts: error-retry cap, throttled comparison text scan, SESSION_PROBE, `injecting` guard,
finish() converts only a NEW reply, contenteditable-aware emptiness check, buildProbe KEPT (used by
the SETTLING auto-dump). dom-utils: checkVisibility fast path, markdown tables, <ol> numbering,
realClick KEPT (provider hooks use it). dock-manager: project-item selector from the adapter.
Server: default-deny auth, /run kills the tree after 120 s and settles once, /find async, CORS
loopback only, /plugin/* refuses node_modules and checks the path boundary, no SPA fallback.
Intentionally NOT done (need evidence): NOISE_CLASS token matching.

===============================================================================
22. FORGE UI (CURRENT STATE)
===============================================================================
Comments saying "§22 Phase N" in code are historical labels.

22.1 FILES
forge/index.html, css/style.css (base), css/codex.css (layout, composer, theme kit), css/panels.css
(settings, tools, drawer). Load order matters: later wins. Colors are CSS variables; new styling
uses variables. js/: main.js, core/, agent/, context/, ui/. Themes: §22.8.

22.2 LAYOUT
#appContainer: left sidebar (projects + files) | main column. There is NO right sidebar:
#rightSidebar is the BOTTOM DRAWER inside #mainContent (§22.5). Top bar (#topBar): left toggle,
project title button (#agentTabsContainer; click = back to the start screen), drawer toggle.
Shortcuts: Ctrl+B sidebar, Ctrl+J drawer, Ctrl+K palette, Ctrl+F chat search, Ctrl+L focus the box,
Ctrl+/ list. START SCREEN (welcome mode) is a screen only; the last project stays loaded underneath.
Scroll-down button uses left:calc(50% - 17px) and no transform (global button:active transform would
push it away).

22.3 HIDDEN LEGACY UI (STILL LOAD-BEARING)
#legacy-ui is display:none but is the source of many bindings. Do not delete or rename these ids
without moving the logic first:
- Store-bound fields: project, decisions, gotchas, manifest, philosophy, task, constraints,
  currentCode, errorLog, sessionLog, aiResponse, template, projectPath; plus bridgeUrl, bridgeToken,
  promptOut, reportOutput, stepStatus radios, projectSelect, targetTabSelect, dockStatus,
  sessionStatus, transportStatus, treeStatus, dirStatus, bridgeStatus, pluginList, pluginCount,
  pluginConsole, loopStatus, liveTerminal/terminalOutput/terminalCommand.
- Buttons the new UI clicks: parseBtn, loopToggleBtn, loopStopBtn, testBridgeBtn, findPathBtn,
  loadTreeBtn, selectDirBtn, buildBtn, sendToChatBtn, dockBtn, cancelCaptureBtn, loadMdBtn,
  saveMdBtn, exportBtn, importFile, clearBtn, starterBtn, saveNow, reloadContextBtn, buildReportBtn,
  addProjectBtn, deleteProjectBtn, and the loop checkboxes (loopAutoParse, loopAutoExecute,
  loopRequireApproval, loopAutoReport, loopMaxRetries).
- #template <select> is MOVED into #templateSelectHost; #checklist, #workspaceFeed and
  #workspaceTerminal are MOVED into the drawer by ui/drawer.js (which first empties #rightSidebar,
  so those nodes must be fetched before; keep that order).
- #providerStatusText and #chatActionHost must stay in the DOM.
- #btnOpenFolder (left sidebar) is the single folder button; #folderPanel is no longer created.
- askUser uses the #askDialog <dialog> (window.prompt is unusable).

22.4 CHAT
- One scroller #chatScroll holds #chatMessagesPanel (messages) and #chatActionHost (approval,
  questions, dock, needs-you, paste-reply and prompt cards), so cards that need the user appear IN
  the conversation. Sticks to the bottom unless scrolled up; a jump-to-latest button appears;
  adding an action card forces a scroll to the bottom.
- Messages: user bubble (Edit puts the text back in the box), AI reply (short view: status line,
  SUMMARY, "Show full reply"; open state survives a redraw via openReplies; hover actions Copy,
  Parse, Retry on the last reply), streaming bubble. EVENT ROWS: files written, patches applied,
  commands run and tool results are role:"event" entries (click for output; textContent only).
  User and assistant rows are deduplicated by requestId.
- Composer: [provider pill] [template] [Auto-loop chip] [Paste reply] and a round Send button.
  While a request is pending Send becomes a red STOP button plus an elapsed timer. Stop = loop stop
  + CANCEL_CAPTURE; content-chat also presses the AI page's own stop control. A cancelled capture
  ("Cancelled by user.") is swallowed so no Paste-reply card opens. The provider menu lists names
  only; the dot is the connection indicator. Right-click the pill closes the current agent.
  Slash commands: /preview /paste /loop /stop /retry /clear /export /context /theme /template
  /fresh /help (a no-argument command matches only when nothing follows it). Prompt history
  (Up/Down on an empty box, last 50), per-project drafts, drop text files on the chat to add them to
  the next prompt only (UNVERIFIED in Chrome). "Build prompt" was removed; /preview shows the prompt
  card.
- Context chip (ui/context-meter.js): "next prompt / chat so far"; opens the AI context panel.
- Toasts are stacked (#toastStack). Desktop notification/sound when Forge is not focused and the AI
  finished or an action card appears (prefs.js notify()). Prefs: text size, chat width, notify, sound.
- Loop banner (#loopBanner) above the composer while armed, with an "Ask me before running"
  checkbox mirroring #loopRequireApproval.
- Stall watchdog: measured from when the prompt went out. It fires when the page reports idle for
  20 s while we wait, or 60 s waited with 60 s of silence (progress and heartbeat). It ABANDONS the
  request (Send returns), opens the paste card pre-filled with the last streamed text, and leaves
  the loop armed so a pasted reply continues it.
- needsYouCard (session needs_input) and dockCard (dock failed, Retry sync) live in the action host.
  Tool calls from the loop DO create event rows (toolExecuted listener).

22.5 DRAWER (ui/drawer.js)
Bottom panel, closed by default, Ctrl+J. Drag the top edge to resize (height in prometheus-drawer-h),
double-click or the maximize button for 72vh, Esc restores. Tabs: Reply (#checklist, collapsible
sections, summary chips), Activity (#workspaceFeed, filters All/Files/Patches/Commands, Clear, "Run
again"), Terminal (#workspaceTerminal with Running/Exit N status, Copy, Clear). Header buttons
Parse, Write files (disabled until the reply has files; shows a count), Apply patches, Report
results. A parse shows a count badge on Reply (the drawer does not open by itself); a command
switches to Terminal.

22.6 LEFT SIDEBAR
Project list, one "📁 Open folder…" button, files tree (plain text from GET /tree, NOT clickable),
footer: Command palette, Settings, Tools & plugins. Width resizable (prometheus-ui-layout). It sits
ABOVE the theme layer (z-index).

22.7 MODALS
Settings (ui/settings.js, actions in main.js settingsActions()): Appearance (themes, text size, chat
width, notifications), Connection (status, address, token, Test), Project folder, Auto-loop (mirrors
the hidden checkboxes), AI context (§24 limits), Memory & data (load/save PROMETHEUS.md, reload
context, starter, export/import, Clear all). Every action shows a spinner, then a green check or red
cross with the reason. The sidebar "Open folder…" picks a folder, links it, then asks the server
(/find) for its absolute path: one match sets the command path, several ask for a number, none tells
you to type it. The Settings "Link folder" action also sets the command path.
Tools & plugins (ui/tools-modal.js): grouped by plugin (§9.5), collapsed, search, read-only /
may-change tags (a GUESS), Run opens a typed form (enum, boolean, number, JSON; cwd filled from the
project path), result card with timing, Copy, Add to chat (becomes an event row), recent runs.

22.8 THEMES (forge/themes)
A theme is a FOLDER: theme.js (default export {id,label,scheme,vars,attrs,css,strings,decorate,
mount}) and optional theme.css loaded only while active. Add one: copy _template, rename, add the id
to THEME_IDS in themes/index.js (the only edit outside the folder). Engine: applies vars and
data-theme/data-msg/data-input on <html>, loads css, runs decorate() on every chat row (inserted
nodes need data-theme-deco), mount(ctx) once (ctx.on('generating'|'send'|'reply'|'error'),
ctx.layer(el), ctx.asset(file)), data-generating on <html>, strings override the placeholder and
"Receiving reply…". _kit.js: avatars(), tags(), particles(), mascot(). Shipped: midnight, light,
terminal, aurora, ember, nord, sakura. The old tabbarCss is ignored.

22.9 PROVIDER PICKER
renderTargetTabs renders the provider list FIRST, so it is populated even with no agent connected.
The first PING is retried at 0.3/1.2/3/6 s while no provider list is known. Connecting a provider
always makes it the active agent.

22.10 REGISTRIES (ui/registries/panels.js, tabs.js, components.js)
NOT imported by anything.

22.11 OPEN UI WORK
Clickable file tree (needs a JSON route); theme cleanup (hardcoded colors in style.css); per-agent
list and the surface row (§18.3 steps 5 and 7); plugin console log not surfaced in Tools & plugins;
no automated UI tests (forge/tests.html covers parser/state only).

22.12 HARD REQUIREMENTS AND TRAPS (still binding)
1. AI output is untrusted: DOMPurify for markdown, textContent for everything else (file names,
   commands, tool results, theme strings, event rows). Never innerHTML AI text.
2. The AI page is a real Chrome tab the user can click; §19.2 forbids focus stealing.
3. Hidden tabs must keep working (§28.3). Streaming progress stays throttled (1/s).
4. Provider facts stay in providers/<name>/ (§2C). The chat UI must not know Qwen/DeepSeek details.
5. The loop must keep working: approval gate, questions card and paste-reply card live in
   #chatActionHost inside #chatScroll. loop.js showApprovalGate inserts there.
6. Before editing a UI file, ask for its current contents.

===============================================================================
23. TRUSTED INPUT, IDENTITY AND DETECTION POSTURE
===============================================================================

23.1 HOW IT WORKS (verified from source)
- extension/background.js attaches chrome.debugger ('1.3') per AI tab in ensureAttached(), lazily,
  and tracks attached tab ids. hardenTab() applies, each in its own try/catch:
  chrome.tabs.update(tabId,{autoDiscardable:false}); Emulation.setFocusEmulationEnabled
  {enabled:true}; Page.enable; Page.setWebLifecycleState {state:'active'}.
  Domains used on AI tabs: Input.*, Emulation.*, Page.enable + Page.setWebLifecycleState.
  Runtime / Debugger / Console are NEVER enabled on AI tabs (sites can detect those). Dev surfaces
  (§31) do enable them, on localhost only, behind the browser-control rails.
- Input path: dom-utils trusted() -> chrome.runtime.sendMessage({action:'TRUSTED_INPUT', op, ...})
  -> background.js trustedInput(tabId, op) -> CDP. Ops: click {x,y} (mousePressed+mouseReleased);
  type {text} (Input.insertText); key {key} (rawKeyDown+keyUp; Enter is the used one); paste {text}
  (writeClipboard then Ctrl+V with modifiers:2). writeClipboard tries navigator.clipboard in the
  service worker and falls back to the offscreen document (reason 'BLOBS'), so no tab needs focus.
- dom-utils gates: HAS_CDP is true whenever chrome.runtime.sendMessage exists. clickTrusted logs
  "click target OK/MISSED", runs waitMainThreadIdle(2500), re-measures the rect, and sends a
  deadline of Date.now()+2500 with a page-side timeout of 4500 so a late click cannot land on the
  stop button that replaces send. typeTrusted/pressKeyTrusted fall back to synthetic events with a
  logged warning. pasteTrusted falls back to pasteViaClipboard (execCommand copy+paste).
- Injection order (content-chat injectPrompt): clear leftover chips -> select composer content ->
  pasteTrusted -> accept only if the text is in the box OR the provider's chip is visible AND send
  is enabled -> else trusted typing -> else synthetic typing. Send: click the send button, then
  Enter as fallback. Kill switches: pasteOff / trustedTypingOff per page session, noPaste /
  noTrustedTyping per provider.
- Identity: NONE is spoofed. Real Chrome supplies a genuine UA, client hints, plugins, codecs.

23.2 DETECTION POSTURE (assessment, UNVERIFIED against real detectors)
Helps: genuine Chrome fingerprint and network stack; no webdriver flag; no Runtime/Console domain
on AI tabs; trusted paste that produces DeepSeek's chip; trusted clicks and Enter; the content
script lives in the isolated world. Hurts/unknown: mechanically regular clicks (no curved path); the
debugger is attached to every AI tab (Input-only CDP is hard to detect but not proven invisible;
--silent-debugger-extension-api hides the infobar from the USER, not the page); server-side
behaviour (identical large prompts, regular cadence) cannot be fixed client-side; account/IP/terms
are outside our control. Rule: no more stealth without evidence of an actual block (§2F).

23.3 PASTE FINDINGS (measured)
- document.execCommand('paste') from a content script produces a TRUSTED paste event.
- DeepSeek's attachment chip is CONTENT-based, not trust-based: a single-line 1500-char run stayed
  plain text; a realistic multi-line 2000-char prompt became a chip. Both were trusted.
- Clipboard paste needs the tab focused; CDP Ctrl+V does not. Hence CDP paste, execCommand fallback.

===============================================================================
24. PROMPT PIPELINE, CODE INTELLIGENCE
===============================================================================

24.1 WHY IT WAS REBUILT
The old prompt had no code awareness (raw tree, whole-file reads), re-sent rules/memory/tool schemas
every turn, stored every report twice, left tool/command output unbounded, and wrote the generated
tree into the manifest.

24.2 FILES
forge/js/core/prompts.js is a THIN FACADE (buildPrompt = context buildContextPrompt,
populateTemplateSelect, newChatNotice). The work is in forge/js/context/:
- index.js     assemble(): sections -> hash -> unchanged/deferred/sent -> fitToBudget -> text.
               Exports buildContextPrompt, commitPrompt, previewContext (no side effects),
               getLastReport, initContext, resetChat, noteReply, forceFullNext, listTemplates.
- sections.js  registerSection({id, build|field|text, title, cadence 'change'|'always', priority
               (higher = trimmed first, 1 = never), maxTokens, minTokens, trim, minGap, reminder,
               deferNote}). Built-in sections: role, rules, output, six project-memory sections,
               repoMap, sessionLog, tools.
- templates.js registerTemplate({id, label, sections, fullContext}). Ids: agent_start, agent_report,
               agent_reload, compact, agent_intake, universal, feature, bug, review, re_function.
               A plugin template registered through CockpitAPI.registerTemplate still wins.
- budget.js    pure: estimateTokens (chars/3.8), trimText, clipOutput, clipToolResult,
               clipLogEntry, fitToBudget.
- log.js       pure: logDelta, dropLatestIfDup, reportBody.
- chat-state.js per-agent record of what the chat already has (hashes, sent count, log snapshot,
               forceFull).
- retrieval.js talks to code-intel: tool cache (30 s), repoMap (60 s cache), prepareToolArgs,
               readFileSpec, runDiagnostics, touchFile (focus list of 8). Degrades to the old
               behaviour when the plugin is missing.
- settings.js  limits, localStorage prometheus-context. Defaults: delta true, refreshEvery 8,
               promptBudget 24000, mapBudget 1800, logBudget 3000, toolResultTokens 4500,
               outputLines 120, readTotalChars 48000, readFileLines 300, chatWindow 64000,
               diagnostics true, hiddenTools 'read_file,read_text_file,read_media_file,
               read_multiple_files,list_allowed_directories,list_directory_with_sizes,
               directory_tree,search_files' (hidden only when search_code exists).
To add context: registerSection(...) and put its id in a template. To add a template:
registerTemplate(...).

24.3 WHEN A FULL CONTEXT IS SENT
Full when: template.fullContext (compact, agent_reload, agent_intake); first prompt of a chat; chat
reset; user asked (/fresh or the meter button); every refreshEvery prompts; delta off. Otherwise
unchanged cadence:'change' sections become one line "[Not repeated (unchanged, already in this
chat): ...]" plus short reminders for rules/output. The chat "remembers" a prompt only after
SEND_RESULT ok (commitPrompt). chat-state is keyed by the selected agent id and RESETS on:
SESSION_INFO newSession, project switch, length-limit recovery (which also rebuilds lastSentPrompt
as FULL). Known gap: a manual "New chat" in the AI page is not noticed; use /fresh.

24.4 CODE INTELLIGENCE PLUGIN (plugins/code-intel, server side)
Tools: repo_map (ranked by import in-degree, task words, recently touched files; incremental index
by mtime), search_code (string/regex, glob, context), find_symbol (definitions + first 15 uses),
read_code (range, one symbol, or outline for files over maxLines), check_syntax (JS via node
--check, JSON, python3 ast, bash -n; never runs code). All annotated readOnlyHint. Symbols are REGEX
based ("ctags-lite", not an AST): lib/languages.js is the single place to add languages or swap in
tree-sitter. Secrets are never mapped, searched, read or checked (.env, keys, .git, credentials);
.gitignore is respected. prepareToolArgs forces cwd to the project root for tools that take one and
resolves relative path/source/destination against the root for tools that do not.
Not done: embeddings/RAG, a real LSP.

24.5 LOOP AND REPORT BEHAVIOUR
loop.js: command output clipped (outputLines), tool results clipped (toolResultTokens); the session
log stores a short version of each report while the prompt carries the full one once; files just
written are syntax-checked and the result goes into the report; tool args pass through
prepareToolArgs. prometheus-md.js stripGenerated() removes the generated tree block from the
manifest in prompts and PROMETHEUS.md. Reports are capped at 12000 chars (3000 head + 9000 tail).

24.6 WRITE-PATH GUIDANCE (rev 29, extended rev 32)
Two ways exist to change a file: native FILES / FIND/REPLACE blocks (parsed by Forge, written
through the bridge /write, syntax-checked, and the trigger for web-dev auto-reload) and registered
filesystem tools (mcp-filesystem write_file/edit_file). Prompt text in sections.js tells the AI to
use ONLY the native blocks for anything inside the project root and filesystem tools only outside
it. Note: MCP writes do NOT pass through /write, so they would not trigger auto-reload (§31.10).
Rev 32: OUTPUT item 5 AND the every-turn output reminder also say: for each change emit EITHER a
complete FILES block OR a FIND/REPLACE patch, NEVER both for the same file in one reply (the Phase 5
Qwen run emitted both for 6 fixes = 12 writes; a patch can fail when its FIND text was already
replaced by the FILES write). The reminder matters because in delta mode the full OUTPUT section is
not re-sent (§24.3). Verified via /preview; no test covers prompt wording.

===============================================================================
25. BAN FINDINGS AND PASTE WORK
===============================================================================

25.1 FACTS
- DeepSeek suspended the first account twice ("Due to violation of user policies, your account has
  been suspended until November 14, 2026 00:28."). Only 3 prompts had been sent and the user was
  logged out on the first one, so the "volume and cadence" theory was WRONG for that account.
- A new account used MANUALLY in real Chrome with the big prompts was not flagged: account, home IP
  and prompt content are cleared. What differed was how the app looked or behaved.
- DeepSeek turns a long multi-line paste into an ATTACHMENT CHIP (file icon, a name like "STATUS
  READY.txt", a "Paste original" button, a close "x") and answers normally. Qwen has no chip. The
  old app inserted text straight into the box (insertText or a value setter), which a human cannot
  do. Strongest suspect, NOT proven.
- Other Electron tells (gone with real Chrome): no window.chrome, no plugins, no proprietary
  codecs, UA override claiming Chrome brands.
- Rejected approaches: ScrapingBee, AgentQL, ds2api-style headless bridges, anti-detect browsers and
  Browserbase. Camoufox: last resort only.
- The "pacing / hourly cap" loop edits proposed 2026-11-07 were NOT applied (premise wrong). Do not
  re-propose them as a ban fix.

25.2 PASTE-FIRST (implemented, verified on Qwen)
background.js writeClipboard (service worker, falling back to offscreen 'BLOBS'); then CDP Ctrl+V
produces a genuine trusted paste in a BACKGROUND tab. content-chat accepts the paste only if the
text is in the box OR the chip is visible AND send is enabled; otherwise pasteOff for the page
session and fall back to trusted typing, then synthetic. Chip mode: "sent" means the chip is GONE;
clearChips() removes leftovers first. Per-provider data: adapter.js paste: { attachmentText (regex
on the chip's button text), attachmentSelectors?, chipRoot, removeIconPath }. DeepSeek:
/paste original/i, '.ds-animated-size-item', 'M10.6074 4.40278'. Qwen: no paste key. Log lines:
"Prompt PASTED (trusted) in N ms (... chars, chip=true|false)", "Paste did not land".
Gaps: the system clipboard is briefly overwritten; a failed send can leave a chip (clearChips
handles it, UNVERIFIED); a non-English DeepSeek UI needs a different attachmentText regex.

25.3 QWEN CREATE-PROJECT BUG (FIXED, user confirmed)
Cause: a Forge project named "new project" collided with Qwen's create button, itself a
.project-item whose text is "New Project"; findProjectItem matched the button and the dock kept
clicking it. Fix: providers/qwen/adapter.js dock.project.createRow =
'.project-item:has([*|href="#qwpcicon-add"])' (recognised by its icon); dock-manager.js isCreateRow()
skips it in findProjectItem/isProjectSelected and uses it as the create trigger. Also: dock uses
D.realClick; D.typeTrusted takes only the text and types into the FOCUSED field, so the dock clicks
and focuses the input first and verifies the value. Confirm-button regex
/^(create(\s*project)?|confirm|ok)$/i. Qwen's name input is .pnn-edit__input; confirm starts disabled.

===============================================================================
26. (merged) UI CHANGES AFTER THE REDESIGN
===============================================================================
Status notes from this section now live in §22 (layout, chat, drawer, modals, cards). Still
relevant: retrieval.prepareToolArgs resolves relative paths for filesystem tools; the tools section
tells the AI not to use built-in function calling; parser FILE_HINT_RE accepts a leading "//".

===============================================================================
27. MIGRATION DECISION (2026-11-08) — DONE, kept for the evidence
===============================================================================

History: extension + bridge (Chrome throttled the AI tab) -> Electron (throttling solved, exposed to
bot detection) -> real Chrome launched by us with anti-throttle flags plus an extension (the only
implementation now).

27.1 Throttle evidence (user, real Chrome on Arch)
With the flags, page covered for hours: 86,108 ticks of a 100 ms timer, 2 late. Without: 253 ticks,
76 late (~30%). Flags are command-line switches, not chrome://flags entries; Memory Saver must also
be off for the profile.

27.2 Risks — all resolved
Extensions cannot create isTrusted events: execCommand('paste') and CDP Input are trusted (§23.3).
Branded Chrome ignores --load-extension: load unpacked once by hand in the dedicated profile. MV3
workers can be stopped: an open WebSocket + 30 s alarm + the diagnostics port keep it alive;
reconnect is automatic. Wayland cannot raise another window: accepted (nothing needs raising).
Fingerprint: genuine Chrome.

27.3 Still open from the original plan
- An API driver (no browser: DeepSeek API, Google AI Studio, OpenRouter free models). Limits and
  prices UNVERIFIED. The cleanest ban-proof path for DeepSeek; not built.
- Android: Chrome for Android has no extensions. Realistic version: Forge as a remote control over
  LAN/Tailscale to the desktop server, which needs real authentication first.

===============================================================================
28. THE CHROME DRIVER (authoritative)
===============================================================================

28.1 COMPONENTS

server/server.js
- Fastify on 127.0.0.1:4321. Serves forge/ statically, /run /read /write /tree /find /info,
  /plugins /plugin/*, /api/tools /api/tools/:name/execute, SSE /events, /health.
- After listen, creates the /agent-ws hub: two pools (extSockets, forgeSockets). Extension upgrades
  are accepted from chrome-extension:// origins; Forge/probe upgrades must carry ?token=<TOKEN>.
  CDP_* messages go ONLY to the browser-control service (routed before driver.handleExt); other
  extension messages go to driver.handleExt; Forge messages go to driver.handleForge and replies are
  sent back on that socket; driver.pushToForge broadcasts to all Forge sockets.

server/chrome-driver.js
- Agent registry: agents Map (agent id -> {id, providerId, label, url, tabId, session, dock,
  probed}), tabToAgent Map, selected agent id.
- handleForge: PING, SELECT_TARGET, CONNECT_PROVIDER, CLOSE_AGENT, SEND_PROMPT, CANCEL_CAPTURE,
  NEW_CHAT, DOCK_ENSURE, DOCK_ENSURE_AND_SYNC.
- handleExt: EXT_HELLO (reconcile: drop agents whose tab is gone), TAB_OPENED, TAB_OPEN_FAILED,
  TAB_CLOSED, CMD_RESULT, SESSION_STATE_CHANGED, RESPONSE_PROGRESS, RESPONSE_SCRAPED, DOCK_PROGRESS,
  DOCK_HELLO.
- COMMAND TRACKING: every command gets a requestId and a kind (SEND, NEWCHAT, CANCEL, DOCK, PROBE)
  with a timer (20 s; PROBE 4 s). On timeout it pushes the matching failure result (and fails the
  dock for DOCK). CMD_RESULT is routed ONLY by a tracked entry; unknown or late answers are IGNORED.
- CONNECT_PROVIDER requires hasExt(); with no extension socket it returns an explicit error. It
  closes other agents (closeAll) so only one provider is connected (relax for swarm, §18.3). A second
  CONNECT_PROVIDER for the same provider within 15 s of creation reuses the still-opening agent.
- probeSession sends SESSION_PROBE and pushes SESSION_INFO (§20.5).

extension/background.js
- WS client to /agent-ws with automatic reconnect; EXT_HELLO reports existing AI tabs (AI_HOSTS
  currently chat.qwen.ai and chat.deepseek.com).
- Tab management: OPEN_TAB (reuses an existing tab for the same host, else
  chrome.tabs.create({active:false})), CLOSE_TAB, TAB_OPENED/TAB_OPEN_FAILED, onRemoved -> TAB_CLOSED,
  onUpdated -> harden on load.
- Command relay: INJECT_PROMPT, CANCEL_CAPTURE, NEW_CHAT, SESSION_PROBE, DOCK_SETUP ->
  chrome.tabs.sendMessage, answer wrapped as CMD_RESULT with the same requestId.
- CDP trusted input (§23.1) and tab hardening.
- Capture driver: a `capturing` Set of tab ids; while non-empty, a service-worker interval sends
  PROMETHEUS_TICK every CFG.tickMs (default 400 ms) and records the round-trip time. Unthrottled
  because it is not a page timer.
- CAPTURE-LOSS DETECTION: `inflight` (tabId -> {requestId, since}) and `suspect` maps. If the page
  stops confirming a pending capture (tick unreachable or pending:false) for LOST_GRACE_MS (3000),
  background sends a failed RESPONSE_SCRAPED with captureHow 'capture-lost' ("The AI page was
  reloaded or navigated away before the reply finished."). The URL is never used (in-page SPA
  navigation keeps the content script alive). UNVERIFIED end to end.
- Diagnostics: DIAG_REPORT snapshots; a 'prometheus-diag' port with DIAG_GET / DIAG_SET /
  DIAG_HARDEN / DIAG_RESET / DIAG_FOCUS_TAB / DIAG_CLOSE_TAB / DIAG_OPEN_PROVIDER / DIAG_REATTACH;
  snapshot broadcast every 700 ms; bounded event log; config in chrome.storage.local ('diagCfg').
- Keepalive: chrome.alarms 'prometheus-keepalive' every 30 s reconnects the socket, restarts the
  tick loop if needed and re-hardens AI tabs; onStartup/onInstalled also connect.
- Generic browser control section (CDP_*): §31.2.
- Toolbar icon opens the diagnostics page. Hotkey command 'send-test-prompt' sends a test prompt to
  the active tab.

extension/ai-bundle.js (GENERATED)
Built by scripts/build-extension.js from providers/*/adapter.js + dom-hooks.js (each in its own IIFE,
syntax-checked) then agent-page/dom-utils.js, content-chat.js, dock-manager.js, wrapped in
__prometheusRunContent() and run on DOMContentLoaded (or at once if already parsed). chrome.runtime
is the real API; there is no shim.

agent-page/content-chat.js
- Capture state machine: IDLE, SENDING, AWAITING, STREAMING, SETTLING, NEEDS_INPUT, COMPLETE, FAILED,
  LENGTH_LIMIT. POLL_MS 400, SETTLE_MS 3000, MIN_TURN_MS 1500, AWAIT_FIRST_MS 180000 (queues and
  slow starts exist), MAX_WAIT_MS 15 min, HEARTBEAT_MS 10000, IDLE_POLL_MS 2000. Without a machine
  block the settle window is 4x (the reply may only be paused).
- Exposes globalThis.__prometheusTick(): the single entry point called by the service-worker
  PROMETHEUS_TICK, the in-page worker clock and the page's own (clampable) interval.
- finish() converts only a NEW reply, repairs a missing closing fence, logs "FENCE-LOSS evidence"
  when a machine block arrives without fences, and auto-dumps buildProbe() when SETTLING has no text.
- Tall-block recovery (§31.8) runs during SETTLING; finish() stays strictly synchronous.

28.2 STARTUP AND FLOWS
Startup: launcher rebuilds the bundle -> spawns server/server.js -> waits for /health -> spawns
Chrome with the flags and opens Forge -> the extension connects to /agent-ws and sends EXT_HELLO.
Connecting a provider: Forge CONNECT_PROVIDER -> driver creates the agent, selects it, sends
OPEN_TAB -> background opens/reuses the tab, hardens it, replies TAB_OPENED -> driver records the
tab id, publishes DOCK_STATE 'none' for dock providers, pushes TARGET_CHANGED -> Forge arms
auto-dock. The agent's first SESSION_STATE_CHANGED proves the content script is alive and triggers
the dock (and, for non-dock providers, the session probe).
Sending a prompt: Forge SEND_PROMPT (requestId) -> driver tracks kind SEND and forwards INJECT_PROMPT
-> background hardens the tab, marks it capturing, starts the tick loop, forwards to the content
script -> content-chat pastes (trusted) and clicks send -> CMD_RESULT becomes SEND_RESULT -> Forge
records the user row and commits the prompt context -> RESPONSE_PROGRESS streams -> RESPONSE_SCRAPED
becomes RECEIVE_RESPONSE -> Forge records the assistant row, parses, and continues the loop if armed.

28.3 THROTTLING — SOLVED, THREE LAYERS
Layer 1, Chrome flags (scripts/launch-chrome.js; matches the source 2026-11-24):
  --user-data-dir=~/.prometheus-chrome --disable-renderer-backgrounding
  --disable-background-timer-throttling --disable-backgrounding-occluded-windows
  --disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,TabHoverCards,
  TabHoverCardImages,ProactiveTabFreezeAndTabDiscard --disable-background-media-suspend
  --silent-debugger-extension-api --no-first-run --no-default-browser-check
  Also turn Memory Saver off for this profile. (macOS/Windows binaries are named in the launcher but
  untested.)
Layer 2, CDP tab hardening (hardenTab, re-asserted every CFG.hardenSec): autoDiscardable:false, focus
  emulation, Page.setWebLifecycleState 'active'.
Layer 3, unthrottled ticks: a dedicated Web Worker (extension/diagnostics/diag-worker.js) ticks
  inside the AI page and calls __prometheusTick(); worker timers are not clamped. Independently the
  service worker sends PROMETHEUS_TICK.
Measured (foreground baseline): page timer p95 502 ms vs 500 ms target, 0% late; worker clock 400 ms
average over 1101 beats. rAF dropping to 0-15 fps in a background tab is NORMAL and irrelevant
(capture never uses rAF). What matters is page-timer interval vs the worker clock: if the page timer
spikes but the worker stays flat, capture is still driven; if BOTH spike, enable Audio keep-awake.
The probe and worker also keep the page busy enough that Chrome does not treat it as idle, which is
why the throttling symptom disappeared once diagnostics existed; it runs whether or not the
dashboard is open.

28.4 DIAGNOSTICS DASHBOARD (toolbar icon)
Shows bridge/driver/tab-count/uptime chips; a verdict card; one card per AI tab (provider, URL,
visibility, focus, window state, CDP status, capture state, page-timer and worker-clock metrics,
extension tick RTT, rAF fps, audio state); three sparklines; a filterable event log. Controls: probe
interval, capture tick, re-harden interval, smoothing, sample window, tab filter; toggles for worker
clock, audio keep-awake (19 kHz tone at low gain; adds a speaker icon; off by default), focus
emulation, lifecycle active, block discard, probes running; buttons Harden all, Export JSON, Copy
report, Reset statistics, Clear event log.

28.5 BUGS FOUND AND FIXED IN THIS DRIVER (all user-verified)
1 Provider selection did not switch (now always selects the connected/reused agent). 2 Phantom
"connected" labels (names only; the dot is the indicator). 3 Service worker registration failed
(invalid listener; offscreen reason). 4 Duplicate chat messages (single socket; kind-based routing;
requestId dedupe). 5 No command timeout (20 s, PROBE 4 s). 6 Session probe added. 7 Docking race
(auto-dock on first SESSION_STATE_CHANGED, before the selected-tab guard). 8 Stall watchdog fired
instantly (measures from watchPendingAt/watchLastProgress). 9 Send stuck as Stop (abandonPendingRequest).
10 Loop never ended after the memory update (compact turn is terminal).
Remaining: the FIRST dock attempt can fail "Could not open sidebar"; the retry succeeds (§10 P3).

28.6 FILE OWNERSHIP (quick map)
server/server.js HTTP+SSE+WS hub+plugin host | server/chrome-driver.js agent registry, request
contract, timeouts, probe | server/providers.js provider metadata | server/browser-control.js CDP
surface plane | extension/manifest.json permissions, hosts, content scripts, commands |
extension/background.js service worker | extension/offscreen/* clipboard | extension/diagnostics/*
dashboard, probe, worker clock | agent-page/* content scripts | providers/<id>/* site facts |
forge/js/agent/ws-transport.js live transport | scripts/build-extension.js bundle builder |
scripts/launch-chrome.js launcher | scripts/ws-probe.js WS end-to-end test.

===============================================================================
29. RESTRUCTURE LOG (2026-11-15) — path rules worth remembering
===============================================================================
Moved: electron/ai-page/{content-chat,dom-utils,dock-manager}.js -> agent-page/; electron/providers.js
-> server/providers.js; build-ai-preload.js (bundle builder only) -> scripts/build-extension.js;
bridge-server/ -> server/ (bridge.js -> server.js); chrome-extension/ -> extension/ (offscreen and
diagnostics grouped into subfolders). Deleted: electron/ entirely, chrome-paste-probe/, release/, the
Electron transport test and golden file, Electron entries in the root package.json,
PALETTE_KEYS/publishPalette in themes/index.js.

Path rules that made it safe:
- chrome.runtime.getURL() resolves from the EXTENSION ROOT, not the script's folder (diag-probe.js
  asks for 'diagnostics/diag-worker.js').
- HTML src/href resolve from the HTML FILE; files that move together keep relative references.
- manifest content_scripts.js and web_accessible_resources are extension-root relative (both need
  the diagnostics/ prefix). The worker MUST stay web-accessible or the unthrottled clock dies.
- path.join(__dirname, '..', X) is invariant under a same-depth folder rename.
- The chrome-extension:// origin check in server.js is FUNCTIONAL; comment sweeps must not touch it.
Order to repeat for future moves: commit; move shared load-bearing code out first and update every
reference; verify; only then delete the old shell; rename folders; group internals; sweep stale
comments; rebuild and re-verify. (Deleting first would have broken the driver.)

===============================================================================
30. BRIDGE FILE ACCESS, TUI HANDLING, FOLDER FLOW (rev 26)
===============================================================================
30.1 SCREEN-REDRAWING (TUI) PROGRAMS (cmatrix, htop...)
server.js: INTERACTIVE_MS 400, INTERACTIVE_BYTES 2048, CSI ratio 0.35. On detection the live relay is
cut, then SIGINT, then SIGKILL after 250 ms. RELAY_MAX 65536. Output is discarded only when WE
stopped the program, or when it exited cleanly (code 0) with >= 8 KB and >= 50% escape codes. The
result carries interactive:true and a brief (<= 400 chars) for the AI: "...started fine and was
stopped automatically after Ns... This is NOT an error: do not retry it. Treat the step as done, or
ask the user to check it visually." command_complete broadcasts code 0 (or -1 instead of null) for
those. loop.js counts an interactive result as ok and reports only the brief; the chat row shows
"stopped automatically"; bridge.js appendToTerminal strips ANSI codes.

30.2 BUG SWEEP (rev 26)
parser: per-command (expect)/(verify). composer: no-arg slash commands match only when nothing
follows. askUser: Esc handling, a second call closes an open dialog. state.js: no extra empty
"Default" project when the saved pointer is invalid. filesystem.js: applyPatch refuses an empty FIND;
renameDirHandle keeps the linked folder on rename. bridge.js: checkBridgeConnection(quiet, force)
caches success for 15 s; 'bridge-authenticated' fires only on the first success. main.js
CockpitAPI.runCommand refuses to run with no project path (the server would fall back to its own
folder). server: socket 'error' listener, stdin closed on /run, /find accepts a full path.

30.3 FOLDER FLOW: see §22.6/§22.7.

30.4 FILE ACCESS THROUGH THE BRIDGE (file writes VERIFIED; PROMETHEUS.md save and reads UNVERIFIED)
POST /write (§5H). filesystem.js tries bridgeWrite/bridgeRead first when a command path and a token
exist; the folder handle is the fallback. ensureProjectDir returns true when the bridge path is
usable; hasProjectFiles() replaces getProjectDirHandle() in savePrometheusMd/loadPrometheusMd. A
stored AI memory may still contain an old gotcha saying patches fail with "No folder permission";
remove it at the next memory update.

30.5 CAPTURE: repairFences() closes the last open block when its braces balance (used after the text
has been stable 2x SETTLE_MS with nothing generating, and in finish()). The stall watchdog's paste
card is pre-filled with the last streamed text.

30.6 STILL TO VERIFY: PROMETHEUS.md save after a Chrome restart; a reply ending without a closing
fence; project rename keeps its folder. (AI file writes after a restart, cmatrix through the loop,
and a native patch applied [Phase 4 Qwen regression, §31.12] are verified.)

===============================================================================
31. BROWSER CONTROL PLANE AND THE WEB-DEV PLUGIN
===============================================================================
Goal: let the AI open, inspect, test and debug web apps on localhost, and show them live.
Phases 0, 1, 1.5, 2, 2.5, 3, 4, 5 and 6 are built and verified.

31.1 OWNERSHIP RULE (permanent)
Anything outside plugins/web-dev/ must be generic and useful to ANY plugin; core knows no plugin
names. Test: this grep prints nothing:
  grep -rniE "web-dev|web_dev|webdev|fixture" server extension forge scripts agent-page providers --include=*.js --include=*.json --include=*.html --exclude=ai-bundle.js
(Exceptions that are tooling, not core: scripts/present-focus-probe.js is allowed to mention it.)
Deleting plugins/web-dev/ and restarting leaves the app unchanged (passed in phase 0).

31.2 CORE PIECES
- server/plugin-registry.js: registerService/getService. Plugins resolve services at tool-call time.
- server/browser-control.js (service 'browser-control'): checkUrl, listTabs, open, attach, send,
  detach, close, present, subscribe, onSurfaceClosed, listSurfaces, handleExt. Own pending map with
  timeouts (default 10 s, max 30 s): a CDP reply can never become a phantom SEND_RESULT.
- extension/background.js "generic browser control" section: devSurfaces / devOpened sets, batched
  CDP_EVENT (200 ms / 50 events, drop-oldest with a counter), cleanup on tab removal and detach,
  cdpHello() on reconnect (detaches orphaned debugger sessions from an earlier worker life). Dev tabs
  never get AI hardening. CDP_PRESENT opens the tab in a new window with focused:false.

31.3 SAFETY RAILS (enforced in core, both sides)
- Default-deny allowlist: http:// on localhost, 127.0.0.1, [::1] only. The bridge port (4321) is
  refused, so Forge can never be a surface. AI hosts, https, chrome://, file:// refused. listTabs
  hides everything else.
- Navigation guard: Page.frameNavigated to a non-allowed origin detaches the surface.
- CDP method allowlist (server DOMAINS + extension DEV_DENY): no cookie methods, Storage, DOMStorage,
  IndexedDB, CacheStorage, Target, Browser, Fetch, Security, IO, DOM.setFileInputFiles,
  Page.setDownloadBehavior/close/crash. The profile holds AI-site session cookies, so this matters.
- Plugin servers (fixture 4322, web_serve from 4323) run on their OWN ports, never the bridge: a page
  on the bridge origin would share localStorage (the bridge token) with Forge.
- Screenshots live outside the repo (APPDATA or ~/.config, qwen-cockpit/web-dev/shots, newest 30) and
  are never served over GET (any GET with a file extension is public).
- Only tabs opened by Prometheus can be closed (others are only detached).
- Event flooding: extension batching, bounded plugin buffers (console 500, network 300).
- DEV_BRIDGE_PORT is hardcoded to 4321 in the extension; the server gate uses the real PORT.

31.4 WEB-DEV PLUGIN (plugins/web-dev, id web-dev)
Files: server.js (fixture on 4322, env WEBDEV_FIXTURE_PORT; tool web_cdp_probe, a permanent
self-test you can hide via Settings -> AI context -> hiddenTools; init also registers tools, serve and
auto-reload), lib/state.js (buffers, cursors, event decoding, note()), lib/layout.js (in-page outline
and snapshot functions sent as text; buildExpression, buildSnapshotExpression), lib/shots.js,
lib/overlay.js, lib/tools.js, lib/serve.js, lib/auto-reload.js, lib/debug.js (phase 3),
lib/audit.js (phase 5: in-page offender + a11y/performance scanners, sent as text),
lib/project-info.js (phase 6: framework/build detection, registers its own tool),
lib/process.js (phase 7: web_process policy layer over the generic processes service),
lib/mock.js (phase 8: per-tab mock registry + Fetch interception),
fixture.html, fixture.js, test/run.js.
Tools (24): web_cdp_probe, web_tabs, web_open, web_console, web_network, web_layout, web_eval,
web_screenshot, web_present, web_close, web_reload, web_overlay, web_act, web_wait_for,
web_viewport, web_serve (in serve.js), web_debug, web_debug_wait (phase 3, tools.js + debug.js),
web_scenario (phase 4, tools.js), web_responsive + web_audit (phase 5, tools.js + audit.js),
web_project_info (phase 6, project-info.js), web_process (phase 7, process.js),
web_mock (phase 8, mock.js).
- web_open: pass url, OR dir (an absolute folder already served by web_serve), OR tabId. A NEWLY
  opened tab is reloaded once so the network log is complete (tabs attached by tabId are not
  reloaded). Pages opened by url/dir are auto-presented (§31.10). Returns tabId, title, ready,
  `snapshot` (nodes, textChars, media, controls, layout/overflow...), consoleErrors, failedRequests,
  errorLines, consoleNext, and a PAGE LOOKS EMPTY warning when there is no text, media or controls.
- web_act: click/type/press/scroll/hover; the overlay cursor glides to the target first. Waits 450 ms,
  returns `after` (snapshot + NEW console errors/failed requests since the action) and, with `expect`
  (a JS expression, 3 s bound, terminated on hang), `expect.passed`. Descriptions say "for testing,
  not building".
- web_viewport: device metrics override; polls up to 1.2 s until layout width matches; returns the
  snapshot plus a note about a missing viewport meta (mobile falls back to a 980px layout).
- web_wait_for: selector | text | ready, bounded. web_eval: Runtime.evaluate with a timeout (default
5 s), then Runtime.terminateExecution if hung; awaitPromise:true, returnByValue:true. replMode was
REMOVED (2026-11-28): it made Chrome ignore awaitPromise and return the Promise object as {}. Async
work must be wrapped in an async IIFE; a bare top-level await is now an explicit syntax error.
REMOVED (2026-11-28): it made Chrome ignore awaitPromise and return the Promise object as {}. Async
work must be wrapped in an async IIFE; a bare top-level await is now an explicit syntax error.
- web_serve (lib/serve.js): static server per folder on loopback, first free port from 4323
  (WEBDEV_SERVE_PORT), never the bridge or fixture port; refuses dotfiles, '..', symlink escapes,
  listings, a filesystem root, the home folder and the Prometheus config folder; no-store; idempotent
  reuse; stop:true shuts it down. Argument is `dir`.
- web_scenario (phase 4): runs an array of steps (click/type/press/scroll/hover/wait/expect) in ONE
  call. Reuses web_act / web_wait_for / evalExpect. Returns per-step ok/error/duration, passed,
  failedAt, final snapshot, console/network digest, collected debugReports, and a screenshot on
  failure or screenshot:true. Uncaught exceptions fail the scenario. stopOnFailure defaults true.
  Waits for pending auto-reloads via autoReload.settle and reports waitedForAutoReload (§31.12).
- web_responsive (phase 5): sweeps mobile 390x844 / tablet 768x1024 / desktop 1280x800 (or a custom
  viewports list, max 6). Per viewport: layoutWidth, applied, horizontalOverflow, offenders (top 5
  elements past the right edge, widest first), snapshot; optional screenshots. ALWAYS restores the
  real viewport in finally (restored flag). Does NOT settle auto-reloads (§10 P3).
- web_audit (phase 5): one quality gate = responsive sweep + in-page a11y scan + console/network +
  Performance API timings. Severities: HIGH = overflow at any width, control with no accessible name,
  uncaught exception, viewport that could not be tested; MEDIUM = no label, heading skip, target
  <24px, console error, failed request; LOW = img missing alt. passed = zero HIGH. Findings capped
  at 40 (+more), scans bounded (visits + time budget); a failed scan throws, never silently passes.
  Does NOT settle auto-reloads (§10 P3). Details §31.13.
- web_project_info (phase 6, lib/project-info.js): read-only folder awareness. Argument `dir`.
Returns kind (static/node/unknown), framework + frameworkEvidence, packageManager, nodeModules,
typescript, rootIndexHtml, scripts (max 12), buildCommand, build {expected, dir, exists, indexHtml},
serveDir and up to 4 notes. serveDir is the folder web_serve should serve, or null when the source
must be built first. Reuses serve.validateDir (now exported from serve.js). Needs no browser, no
open page and no extension. Details §31.14.
- Tool arguments never use the names path, source or destination (prepareToolArgs rewrites them, and
  its absolute-path check is wrong for Windows drive paths).
- Screenshots are for the user; the AI chat cannot view images.

31.5 PORTABILITY RULES
Pure JS + CDP + WebSocket. No shell, spawn, signals or POSIX paths in new plugin code EXCEPT the
generic process management service (server/processes.js), which explicitly uses spawn/signals and
has platform-specific kill-tree logic (POSIX process groups vs Windows taskkill). path.join
everywhere; data dir APPDATA on win32 else ~/.config. Existing Windows blockers (launcher, bare
npx, retrieval.js absolute-path check) are separate work.

31.6 TEST SUITE (plugins/web-dev/test/run.js, 64 tests, last result 64/64 on 2026-11-28)
probe; open; open snapshot; console; network (404); layout rect; layout overflow; eval click-error;
eval runaway-terminate + survive; present + screenshot; overlay test; act click; act type; act expect
+ digest; press Tab; scroll; wait_for found; wait_for timeout; viewport mobile; viewport snapshot;
overlay off (no residue); close; serve (index, dotfile 403, traversal 403); serve reuse + bridge-port
refusal; serve + open; serve stop; auto-reload (write reloads, batched writes debounce to one reload,
write outside the folder does nothing); auto-present (presented once, no window churn); pause
watchdog (probe pauses its own tab, asserts the 5 s backstop); auto-trap armed on open; click-error
report rides along in web_act (zero debug calls); crime-scene locals + source; crime-scene
block-scoped loop variable (const in for-of); breakpoint arm+hit+clear; web_debug_wait quiet-timeout
+ delayed throw; trap survives reload; flood guard trips + re-arm; scenario passing flow; scenario
stops on first failure; scenario stopOnFailure=false collects failures; scenario crash fails and
rides along; scenario waits for pending auto-reload (patch+scenario batched); responsive sweep
(overflow + offenders at all widths, viewport restored, before/after clientWidth equal); responsive
custom viewports; audit finds planted problems with the right priorities (fixture #audit-zone:
#icon-btn no-name+tiny, #skip-heading h1->h3, #no-alt, #unlabeled); audit clean page passes (no
HIGH, no false positives); project_info static folder; project_info vite detected + unbuilt source
not serveable (serveDir null); project_info build output is the serve folder (+ staleness note);
project_info unsafe/missing folders refused (the REASON text is asserted, see §31.14);
project_info broken package.json fails explicitly; web_process start/stop fixture server;
web_process reuse; web_process list; web_process unknown script refused; web_process dangerous
script body refused; web_process npm install refused; web_process max-3 cap enforced; web_process
output cursor semantics (returns new text once, then empty); web_scenario malformed expect step
explains how to fix it; web_eval awaits an already-resolved promise; web_eval awaits a promise that
settles later; web_eval awaits a real fetch (no mocks); web_act async expect is evaluated, not passed
vacuously; web_mock registry add/list/remove/clear; web_mock fulfill status+body; web_mock JSON body + custom
headers; web_mock fail simulates a network error; web_mock non-matching requests pass through;
web_mock clear restores the real network (mock serves 500 first, then 200 after clear); web_mock
cap of 10 + strict pattern validation (REASON text asserted); web_mock interception survives a page
reload; web_reload reports ready only after the new document is loaded; web_scenario reload:true
resets page state before the flow; web_mock add + web_scenario reload:true batch in ONE call;
allowlist bridge port; allowlist https.
Not covered: web_open `dir`, WEBDEV_AUTORELOAD=0 / AUTOPRESENT=0 / AUTOTRAP=0, audit/responsive
screenshots:true path, patch+audit batching race (§10 P3).
Phase history (all VERIFIED): Phase 0 probe chain + patch regression; Phase 1 observe tools;
Phase 1.5 overlay (cursor glide + ripple, green flash on inserted nodes, no layout shift, survives
reload, off leaves no residue); Phase 2 act tools; Phase 2.5 live loop (§31.10); Phase 3 debugger
 (§31.11); Phase 4 scenario runner (§31.12); Phase 5 quality gate (§31.13); Phase 6 framework
awareness (§31.14).
UNVERIFIED: background-tab screenshots without web_present; Wayland window position.

31.7 PHASE 2 LESSONS
Viewport: setDeviceMetricsOverride applies, but mobile:true without a viewport meta falls back to a
980px layout viewport; innerWidth/visualViewport can differ. fixture.html declares
<meta name=viewport width=device-width,initial-scale=1>. web_layout reports viewport (innerWidth),
layout (clientWidth), visual (visualViewport + scale), dpr, outer; horizontalOverflow uses the layout
width. Core change for act: browser-control DOMAINS allows Input.dispatchMouseEvent/KeyEvent/insertText
on dev surfaces only.

31.8 CAPTURE FIX (Phase B, rev 27/28, VERIFIED)
Problem: when Qwen put a long code block in its viewer it virtualized to ~10 rendered .view-line
elements, so extractCodeBlock captured truncated text; an unclosed fence + unbalanced braces made
isStructurallyComplete false and the capture sat in SETTLING until the 15-minute timeout.
Fix (content-chat.js): hasVirtualizedCode() detects the block; once the text is stable, one guarded
recovery step clicks the block's own Copy button (trusted CDP click, works in a hidden tab;
adapter.selectors.codeCopyButton, default button[aria-label="Copy"]) and reads the clipboard
(navigator.clipboard.readText, falling back to execCommand('paste') in a hidden textarea). A guard
rejects stale/mismatched clipboard content (must contain the longest rendered line and be at least
as long) so a failed copy cannot corrupt the capture. Recovered text is passed to toMarkdown as
codeOverrides keyed by <pre>. If recovery fails, forceComplete lets a stable virtualized capture
finish anyway (§10 P2). Same era: tool rows now appear in chat; parser inferFilename strips
bold/italic/code markers; inside-fence FILE hints are honored and stripped.

31.9 MASTER PLAN
Principles: (1) mechanism in core, policy in plugin; (2) the AI driver is untouched (chrome-driver.js,
plugin-loader.js, manifest.json, agent-page/*, providers/* get zero edits in phases 0-6); (3) every
visual marks a real action; (4) evidence gates: each phase ends with a deterministic test + a Qwen
loop regression; (5) portable by construction.
Core safety rails (not removable): AI-tab firewall, origin allowlist, timeout on every CDP call,
never leave a tab paused (watchdog), runaway eval recovery, event flooding protection, screenshots
outside the repo and POST-only, DevTools collision handling, overlay pointer-events:none.
Phases: 0 prove the chain DONE; 1 observe + watch live DONE; 1.5 overlay DONE; 2 act DONE; 2.5 live
loop DONE (§31.10); 3 debugger DONE (§31.11); 4 scenario runner DONE (§31.12) (`web_scenario`:
declarative test-runner batching act/wait/expect into one call; per-step pass/fail, crash=fail,
auto-reload settle gate); 5 quality gate DONE (§31.13) (`web_audit` + `web_responsive`: overflow,
accessibility, multi-viewport sweep; passed = zero HIGH findings); 6 framework awareness DONE
(§31.14) (`web_project_info`: read-only detection of framework, scripts, build output, serveDir);
7 process management DONE (§31.15) (`web_process`: start/list/output/stop managed dev servers,
URL detection from stdout, max-3 cap, script-body safety screening).
8 network mocking DONE (§31.16) (`web_mock`: CDP Fetch interception, fulfill/fail, per-tab registry,
request watchdog).
9 chore-turn elimination DONE (§31.17) (`web_scenario {reload:true}`: confirms document swap,
eliminates separate web_reload turns).
Future phases: 18 permission system (§31.18) for out-of-project writes/commands.
End-state workflow: the agent opens the app and presents it beside Forge; writes files, the page
reloads, new sections glow; it reads the console, fixes a CSP error, runs a whole user flow in one
call, arms an exception trap, gets a crime-scene report, patches the root cause, re-tests.
Deliberately NOT doing: Puppeteer, a second browser, content scripts on dev tabs, companion
extensions, human-like mouse paths, driving an iframe, 30 fps streaming, in-Forge viewers (the
`web_present` window is the watch surface), per-tool risk-gating redesign, fixing retrieval.js's
Windows bug now, swarm multi-agent surfaces.

31.10 PHASE 2.5 LIVE LOOP — COMPLETE (2026-11-24)
Why: about half the AI turns in a real run were chores (fetching observations, reloading), not
thinking. Three rules and what was built:
1. Push, don't pull. web_open / web_act / web_viewport return snapshots (§31.4); tool descriptions
   tell the AI to batch a whole verification sequence in ONE reply and stop only on surprises.
2. The environment reacts without an AI turn.
   - Auto-reload (lib/auto-reload.js): a Fastify onResponse hook on successful POST /write. If the
     written file lies inside a folder web_serve is serving, every attached surface on that server's
     port is reloaded (ignoreCache), debounced 400 ms per tab; logs are cleared and an
     "auto-reloaded after file write: <path>" console marker is added. Never touches AI tabs or pages
     on other ports. Patches trigger it too (they go through /write). MCP writes do not (§24.6).
     WEBDEV_AUTORELOAD=0 disables. settle(tabId, ms) waits for pending/in-flight reloads so
     web_scenario cannot be interrupted mid-flow (§31.12).
   - Auto-present (tools.js): web_open presents pages opened by url/dir in their own window, once per
     tab (cleared on surface close), BEFORE the snapshot; attach-by-tabId is never presented. Result
     carries presented/windowId (or presentError). WEBDEV_AUTOPRESENT=0 disables. PLATFORM FINDING
     (verified with scripts/present-focus-probe.js): on KDE Wayland a new Chrome window takes keyboard
     focus even with focused:false (Chrome reports focused=false, KWin activates it anyway; both the
     tab-move and the URL variants); focus returns to Forge when the window closes. Cause between
     "Chrome ignores focused:false" and "KWin policy" was never separated. The user accepted this
     ("just have it as it is").
3. Batch deterministic sequences. web_serve replaces the daemon dance the AI used to write to
   escape /run's 120 s kill, and web_open `dir` lets serve + open travel in one reply.
Phase-end Qwen loop regression (scratch project, VERIFIED): web_serve on 4323; web_open auto-presented;
two web_act click-expects passed; a native FIND/REPLACE patch auto-reloaded the page (wait_for + eval
confirmed the new text); a second web_open returned the SAME windowId; web_viewport 390x844 mobile
showed no horizontal overflow; STATUS DONE then the terminal memory compact. About 8 AI replies
(target ~6; the serve->open split has since been removed by web_open `dir`).
Follow-ups found in that run and their status: git-commit rows "exit undefined" and commit-per-write
(§10 P2, user reports fixed; mechanism UNVERIFIED); native-vs-MCP double writes (fixed by guidance,
§24.6); serve/open batching (fixed). Phases 4-7 are complete (§31.12, §31.13, §31.14, §31.15); next: Phase 8.

31.11 PHASE 3 DEBUGGER — COMPLETE (2026-11-24)
Goal: debug a localhost page without spending turns on debugger chores. Phase 2.5's three rules
applied to pauses: push don't pull; the environment reacts without an AI turn; batch sequences.

CORE (extension/background.js generic section only; AI driver, manifest, agent-page, providers untouched)
- Pause watchdog: devPaused Map + DEV_PAUSE_MAX_MS 5000. On Debugger.paused a per-tab timer starts
  (keep the FIRST timer); if nothing resumes within 5 s the extension sends Debugger.resume itself
  and logs it. Cleared on Debugger.resumed and in devClear (every cleanup path). A dev tab is never
  paused > 5 s, even if the plugin or server dies. Server-side watchdog deemed redundant; one layer
  closest to the debugger is enough.
- Debugger.paused flushes to the server immediately (added to the devFlush trigger).
- Debugger.scriptParsed dropped at the extension (flood on enable/load; sources fetched on demand
  via Debugger.getScriptSource) so pause events are not evicted from the 400-slot queue.
- Allowlist already permitted Debugger on dev surfaces (server DOMAINS.Debugger=true; extension
  DEV_DENY does not block it). No allowlist change was needed.

PLUGIN (plugins/web-dev/lib/debug.js, new)
- Auto-trap: state.onAttach arms Debugger.setPauseOnExceptions 'uncaught' on every attached page
  (WEBDEV_AUTOTRAP=0 disables). Trap survives a reload (VERIFIED by test; no re-arm needed).
- Auto-capture + auto-resume: on Debugger.paused grab a bounded crime-scene report, then resume
  within ~1 s. Report: reason, exception text, top 3 frames (fn/url/line + 3 source lines via
  getScriptSource), locals of top 2 frames (Runtime.getProperties ownProperties:true on local/block/
  closure/catch scopes [the WANT map]; skips global/script/module; <=12 vars, 100-char previews),
  post-resume page snapshot, console-error tail,
  failed-request tail. CAPTURE_BUDGET_MS 3500 stays inside the watchdog; always resumes even if
  capture fails.
- Push delivery: debug.digest() rides along in web_open, web_act.after, web_eval, web_reload and
  every web_debug result. It waits for any in-flight capture + a 250 ms grace so the exception's
  console event lands. Cursor d.delivered; <=2 reports per digest + debugMore count.
- Dedupe: same signature within DEDUPE_MS 2000 collapses to count++ (a loop flood stays cheap).
- Flood guard: >=25 pauses in 10 s -> Debugger.setSkipAllPauses true + console marker; re-arm
  (trap/breakpoint) clears it.
- Breakpoints: setBreakpointByUrl (url + 1-based line), several per call; hits are log-and-continue,
  never interactive. clear removes breakpoints and disarms the trap.
- Tools: web_debug (status/trap/breakpoint/clear/resume; every result carries status + new reports)
  and web_debug_wait (returns a buffered report at once, else bounded wait; on timeout returns the
  console tail). web_debug_wait is only for delayed pauses no other result delivered.
- auto-reload sends Debugger.resume before Page.reload (never reload a paused tab).

EFFICIENCY RESULT
Happy path needs ZERO debug calls: the AI clicks a button, the crash report is already in
web_act.after.debugReports, it patches the root cause (native FIND/REPLACE -> auto-reload) and
re-tests. web_debug is only for non-crashing logic bugs (breakpoints) or re-arming the flood guard.

DEBUGGING LESSON (rule 2F)
Locals first came back empty. The diagnostic printed the raw CDP error:
  {"code":-32601,"message":"'Debugger.getProperties' wasn't found"}
There is NO Debugger.getProperties in the protocol; reading properties is Runtime.getProperties.
Fixed to Runtime.getProperties {objectId, ownProperties:true}. Verified: a named local scope returns
its vars; an anonymous handler with no locals correctly returns []. Do not re-propose Debugger.getProperties.

TESTS
At phase end: node plugins/web-dev/test/run.js — 41/41 (2026-11-24); current suite 50/50 (§31.6).
Fixture gained fixture.js (external script: exact line numbers) with #calc (computeTotal locals),
#loop (30 setTimeout throws) and a BREAKPOINT-TARGET marker. New tests listed in §31.6.

QWEN LOOP REGRESSION (phase-end gate, VERIFIED 2026-11-24)
Scratch cart app (index.html + app.js) with a deliberate item.price-vs-.cost bug. The AI served +
opened it, clicked #checkout, read the crash report from web_act.after.debugReports, patched
.price -> .cost with a native FIND/REPLACE (auto-reload) and re-tested. Final SUMMARY: 3 assistant
replies; web_debug / web_debug_wait called: NO; exception "TypeError: Cannot read properties of
undefined (reading 'toFixed')"; locals cart="Array(2)", total="0"; web_act expect passed, value
"3.75". Zero debug calls on the happy path confirms the push/auto-capture design on a real model.

UNVERIFIED / FOLLOW-UPS
- WEBDEV_AUTOTRAP=0 path not covered by a test.
- Locals read local/block/closure/catch scopes (the WANT map); global/script/module skipped (by
  design, bounded). Block-scope capture (const in for-of) is proven by a dedicated test.
- Inline-script source offsets are document-relative; getScriptSource context is exact for external
  scripts (fixture.js) but may be off for inline <script> (not relied on by tests).

===============================================================================
31.12 PHASE 4 SCENARIO RUNNER — COMPLETE (2026-11-27)
===============================================================================
Goal: let the AI test a whole user flow in ONE tool call instead of stitching many web_act calls.
Phase 2.5/3 rules applied to flows: push evidence, batch deterministic sequences, stop only on
surprises. Plugin-only: no core, AI-driver, manifest, agent-page or provider edits.

TOOL: web_scenario (plugins/web-dev/lib/tools.js)
- Args: tabId optional, name optional, stopOnFailure default true, screenshot optional, steps[].
- Step actions: click / type / press / scroll / hover / wait / expect.
- Reuses the proven web_act, web_wait_for and evalExpect paths.
- Returns: passed, failedAt, durationMs, steps[{index, action, ok, durationMs, error, detail}],
  final snapshot, console/network digest, collected debugReports, screenshot on failure or when
  screenshot:true, and waitedForAutoReload when it waited for a pending reload.
- Failure behavior: a failed action or failed expect fails the step. An uncaught exception report
  during a step fails the step. A late exception report fails the scenario. stopOnFailure:false
  continues and collects all failures. Crash reports are collected from each web_act.after and from
  the final debug.digest.

AUTO-RELOAD RACE FOUND BY THE QWEN GATE
A native patch and web_scenario batched in ONE reply is the desired workflow, but /write schedules
auto-reload 400 ms later. In the first Qwen run that reload landed mid-scenario and reset the cart
between clicks, causing false cart-count failures. Fix: lib/auto-reload.js tracks in-flight reloads
and exports settle(tabId, ms), a bounded wait for debounce timers + in-flight reloads. web_scenario
calls settle(8000), then waitReady, before starting the flow. The result carries waitedForAutoReload.
Deterministic test: write a served file, immediately run a click/click/expect scenario; it waits and
passes. Suite: 46/46 (2026-11-27).

QWEN LOOP REGRESSION (VERIFIED; pre-settle-fix run)
The loaded Forge project was prometheus-r4-test. The prompt named a scratch dir that did not exist;
bridge writes went to the loaded project root, web_serve refused the nonexistent dir clearly, and the
AI recovered by using the loaded root. This was explicit-failure behavior working, not a driver bug.
The AI wrote index.html + app.js with a deliberate it.price-vs-it.cost bug, served/opened the folder,
ran web_scenario, and got the expected failure at step index 4. It patched price -> cost with native
FIND/REPLACE. The mid-flow auto-reload race then caused transient failures; the AI diagnosed with
web_eval/web_console, hard-reloaded, and the final web_scenario returned passed:true.
Final counts: 4 web_scenario calls, 0 web_act calls, 0 web_debug/web_debug_wait calls. Terminal memory
compact completed. The race fix is test-covered; a post-fix Qwen re-run was not performed (optional,
UNVERIFIED).

OBSERVED LOOP BEHAVIOR
In one reply containing both read_files and tool_calls, the file reads executed first and the tool
calls waited for the next report. The AI adapted. Mechanism in loop.js UNVERIFIED (not read this
session); recorded in §10 P3. Do not change loop behavior without source evidence.

FOLLOW-UPS
- web_scenario has no explicit step-count/total-runtime cap yet (§10 P3). Add a small bounded cap
  before heavy use.
- web_act may have the same theoretical patch+act race, but it was not observed. Do not change it
  without evidence (§2F).
- Post-fix Qwen scenario re-run is optional; deterministic race test already covers the mechanism.

===============================================================================
31.13 PHASE 5 QUALITY GATE — COMPLETE (2026-11-27)
===============================================================================
Goal: one call answers "is this page actually usable?" — overflow at every width, accessibility,
console/network health, load timings — instead of many small observation calls. Plugin-only:
new lib/audit.js + tools.js; fixture gained #audit-zone targets. The only core edit was the generic
write-path guidance in sections.js (§24.6 rev 32) — it names no plugin, so §31.1 still holds.

TOOLS
- web_responsive: viewport sweep (default mobile 390x844 / tablet 768x1024 / desktop 1280x800,
  custom list max 6). Per viewport: setDeviceMetricsOverride, poll <=1.2 s until layout width
  matches (applied flag + note when it does not — the §31.7 viewport-meta lesson), snapshot,
  offenders from audit.pageOffenders (elements past the right edge, widest first, top 5, bounded
  4000 visits / 250 ms). ALWAYS clears the override in finally; restored flag; optional screenshots
  per viewport (failures recorded, never fatal).
- web_audit: sweep + audit.pageAudit at the restored viewport (bounded 5000 visits / 300 ms):
  no-name controls (HIGH), unlabeled fields (MEDIUM, placeholder does NOT count), heading skips
  (MEDIUM), targets <24px (MEDIUM), img missing alt (LOW); Performance API navigation timings.
  Plus console/network from the state buffers: uncaught exceptions HIGH, console errors MEDIUM,
  failed requests MEDIUM (a favicon 404 must not fail a clean page). passed = zero HIGH findings.
  Findings sorted HIGH->MEDIUM->LOW, capped 40 + more. A failed scan throws (explicit failure, §2D).

TESTS: 50/50 (2026-11-27). Test-first: the 4 new tests were added before the tools and failed with
"Tool not found" (46 passed, 4 failed), then the implementation turned them green. Fixture targets:
#icon-btn (empty 14px button: no-name HIGH + tiny MEDIUM), #skip-heading (h1->h3), #no-alt (data-URI
img, no network noise), #unlabeled input. Clean-page test serves a labeled, fluid page and asserts
passed:true with no false positives.

QWEN LOOP REGRESSION (VERIFIED 2026-11-27, scratch project prometheus-audit-test)
Prompt kept patches and verification in SEPARATE replies (audit/responsive have no settle gate yet,
§10 P3). The AI wrote a page with 5 planted problems, served+opened (batched), ran web_responsive +
web_audit (batched), fixed everything with native blocks, then re-ran both. Final: web_audit
passed:true counts {high:0, medium:0, low:0}, web_responsive overflowAt:[] all applied:true
restored:true. Counts: 2 audit, 2 responsive, 0 web_act, 0 web_debug. The model also fixed the
MEDIUM favicon 404 on its own (<link rel="icon" href="data:,">) — severity design works: noise does
not fail the gate but stays actionable. Terminal memory compact completed.

OBSERVATIONS RECORDED
1. FILES+patch double-write: the 6 fixes were emitted as 6 FILES blocks AND 6 patches (12 writes).
   Root cause: RULES says "prefer complete files under ~200 lines" while the task said FIND/REPLACE;
   the model did both. Fixed by guidance in sections.js OUTPUT item 5 + the every-turn reminder
   (§24.6 rev 32); verified via /preview. The auto-reload debounce coalesced the writes, so no race
   occurred — but a patch can fail when its FIND text was already replaced by the FILES write.
2. Redundant hard reload: the AI ran web_reload hard:true after patching although auto-reload had
   already reloaded. One wasted call; the model then encoded "always hard reload after patching"
   into project memory (wrong gotcha, see 3).
3. Memory quality evidence (K12, §10 P3): the scratch PROMETHEUS.md learned "web_audit fails if
   there are console errors" (FALSE — console errors are MEDIUM; only HIGH fails) and the redundant
   hard-reload rule. Scratch project only; left as-is. First concrete proof that checkpoints can
   make memory WORSE; watch real projects.

FOLLOW-UPS
- audit/responsive lack the settle gate (§10 P3); add it only if the race is observed (§2F).
- screenshots:true path of web_responsive not test-covered.
- Tiny-target threshold is 24px (WCAG 2.2 minimum); default-sized controls can sit near it. If real
  pages produce noisy MEDIUM tiny-target findings, revisit the threshold with evidence.

===============================================================================
31.14 PHASE 6 FRAMEWORK AWARENESS — COMPLETE (2026-11-28)
===============================================================================
Goal: before serving or testing an unfamiliar folder, the AI should KNOW what kind of project it
is instead of guessing. Plugin-only: new lib/project-info.js, one wiring line in server.js, one
export added to lib/serve.js, five new tests. No core, AI-driver, manifest, agent-page or provider
edits (§31.1 grep still clean).

WHY IT IS NOT REDUNDANT (design question the user raised before any code was written)
- PROMETHEUS.md memory can already say "this is a Vite app, run npm run dev" (templates.js compact
field rule 2: "Include exact run/build/test commands if known"), but that is AI-WRITTEN PROSE:
nothing validates it, it is empty on a fresh project, and it can be WRONG (proven in §31.13
observation 3). web_project_info is a MEASUREMENT of the disk, fresh on every call. Same distinction
as "the AI says the button works" versus web_audit clicking it.
- Verified against source: plugins/code-intel/lib/project.js only walks code files and extracts
symbols/imports; it never reads package.json and has no framework detection. No duplication (§2C).
- The unique value is the link between source, build output and what web_serve can actually serve.
Memory cannot know that; it is runtime state.

TOOL: web_project_info (plugins/web-dev/lib/project-info.js)
- Argument: dir (absolute folder). Never `path` (§31.4).
- Returns: dir, kind (static | node | unknown), framework, frameworkEvidence[], packageManager,
nodeModules, typescript, rootIndexHtml, scripts (max 12, values cut to 120 chars), buildCommand,
build {expected, dir, exists, indexHtml}, serveDir, notes (max 4). Nulls are EXPLICIT: JSON drops
undefined, and the tests assert === null.
- Detection is a DATA TABLE (FRAMEWORKS, the only place to add one). First match wins, so
meta-frameworks precede the bundlers/libraries they use: next, nuxt, astro, sveltekit, gatsby,
angular, create-react-app, vite, svelte, vue, react, parcel, webpack, express, fastify. A match is
a dependency OR a config filename, and the evidence string says which ("dependency: vite",
"config: vite.config.js"). sveltekit matches on @sveltejs/kit only, because a plain Svelte+Vite
project also has svelte.config.js.
- serveDir policy: the build folder when it exists AND contains index.html; else the project root
only when there is NO framework; else null. .next/.output exist after a build but are not static
sites, so they are never offered. For unbuilt Vite/React source the note says web_serve serves raw
files and does not compile TS/JSX or resolve bare npm imports, and names the build command.
- packageManager: the package.json packageManager field, else pnpm-lock.yaml / yarn.lock /
bun.lockb / package-lock.json, else npm.

SAFETY AND FAILURE BEHAVIOR
- Folder rails are REUSED, not copied: serve.js now exports validateDir (absolute, realpath, must
be a directory, refuses a filesystem root, the home folder and the Prometheus config folder). That
export is the only change to serve.js; web_serve behavior is unchanged.
- Reads ONE file (package.json, refused over 512 KB) and stats a fixed list of names. No tree walk,
no dotfiles, no secrets, no node_modules contents.
- Pure fs + path: no shell, no spawn, no npm, no build, nothing executed (§31.5).
- Missing package.json is a normal answer (static folder). Unreadable, oversized, non-object or
invalid-JSON package.json THROWS with a message naming package.json (§2D).

TESTS: 55/55 (2026-11-28). Test-first again, with a LESSON:
The five tests were added before the tool existed. Four failed with "Tool not found", but the
refusal test PASSED VACUOUSLY: it only asserted success === false, and a missing tool also returns
success:false (51 passed / 4 failed instead of the expected 50/5). Fixed by asserting the REASON
text (/home folder/, /config folder/, /absolute/, /does not exist/, /pass dir/). RULE: a negative
test must assert WHY it failed, or it can go green against a tool that does not exist (§2D).

QWEN LOOP REGRESSION (VERIFIED 2026-11-28, scratch project prometheus-info-test)
Part 1: index.html + app.js counter at the root -> web_project_info (kind static, framework null,
serveDir = root) -> web_serve + web_open batched -> web_scenario.
Part 2: a needs-build/ folder with package.json (vite + react), vite.config.js, index.html loading
/src/main.jsx and src/main.jsx, no node_modules and no dist -> web_project_info returned framework
vite, build {expected:dist, dir:null, exists:false, indexHtml:false}, buildCommand "npm run build",
serveDir null. The model did NOT serve that folder and told the user to run npm install, then
npm run build, then serve dist/ — exactly the behavior this phase was built to produce.
Counts: 2 web_project_info, 2 web_serve (the loop was stopped and restarted mid-run), 4
web_scenario, 0 shell commands. Tools & plugins shows 22 tools (user-verified). Terminal memory
compact completed.

OBSERVATIONS RECORDED
1. LOST CLICK / EXPLICIT-RELOAD RACE — OBSERVED ONCE, NOT REPRODUCED, NO CODE CHANGED (§10 P3):
web_reload {hard:true} + web_scenario batched in ONE reply registered only 1 of 2 clicks (count
"1"); the same shape passed on the next attempt. A dedicated probe (test/reload-race-probe.js) ran
the exact failing shape 20 times against the real scratch app (external app.js + DOMContentLoaded):
20/20 passed, 0 lost clicks, document swapped every run (flat ~2.56 s age; a surviving old document
would make that number climb). NOT REPRODUCED.
Hypotheses closed:
  (b) Concurrent dispatch of the two tool calls — RULED OUT by source (main.js verified 2026-11-28):
      loop.js loopExecuteTools runs tool calls in a strict for-of with await executeTool +
      sleep(200). Tool calls cannot overlap.
  (c) The probe measured AFTER the scenario, not at the instant web_reload returned, so it does not
      directly test hypothesis (a) ("old document still loaded when web_reload says ready"). But 0/20
      failures on the real app is strong negative evidence either way.
Hypothesis (a) remains UNVERIFIED. Per §2F: no fix applied; re-open only with new evidence.
2. A BARE wait STEP IS NOT A SLEEP (§10 P3, VERIFIED from tools.js): webWaitFor picks mode
selector -> text -> otherwise 'ready', so {action:'wait', timeoutMs:500} only checks readyState and
returns immediately. The model used it twice believing it added a delay, which also made its
"fix" look effective when the race is simply flaky.
3. Model slips, not tool bugs: one scenario used {action:'expect', selector, text} (expect needs
expression), and one asserted an absolute count while the page already carried state from the
previous scenario. Candidate guidance (NOT applied): state in the description that expect requires
expression and that scenarios continue from the CURRENT page state.
4. Stop + "continue" mid-run repeated web_project_info -> web_serve -> web_open. Harmless by design:
web_serve reuses the server (reused:true) and web_open reuses the tab/window for the same URL.
5. A duplicated first reply in the transcript was a PROVIDER hiccup (user confirmed); no Forge
duplicate-row bug. Not pursued.

FOLLOW-UPS
- Diagnose observation 1 before Phase 7: process management must not sit on an unexplained race.
- Decide observation 2: clarify the description, or make a selector-less/text-less wait sleep.
- web_scenario still has no step-count/total-runtime cap (§10 P3).
- The framework table is deliberately small; extend it with evidence from real projects, not guesses.
===============================================================================
31.15 PHASE 7 PROCESS MANAGEMENT — COMPLETE (2026-11-28)
===============================================================================
Goal: let the AI start, monitor and stop long-running dev servers and backend processes without
using the 120-second /run command. Mechanism in core (server/processes.js), policy in the plugin
(plugins/web-dev/lib/process.js).

DECISIONS (approved before code)
- Generic managed process service in core, registered as 'processes'. Knows no plugin.
- Tool surface: ONE tool, `web_process`, with actions start/list/output/stop.
- Start policy: ONLY a script name that already exists in package.json. The tool builds the
  command (`npm run <script>` or `pnpm run <script>` etc). The AI never passes a command line.
- Safety screening: the script body is checked against the dangerous-pattern blocklist (no rm -rf,
  sudo, mkfs, etc). Install verbs (npm install, npm i, yarn add, npx -y) are refused.
- Folder rails: reuses serve.validateDir (absolute, real, not root/home/config).
- Cap: max 3 managed processes; 1 per (folder, script) — starting again reuses the running one.
- Readiness: watches stdout for the first `http://127.0.0.1:PORT` line (Vite/Next/CRA print one),
  polls until it answers, budget 30 s. Bridge port 4321 and fixture 4322 refused.
- No URL found: reports `started, no URL detected` with the output tail. Never a silent success.
- Output: head (4 KB) + tail (60 KB) per process. The `output` action returns only NEW unread text
  based on a cursor (total bytes seen so far), and a `dropped` count if the unread gap exceeded
  the read limit.
- Stop: SIGINT to the group, then SIGKILL after 2 s. Windows: `taskkill /pid N /T /F`.
- Launcher exit: `process.on('exit'/'SIGINT'/'SIGTERM')` kills all managed trees. Orphan reap
  via pidfile (`~/.config/qwen-cockpit/managed-processes.json`) runs on startup; Linux verifies
  PID start time via `/proc` to avoid killing recycled PIDs; Windows uses best-effort `taskkill`.
- Approval gate: reuses the existing `requireApproval` toggle in loop.js. The gate shows tool
  args (truncated JSON) so the user approves seeing `web_process {"dir":"...","script":"dev"}`.
- §31.5 portability rule amended: the core processes service is the explicit exception that uses
  spawn/signals and platform-specific kill logic.

TOOLS
- web_process (plugins/web-dev/lib/process.js): action start (dir + script), list, output (pid +
  cursor), stop (pid). Returns pid, url (if detected), port, reused flag, script name.

TESTS: 64/64 (2026-11-28). Test-first: 7 new tests added before the tool, failed "Tool not found",
then implementation turned them green. Fixture tests spin up real Node HTTP servers on ephemeral
ports, verify web_process detects the URL, fetch it, and verify the port is freed after stop.
Refusal tests cover unknown scripts, dangerous bodies, install attempts, and the max-3 cap.
Output-cursor test proves the semantics (returns new text once, then empty until more arrives).
Scenario test proves the improved `expect` error message guides the model.

QWEN LOOP REGRESSION (VERIFIED 2026-11-28, scratch project prometheus-process-test)
The AI wrote package.json + server.js (using built-in http, printing the URL) + index.html (counter).
It called web_project_info, then web_process start. web_process detected `http://127.0.0.1:46091/`
from stdout. The AI opened that exact URL, ran web_scenario (clicked #add twice, expected count 2),
then web_process stop.
Counts: 2 web_process calls (start, stop), 1 web_project_info, 1 web_open, 1 web_scenario,
0 shell commands. Final: `{"stopped":true,"pid":74895}`. Scenario passed.
The approval gate showed the tool args, so the user approved seeing the exact script and folder.
One observation: the model initially tried to write a file named `path.join(__dirname, 'server.js')`
which the parser cut to `path.join`. It self-corrected in the next turn, but the parser should
refuse such names (§10 P3).

FOLLOW-UPS (all closed in rev 35/36)
- Pidfile + startup reap: DONE (rev 35).
- Parser FILE-hint guard: DONE (rev 35).
- Output cursor fix: DONE (rev 35).

===============================================================================
31.16 PHASE 8 NETWORK MOCKING — COMPLETE (2026-11-28)
===============================================================================
Goal: let the AI test loading, error and empty states of a page whose backend does not exist yet,
without writing a fake server. Mechanism in core (Fetch allowlist + immediate event flush +
request watchdog), policy in the plugin (lib/mock.js).

PRE-EXISTING BUG FOUND BY TEST-FIRST (fixed first, as its own change)
The first Phase 8 attempt failed with web_eval returning {"type":"object","value":"{}"} for every
async expression. The mock hits counters had incremented, so interception worked; the eval did not.
None of the 64 existing tests gave web_eval a Promise, so that path had never been exercised.
A 2x2 diagnostic in the service worker console (replMode x timeout) isolated it:
  replMode:true  + timeout -> {}          replMode:false + timeout -> "resolved-ok"
  replMode:true  no timeout -> {}         replMode:false no timeout -> "resolved-ok"
=> replMode alone made Chrome ignore awaitPromise; timeout was irrelevant. §31.4's old claim that
replMode gave "top-level await" was WRONG and is corrected.
evalExpect had the same flag and was WORSE: passed = !!v, and {} is truthy, so an async expect
reported passed:true VACUOUSLY. Fixed by removing replMode from webEval and evalExpect; the
web_eval description now tells the model to wrap async work in an async IIFE (a bare top-level
await is now an explicit syntax error instead of a silent {}). Trade-off: let/const REDECLARATION
across calls no longer works (var / globalThis.x still do); no call site or test relied on it —
evalValue, overlay, debug, audit/layout and the probe never used replMode. 4 tests added
(3 async eval + 1 async-expect-not-vacuous). Suite went 64/64 -> 68/68 before Phase 8 resumed.

CORE (extension/background.js generic section + server/browser-control.js)
- server DOMAINS gains Fetch: ['enable','disable','continueRequest','fulfillRequest','failRequest'].
  No auth methods, no body-read methods; handleAuthRequests is always false.
- extension DEV_DENY: the blanket Fetch domain ban is REMOVED; the server array is the method gate.
- Fetch.requestPaused added to the immediate devFlush trigger (a delayed pause hangs the request).
- FETCH REQUEST WATCHDOG: devFetchPaused Map(tabId -> Map(requestId -> timer)), DEV_FETCH_MAX_MS
  5000. Arms on Fetch.requestPaused; if the plugin has not ended the pause within 5 s the extension
  sends Fetch.continueRequest itself and logs it. Disarmed in CDP_SEND only when Fetch.disable /
  continueRequest / fulfillRequest / failRequest SUCCEEDS, and in devClear (every cleanup path).
  Same principle as the Phase 3 pause watchdog: a request is never left hanging.

PLUGIN (plugins/web-dev/lib/mock.js, new)
- Per-tab registry Map(tabId -> {mocks Map(id->mock), seq, off, fetching}); one svc.subscribe per
  tab, added alongside state.js's decoder (browser-control keeps a Set of callbacks).
- add validates, stores, then re-issues Fetch.enable with ALL current patterns (requestStage
  'Request'). remove re-issues; clear empties the registry and sends Fetch.disable.
- Validation: urlPattern non-empty string <= 500 chars; regex metacharacters ( ) [ ] { } \ ^ $ | +
  and whitespace REFUSED (it is a URL glob, not a regex). status integer 100..599. body <= 100 KB.
  <= 20 headers, RFC token names, no CR/LF in values. errorReason must be in Network.ErrorReason.
  Max 10 mocks per tab.
- Matching mirrors CDP glob semantics (* -> .*, ? -> .) so the plugin picks the same mock CDP
  paused for. A paused request matching nothing is CONTINUED (pass-through).
- fulfill: responseCode + responseHeaders [{name,value}] + base64 body. A default
  content-type: text/plain; charset=utf-8 is added ONLY when a body exists and none was given.
  fail: Fetch.failRequest with the errorReason.
- Explicit degradation: if applying a mock throws, a console marker names the mock and the error
  and the request is CONTINUED — never a silent hang, never a silent success (§2D).
- hits counter per mock, exposed by list. drop(tabId) unsubscribes on surface close.

TESTS: 79/79 (2026-11-28). Test-first: the 7 web_mock tests were added before the tool and failed
"Tool not found". Every test cleans up in finally (using call, not ok, so cleanup cannot mask the
real assertion) because web_open REUSES the tab for the same URL and mocks are keyed by tabId — in
the first attempt a failed assert skipped clear/close and mocks accumulated into the next test
(count 6, then a false cap failure). Refusal tests assert the REASON text (§31.14 lesson).

QWEN LOOP REGRESSION (VERIFIED 2026-11-28, scratch project prometheus-mock-test)
An "items" app with NO backend and a deliberate it.name-vs-it.title bug. The AI: web_project_info ->
wrote index.html + app.js -> web_serve + web_open batched -> web_mock fulfill */api/items with JSON ->
web_reload -> web_scenario (wait PASSED, count===2 PASSED, text==='Alpha' FAILED for the right
reason) -> native patch name->title + web_mock list -> web_reload -> web_scenario PASSED ->
web_mock clear -> web_reload -> web_scenario error-state PASSED (real 404) -> web_mock fail
ConnectionRefused -> web_reload -> web_scenario error-state PASSED -> web_mock clear {"cleared":1}.
Counts (independently recounted from the transcript): 16 tool calls — 1 web_project_info, 1 web_serve,
1 web_open, 5 web_mock, 4 web_reload, 4 web_scenario. ZERO shell commands, ZERO web_debug /
web_debug_wait. Every reload and scenario stayed in SEPARATE replies as instructed, so the §10 P3
race shape was avoided by design. Terminal memory compact completed.
MEMORY QUALITY (K12): the checkpoint learned a CORRECT gotcha this time ("auto-reload did not clear
the web_mock registry, which is helpful for persistent testing") — unlike Phase 5's wrong ones.
OBSERVATION — FILES+patch DOUBLE-WRITE RECURRED (2nd occurrence, no code change): the fix reply
emitted BOTH a FILES block (wrote app.js) AND a FIND/REPLACE patch (patched app.js) for the same
change, despite the rev 32 guidance (§24.6, §31.13 obs 1). No harm here (the patch applied and the
scenario passed), but it is fragile: a patch can fail when its FIND text was already replaced by the
FILES write. Guidance already exists and the mechanism worked, so per §2F nothing was changed;
recorded so the pattern stays visible. If it recurs a third time, consider a mechanism-level guard
(e.g. reject a patch whose target file was written in the same reply) rather than more prompt text.
PHASE 8 IS COMPLETE: deterministic suite 79/79 + Qwen gate passed + §31.1 ownership grep clean.

===============================================================================
31.17 PHASE 9 CHORE-TURN ELIMINATION — COMPLETE (2026-11-28)
===============================================================================
Goal: eliminate chore turns (separate web_reload calls) when the AI needs to reset page state
before a scenario. Mechanism: web_scenario {reload:true} confirms the document actually swapped
(not just readyState === 'complete' on the old document), then runs the flow.

IMPLEMENTATION
web_scenario gained a `reload: true` parameter. When set:
1. state.clear(st) wipes console/network buffers
2. svc.send(tabId, 'Page.reload', {ignoreCache: false}, 10000)
3. sleep(300) for navigation to start
4. waitReady(svc, tabId, 8000) polls until the NEW document says complete
5. reloaded = true flag in the result

The waitReady logic stamps the old document with a unique __reloadStamp, then polls until the stamp
is gone AND readyState === 'complete'. This confirms the document actually swapped, not just that
some document says complete. If it can't confirm within 8 s, it reports ready:false (explicit
failure, §2D).

TESTS: 79/79 (2026-11-28). Three new tests:
1. web_reload reports ready only after the new document is loaded (slow document with 700 ms
   script execution; ready:true but __slowDocReady must be true)
2. web_scenario reload:true resets page state before the flow (click adds 1, reload resets to 0,
   scenario expects 0 then adds 1 again; passes only if reload actually reset)
3. web_mock add + web_scenario reload:true batch in ONE call (mock active, reload, scenario
   fetches the mocked endpoint; proves the mock survives the reload)

EFFICIENCY RESULT
The original Qwen gate (prometheus-mock-test, 8-step mock workflow) used 16 tool calls across
~13 replies, with 4 pure web_reload chore turns. With reload:true, the same workflow uses ~12
calls and ~8 replies. The AI can batch mock setup + scenario in one reply without worrying about
stale state.

QWEN LOOP REGRESSION (VERIFIED 2026-11-28, scratch project prometheus-chore-test)
Same prompt as Phase 8 but with reload:true in every scenario. The AI: web_project_info ->
wrote index.html + app.js -> web_serve + web_open batched -> web_mock add + web_scenario
{reload:true} batched -> native patch + web_mock list + web_scenario {reload:true} batched ->
web_mock clear + web_scenario {reload:true} batched -> web_mock add fail + web_scenario
{reload:true} batched -> web_mock clear.
Counts: 14 tool calls — 1 web_project_info, 1 web_serve, 1 web_open, 5 web_mock, 0 web_reload,
4 web_scenario. ZERO pure web_reload chore turns. The mock + scenario batching worked exactly as
designed.
OBSERVATION: The AI initially tried to write to /home/David/prometheus-chore-test but the loaded
Forge project was /home/David/prometheus-mock-test, so the FILES block wrote to
/home/David/prometheus-mock-test/home/David/prometheus-chore-test/ (nested). The AI recovered by
moving the files with shell commands. This exposed a real design gap: the AI cannot write outside
the loaded project root without shell commands. The permission system (§31.18) addresses this.

PHASE 9 IS COMPLETE: deterministic suite 79/79 + Qwen gate passed + chore turns eliminated.

===============================================================================
31.18 PERMISSION SYSTEM DESIGN — APPROVED (2026-11-28)
===============================================================================
Goal: let the AI write, read and run commands in directories OUTSIDE the loaded project root
without resorting to shell commands. Model: Claude Code's permission system with a deterministic
rule-based classifier instead of an LLM.

DECISIONS (approved 2026-11-28)
1. Global `additionalDirectories` array in settings (not per-workspace). Persisted in localStorage.
IMPLEMENTATION NOTE (2026-11-29): stored under its own key 'prometheus-permissions', NOT
qwen-cockpit-settings — deliberate deviation: the bridge key is load-bearing; tests assert the
permission code never touches it.
2. Two modes: manual (default, prompt for out-of-project operations) and auto (classifier decides).
3. In auto mode, a deterministic rule-based classifier evaluates each operation:
   - Path inside project root OR additionalDirectories -> allow
   - Dangerous command (rm -rf, sudo, mkfs, dd, chmod on root/home, etc.) -> ALWAYS prompt, even
     in auto mode (the blocklist is the policy, not the classifier)
   - Read-only tool (repo_map, search_code, read_code, check_syntax, web_project_info) -> allow
   - Otherwise -> allow (the default is permissive, the blocklist is restrictive)
4. In manual mode, every out-of-project write/patch/command prompts.
5. The approval gate shows the FULL PATH (not just the directory name) so the user sees exactly
   what will be touched.
6. Slash command `/add-dir <path>` adds a directory to additionalDirectories.
7. Server-side enforcement: the client sends additionalDirectories with each /write and /run
   request; the server validates the target path against the list. Defense in depth.

IMPLEMENTATION PLAN (next phase)
1. forge/js/core/permissions.js: getAdditionalDirs(), isPathAllowed(path), requestPermission()
2. forge/js/core/safety.js: classifyAction(action) -> {allowed, reason, danger}
3. Integrate into loop.js: before executing files/patches/commands/tools, check permissions
4. UI: permission modal (blocking dialog), settings panel for allowed directories and mode
5. Server: server.js /write and /run validate against client-provided additionalDirectories
6. Slash command /add-dir in forge/js/ui/palette.js
7. Tests: permission classification, server-side validation, UI modal

TESTS TO WRITE FIRST
- permissions.js: isPathAllowed returns true for paths inside project root, inside additional
  directories, false for paths outside both
- safety.js: classifyAction returns {allowed:false} for rm -rf, sudo, mkfs, dd; {allowed:true}
  for read-only tools, writes inside allowed directories
- server.js: /write refuses paths outside the union of cwd and additionalDirectories
- UI: permission modal appears for out-of-project writes in manual mode, does not appear in auto
  mode for allowed paths

WHAT WE ARE NOT DOING
- LLM-based classifier (too expensive, 15-28% token overhead per Claude Code docs)
- "Accept edits" mode (our manual/auto binary is sufficient)
- "Dangerously skip" mode (deny rules always enforced)
- Git remote trust (we are not git-centric)

PHASE 18 STATUS: COMPLETE (2026-11-29). Native out-of-project WRITES, READS and PATCHES work
end-to-end; manual-mode prompt fires; mode switch live; Qwen gates passed (write gate: FILES block
with absolute outside path + cat verify; read/patch gate: outside patch lands, cat confirms new
content).
- Client checks: safety.js classifyAction + permissions.js isPathAllowed treat project-relative
paths as inside-project (fixed the bug that refused every normal write like 'app.js'); absolute
paths checked against project root + additionalDirectories. addDirectory validates (absolute,
refuses '/' and '..', strips trailing slash). Frontend tests 41/41.
- UI: Settings -> Permissions (Manual/Auto switch via segRow, list/add/remove extra folders with
validation and clear reasons); /add-dir slash command in main.js slashCommands (NOT palette.js as
the plan said); approval gate shows FULL paths; loop.js askOutsidePermission shows "Allow & remember
folder / Refuse" for manual-mode outside writes/patches (Allow adds the parent folder so the server
accepts it; allow-once is impossible without weakening the server, deliberate deviation from decision 4).
- Server: validateAdditionalDirs re-validates the client list; safeWrite AND safeRead union project
root + allowed dirs and keep all rails ('..', '.git', symlink probe + symlink-target refusal,
800 KB write / 500 KB read, dotfiles). Bridge tests 33/33 (6 write + 5 read tests incl. regressions,
refusal reason assertions).
- Client: filesystem.js bridgeWrite AND bridgeRead send absolute outside paths as-is +
additionalDirectories; relative and absolute-under-project paths unchanged. bridge.js fetchFileContent
(read_files) also carries the list for absolute outside paths. Outside patches work end-to-end via
applyPatch. VERIFIED in the running app: outside write + read + patch all land at the true path
(cat confirmed), unlisted outside paths refused 403 with reason, regressions intact, NO nested
folder created.
- Guidance: sections.js OUTPUT item 5 + the tools section text tell the AI to use native blocks for
allowed outside folders; filesystem tools are a fallback; a refused outside write points to /add-dir.
Storage: separate localStorage key 'prometheus-permissions' (deliberate deviation from decision 1;
the bridge key qwen-cockpit-settings is never touched — tests assert it).
DELIBERATE DEVIATIONS from the approved design:
(1) Storage key 'prometheus-permissions' instead of 'qwen-cockpit-settings' (decision 1).
(2) Dangerous commands are REFUSED, not prompted, in both modes: the server /run blocklist refuses
them unconditionally, so a prompt would offer an approval the server then rejects.
(3) /run unchanged: commands already reach outside paths via absolute arguments (the write gate's
cat command proved it); there is no per-command cwd to gate.
(4) Manual "Allow" REMEMBERS the folder (allow-once would be refused by the server union).
UNVERIFIED: read_files for outside folders through the smart reader (retrieval.js not read this
session; the fetchFileContent fallback is wired and tested).
===============================================================================
END OF HANDOFF
===============================================================================