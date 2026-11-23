PROMETHEUS — MASTER ENGINEERING HANDOFF
=======================================
Revision: 28
Updated: 2026-11-23 (rev 28: capture truncation fix [Phase B], parser FILE-hint fix, duplicate tool row fix, Phase 2.5 planning, §31.9/§31.10; rev 27: generic browser-control plane + web-dev plugin phases 0-2, §31; rev 26: file access through the bridge [AI file writes user-verified], TUI-program handling, folder flow, vendored libraries confirmed, bug sweep: §30)
Status: Chrome-only. Real Chrome + MV3 extension drives the AI pages; a local Node server
serves Forge and executes tools. Electron has been deleted from the repository — there is
no fallback shell any more. Throttling of hidden AI tabs is solved (§28.3). Capture of
tall virtualized code blocks is solved (§31.8 / Phase B).
One command runs everything: node scripts/launch-chrome.js  (alias: npm start)
Diagnostics dashboard: extension toolbar icon.
LICENSE: dual PolyForm (Noncommercial OR Small Business), see §2H.

PURPOSE OF THIS FILE
--------------------
Continuity document for future AI sessions working on Prometheus. Read it before
proposing or changing code. It records the product goals, architecture, decisions,
components, known defects, debugging lessons, test status, and roadmap.

The current source files and observed test results are authoritative. Whenever a
statement here disagrees with them, trust the source and fix this file. Update this
handoff whenever a finding is confirmed, a fix lands, a test changes status, or an
architectural decision is made. Mark anything unverified as UNVERIFIED.

READING ORDER FOR A NEW SESSION: §2 (rules), §17.1 (how to work with the user),
§4 (layout of the repo), then the section for the area you are about to touch
(§22 for the UI, §20 for providers/memory, §18 for agents, §28 for the Chrome driver,
§29 for where files moved, §30 for what changed in rev 26, §31 for the web-dev plugin).

===============================================================================
1. PRODUCT IDEA AND ORIGINAL MOTIVATION
===============================================================================

Prometheus began as a workaround: the user has access to free AI chat websites and
wants real agentic workflows without paid model APIs.

    agentic work = plan -> act -> observe -> correct -> repeat

When a chat service has no agent API, Prometheus supplies local memory, structured
requests/responses, bounded file access, command execution, verification, and a way
to feed results back into the chat. The AI supplies reasoning; Prometheus and the
user supply tools, environment, observation, and control.

It must remain a general tool, not installed inside any target project. Forge is the
workbench; target projects are separate directories the user selects.

===============================================================================
2. ENGINEERING PHILOSOPHY — NON-NEGOTIABLE GUIDELINES
===============================================================================

A. Reliability before new features
Do not expand capabilities while the current loop has unverified failure modes. A
feature is not complete because the happy path worked once. Define expected
behavior, failure behavior, and regression tests.

B. Small, evidence-driven changes
Inspect the actual current files before editing. One coherent change at a time.
Preserve uncommitted work; never reset, overwrite, or clean the repository without
explicit permission.

C. Extensibility through interfaces, not scattered special cases
Provider-specific selectors, URLs and state detection belong in providers/<name>/
(adapter.js data, dom-hooks.js behavior, metadata.js). Generic orchestration belongs
in the core. Never hardcode a provider fact (a URL, class name, project behavior) in
server/, agent-page/ or forge/. Do not hardcode plugin logic into the core.

D. Explicit state and explicit failure
Do not infer success from an empty error field, a visible composer, or an
AI-provided DONE. Unknown status must not silently become success.

E. Safe defaults and safety invariants
Keep command/path checks restrictive. Do not weaken server validation to let the AI
use blocked shell syntax. `new Function` plugin loading is not a sandbox. Keep the
server on loopback.

F. Deliberate diagnosis before code (added after the Qwen Dock incident)
For hard UI, extension, or provider-DOM bugs:
1. Identify the runtime environment first.
2. Separate observed evidence from interpretation.
3. State competing hypotheses.
4. Request or design the smallest diagnostic that distinguishes them.
5. Change one mechanism at a time.
6. No speculative fallbacks that mask the original failure.
7. No rapid sequence of increasingly complex patches without confirming why the
   previous one failed.
8. Diagnostic scripts need node limits, time limits, cycle guards, and yielding.

G. Verify claims about code you have not seen
A review once claimed code was dead that a provider hook actually used
(`D.realClick`). Before deleting anything, grep for users across forge/, server/,
agent-page/, extension/, providers/ and plugins/ (exclude extension/ai-bundle.js,
which is generated). Say "unverified" about files you could not read.

H. License and ownership (decided 2026-11-01)
The repo is source-available, dual-licensed: PolyForm Noncommercial 1.0.0 OR
PolyForm Small Business 1.0.0 (user picks whichever applies). Goal: individuals and
small businesses are free, including selling what they build WITH Prometheus; large
companies must obtain a separate license from the author (acquirable code).
Consequences for future sessions:
- Do not copy GPL/AGPL or otherwise incompatible code into the repo.
- Keep sole copyright: the README says contributors agree the author may relicense.
- Do not suggest switching to MIT/Apache. Do not mention money in the README (user
  preference). The sponsor button comes from a FUNDING.yml file.
- Files: LICENSE (header + both official PolyForm texts, unmodified), README.md,
  .github/FUNDING.yml. GitHub only reads it from .github/FUNDING.yml (case-sensitive).

===============================================================================
3. PROJECT HISTORY
===============================================================================

Phases 0–7: single-file prompt helper -> modular ES-module frontend + MV3 extension
transport + local Node bridge.

Phase 8: agentic loop (auto-parse, auto-execute, auto-report, approval gate, retry
counts, failure signatures / circuit breaker, explicit STOP).

Phase 9 (Reliability Sprint): expected exit codes, output verification, error
diagnosis; transport rewrite with requestId correlation and phase state machine;
context reload (`agent_reload`, `lastAgentState`); structural completion check;
full-loop regression with a multi-file app.

Phase 10: nanostores workspace store, marked-based AST parser, SSE push spine, Qwen
Dock popup, dock guard.

Phase 11: IndexedDB offloading of large fields; bridge moved to Fastify; regression
suites; dead React-Fiber code removed; Dock selectors moved into pure-data adapters.

Phase 12: plugin manifest loader, capability registry, Bridge and UI environment
hosts, AI-native `tool_calls`.

Phase 13: MCP client plugin (mcp-filesystem), async plugin init, per-plugin
node_modules, single-command startup.

Phase 14 / Stage 5: Electron migration. The MV3 popup was throttled by Chrome when
Forge was maximized; Electron gave control over throttling and a single window.

2026-10-30: `extension/` reorganized into electron/ai-page/ (§19).
2026-10-31: DeepSeek provider, length-limit recovery, memory auto-compact (§20).
2026-11-01: full code review, provider folders, agent-id refactor, new-session
            detection, memory checkpoints (§21).
2026-11-04: Forge UI overhaul (§22): new layout, start screen, action cards,
            shortened AI replies, attention flash, paste-reply fallback.
2026-11-05/06: trusted typing, click deadline, WebRTC policy (§23). Forge redesign:
            codex.css / panels.css, bottom drawer, event rows, slash commands,
            command palette, chat search, context meter, theme folders.
2026-11-07/08: prompt pipeline rebuilt (forge/js/context, plugins/code-intel, §24).
            DeepSeek account banned (§25). Qwen create-project dock bug fixed.
            Throttle test of real Chrome with flags passed. Decision: migrate (§27).
2026-11-14: Chrome driver built and working (§28). Throttling solved with worker
            clock + CDP hardening. Diagnostics dashboard built.
2026-11-15: Chrome driver bugs fixed (auto-dock, duplicate messages, phantom
            SEND_RESULT, command timeouts, session probe, stall watchdog).
            ELECTRON DELETED. Repository restructured (§29): server/, extension/,
            agent-page/ at top level; extension internals grouped.
2026-11-20: Screen-redrawing (TUI) programs are stopped early and the AI gets a
            short verdict (§30.1). Bug sweep (§30.2). Sidebar "Open folder…" sets
            the command path automatically (§30.3). Forge writes and reads project
            files THROUGH THE BRIDGE (/write, /read) because Chrome forgets the
            folder permission on every launch (§30.4). Truncated-fence repair (§30.5).
2026-11-21: Generic browser-control plane and web-dev plugin phases 0-2 built (§31).
2026-11-23: Rev 28. Capture truncation of tall code blocks fixed (Phase B: Copy
            button + AI-tab clipboard read, synchronous finish() guard). Parser
            updated to strip inside-fence FILE hints. Duplicate tool rows fixed.
            Phase 2.5 (efficiency/live loop) planned (§31.10).

===============================================================================
4. CURRENT REPOSITORY AND MODULE OWNERSHIP
===============================================================================

qwen-manual-Harness/
├── package.json               # start, server, dev, build:extension, check:imports, test:bridge
├── README.md, LICENSE, ideas.txt
├── .github/FUNDING.yml
├── server/                    # local Node backend, 127.0.0.1:4321
│   ├── server.js              # Fastify: auth hook, /run, /read, /write, /tree, /find, SSE,
│   │                          #   static Forge, plugin host, /agent-ws WebSocket hub
│   ├── chrome-driver.js       # agent registry + request contract + command timeouts
│   ├── providers.js           # loads providers/*/metadata.js (Node side)
│   ├── plugin-loader.js       # scans plugins/, validates manifests, resolves deps
│   ├── plugin-registry.js     # capability / tool registry + service registry (registerService/getService)
│   ├── browser-control.js     # GENERIC CDP surface plane for plugins (§31); knows no plugin
│   └── package.json           # own node_modules (fastify, ws, @fastify/*)
├── extension/                 # the Chrome MV3 extension (the AI driver)
│   ├── manifest.json          # permissions, host_permissions, content_scripts, commands
│   ├── background.js          # service worker: WS relay, tab management, CDP trusted
│   │                          #   input, capture ticks, tab hardening, diagnostics relay
│   ├── ai-bundle.js           # GENERATED — do not edit. Built from agent-page/ + providers/
│   ├── offscreen/
│   │   ├── offscreen.html     # clipboard write without stealing focus
│   │   └── offscreen.js
│   └── diagnostics/
│       ├── diagnostics.html   # live throttle dashboard (toolbar icon)
│       ├── diagnostics.css
│       ├── diagnostics.js
│       ├── diag-probe.js      # content script: measures throttling, runs worker clock
│       └── diag-worker.js     # dedicated Worker: unthrottled tick source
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
│   ├── vendor/                # local copies of nanostores, idb-keyval, marked, dompurify (import map in index.html)
│   ├── themes/                # one FOLDER per theme (§22.8): index.js, _kit.js, _template/,
│   │                          #   midnight/ light/ terminal/ aurora/ ember/ nord/ sakura/
│   └── js/
│       ├── main.js            # entry point and glue (still large)
│       ├── core/              # state, store, prompts (facade), parser, prometheus-md, filesystem
│       ├── agent/
│       │   ├── bridge.js      # HTTP client for the server (run/read/tree/tools/SSE)
│       │   ├── loop.js        # the agentic loop
│       │   ├── transport.js   # seam: setPromptSender(fn), sendPrompt(text, opts)
│       │   └── ws-transport.js# WebSocket relay to /agent-ws (the live transport)
│       ├── context/           # WHAT THE AI SEES (§24): index, sections, templates,
│       │                      #   budget, log, chat-state, retrieval, settings
│       └── ui/                # dom, palette, composer, chat-search, context-meter, prefs,
│                              #   folder-panel (UNUSED since rev 26), settings, tools-modal, drawer,
│                              #   registries/ (panels, tabs, components: NOT wired)
├── plugins/                   # example-tool, git-auto-commit, mcp-filesystem, code-intel, web-dev (§31)
│   └── code-intel/lib/        #   languages.js (add a language here), walk, symbols,
│                              #   project, checkers, tools
├── scripts/
│   ├── launch-chrome.js       # ONE COMMAND: build bundle + server + Chrome with flags
│   ├── build-extension.js     # builds extension/ai-bundle.js from agent-page/ + providers/
│   ├── check-forge-imports.js # every Forge import resolves and every name is exported
│   └── ws-probe.js            # minimal Forge-side WS probe (end-to-end prompt test)
├── tests/
│   └── bridge.test.js         # HTTP/auth tests; needs the server running
└── docs/                      # HANDOFF.md (this file), STRUCTURE.md

Deleted in rev 25 (do not resurrect): electron/ entirely, chrome-paste-probe/,
release/ (Electron build output), tests/transport.test.js + transport.golden.json
(they tested the Electron transport).

Provider folder contract (§15 has the how-to):
- metadata.js  Node side. { id, label, url, note?, capabilities: { projects } }.
- adapter.js   pure data pushed onto globalThis.CockpitAdapters (selectors, hostTest,
               textSignals, dock config, paste config).
- dom-hooks.js optional behavior attached as adapter.hooks.

===============================================================================
5. RUNTIME DATA FLOW AND TRUST BOUNDARIES
===============================================================================

There is ONE path now (Chrome). The Electron path was deleted in rev 25.

1. Forge builds a prompt from the reactive store (context pipeline, §24; tool schemas
   from /api/tools are appended except for `compact` and `agent_intake`).
2. Forge posts window.postMessage({type:'FROM_COCKPIT', ...}).
3. forge/js/agent/ws-transport.js relays it over WebSocket to
   ws://127.0.0.1:4321/agent-ws?token=<bridge-token>.
4. server/server.js upgrades the socket and hands Forge messages to
   server/chrome-driver.js (handleForge). Extension messages go to handleExt.
5. chrome-driver.js keeps the agent registry (agent id == the tabId Forge sees) and
   sends commands to the extension via sendToExt.
6. extension/background.js opens the AI site as a background Chrome tab, attaches the
   CDP debugger, and hardens the tab (focus emulation, lifecycle active, discard block).
7. background.js forwards INJECT_PROMPT to extension/ai-bundle.js via
   chrome.tabs.sendMessage.
8. ai-bundle.js (content-chat.js) injects the prompt: clipboard write (service worker,
   falling back to the offscreen document) then a trusted Ctrl+V via
   CDP Input.dispatchKeyEvent; then clicks send via CDP Input.dispatchMouseEvent.
   DeepSeek turns a multi-line paste into an attachment chip; Qwen does not (§25).
9. While the reply streams, content-chat sends RESPONSE_PROGRESS (at most 1/s) through
   chrome.runtime -> background.js -> WS -> chrome-driver -> Forge.
10. On completion content-chat sends RESPONSE_SCRAPED; the same relay pushes
    RECEIVE_RESPONSE to Forge (with tabId, requestId, and for length-limit also
    partialAnswer and thinkingTail).
11. Forge records the reply in chat history, then PARSES EVERY COMPLETE REPLY
    (parser.js) whether the loop is armed or not. Parsing executes nothing. With the
    loop armed it also executes files/patches/commands/tool_calls (loop.js), builds an
    agent_report prompt, and sends it via sendPromptGuarded — the ONE place prompts are
    sent (session check, dock guard, NEW CHAT notice, requestId).
    A failed or partial capture is not parsed; Forge opens the Paste-reply card.
12. On STATUS DONE with auto-compact on, the loop sends the `compact` template and
    writes PROMETHEUS.md. That memory turn is TERMINAL: the loop ends when its reply
    lands, regardless of the status wording (§28.5).

Trust boundaries:
A. AI output is untrusted input. Validate before executing. Tool handlers must
   validate their arguments. Parser: a shell block announced as a file ("# FILE:"
   first line or a FILE: hint) is a file, never commands. Anything from the AI that
   is rendered in Forge goes through DOMPurify (markdown) or textContent.
B. The server is not a shell sandbox. Allowlist + dangerous-pattern blocklist are
   guardrails. `node -e`, `python -c`, `git config` are whitelisted, so a determined
   command can still do harm. Token-protected, loopback-only, AUTH IS DEFAULT-DENY.
C. Content scripts run in an isolated JS world: no React internals, no page globals
   (so `window.monaco` is NOT visible). Real page access would need CDP
   Runtime.evaluate, which is deliberately NOT used on AI tabs (§23). DEV SURFACES
   are the exception: the browser-control plane (§31) uses full CDP on localhost
   dev tabs under its own rails. AI tabs stay Input-only.
D. Plugin dependency isolation: each plugin has its own package.json and node_modules.
E. Anti-throttling: three layers — Chrome flags, CDP tab hardening, and an unthrottled
   worker clock. Verified, §28.3.
F. WebSocket hub auth: server.js accepts /agent-ws upgrades from chrome-extension://
   origins without a token (the extension is trusted, loopback only). Forge and probe
   clients MUST present the bridge token in the query string.
G. The extension holds the `debugger` permission. Chrome shows no infobar because the
   launcher passes --silent-debugger-extension-api. Only Input.*, Emulation.* and
   Page.enable/Page.setWebLifecycleState are used on AI tabs (§23.1). Dev surfaces
   (§31) use a broader CDP set under the browser-control rails; never on AI tabs.
H. FILE WRITES (rev 26): Forge writes and reads project files through the bridge
   (POST /write, POST /read) rooted at the project path. server.js safeWrite resolves
   real paths and refuses "..", ".git", symlink targets and anything that escapes the
   root; content is capped at 800 KB. /read still refuses dot files. The browser
   folder handle is only a fallback (§7J).

===============================================================================
6. AGENT PROTOCOL AND CONTRACTS
===============================================================================

Headers (markdown or plain text): STATUS, SUMMARY, ASSUMPTIONS / UNVERIFIED, PLAN
STEP, FILES, FIND/REPLACE, COMMANDS, MANUAL ACTIONS, VERIFICATION, MACHINE BLOCK,
plus QUESTIONS, FILE AWARENESS, AUTOMATED TESTING. Parser header matching is exact,
or a known header followed by "(", "/", "-", a digit, or " TO " (so prose like
"PLAN B:" is not a header).

Command metadata: (expect <code>), (expect failure), (expect success),
(verify "substring"). Each command runs in a fresh stateless shell; no cd
persistence; chaining/redirection characters are blocked.
(rev 26) The (expect ...) / (verify ...) metadata on a "# COMMAND:" line applies to
the NEXT command only (it used to leak onto every later command in the block).

MACHINE BLOCK keys: status, next_action, files, commands, questions,
expected_verification, read_files, tool_calls, memory.

Parser recovery: if a captured reply lost its ``` fences, parser.js looks for a JSON
object around `"status":`, parses it as the machine block, and takes the question
list from it. Root cause of lost fences is UNVERIFIED (§10). File and command blocks
that lose their fences are NOT recovered.

Item 13 (MEMORY CHECKPOINTS): in the first reply AFTER a report confirms a feature
finished, a bug fixed, or a restructure done, the AI adds `memory: {project,
manifest, decisions, gotchas, state}`. Include only changed fields; each included
field is the COMPLETE new text and REPLACES the old. `state` must say what is done,
what is in progress, and the exact next step. Never before the report confirms
success, never after trivial steps. Forge applies memory from ANY reply
(deduplicated by content signature in applyInterviewMemory) and writes PROMETHEUS.md.

Tool contract: if a registered tool exists, use `tool_calls` instead of a shell
command; paths in arguments are ABSOLUTE. Reading files uses `read_files`, not a tool.

A separate `### PROMETHEUS_PAYLOAD` envelope is deferred; do not add a second
envelope without formally migrating the MACHINE BLOCK.

===============================================================================
7. CURRENT IMPLEMENTATION STATUS
===============================================================================

A. Reactive store: COMPLETE. store.js binds each element to ONE key (listenKeys).
B. Persistence: COMPLETE. Large fields (aiResponse, sessionLog, currentCode) live in
   IndexedDB (idb-keyval default store, single transaction per project via
   setMany/getMany). localStorage holds the rest. pagehide flushes both. Export
   hydrates every project from IndexedDB; Import writes them back; Clear All and
   Delete Project remove the IndexedDB entries. switchProject/deleteProject set a
   `switching` flag so store writes cannot land in the wrong project. Chat history is
   stored per project in IndexedDB.
C. Parser: COMPLETE (§6 header rules; FILE hints incl. leading "//" AND inside-fence
   comments stripped; narrative-section code blocks ignored; shell blocks announced
   as files are files; unfenced machine-block recovery).
D. Server: COMPLETE. Fastify; DEFAULT-DENY token hook (only /health, /events [own
   token check], OPTIONS, and static files [GET with extension or "/"] are open);
   /run uses detached process groups, 120 s kill of the whole tree, single-settle;
   /find is async; /tree?cwd=&depth= returns { tree, truncated }; unknown routes
   return 404; CORS limited to loopback; `find -exec/-delete` blocked.
   WebSocket hub on /agent-ws (a socket 'error' no longer crashes the server).
   POST /write (§5H). /run closes stdin at once, so commands never wait for input.
   /run stops screen-redrawing programs after 2 KB / 400 ms (§30.1). /find also
   accepts a full absolute path. GET /favicon.ico answers 204.
E. Dock automation: WORKING for Qwen (adapter.dock + dock-manager.js), per-agent.
   Auto-dock on connect is implemented in Forge (§28.5). The FIRST attempt can lose a
   race with page load and report "Could not open sidebar"; the retry succeeds
   (observed 2026-11-15). See §10 P3.
F. DOM extraction: COMPLETE. Monaco global read removed (invisible from the isolated
   world). Tall Qwen code blocks virtualize; capture recovers them via the block's
   Copy button + AI-tab clipboard read (§31.8 Phase B).
G. Plugin architecture + tool registry + MCP: COMPLETE. UI plugins and tools load
   after Forge dispatches `bridge-authenticated` (they need the token).
H. Structural completion contract: COMPLETE (balanced fences, no trailing structural
   header, MACHINE BLOCK or VERIFICATION present). A single unclosed final block whose
   braces balance is closed by repairFences (§30.5).
I. Provider error auto-retry: COMPLETE, capped at 3 retries, 5 s apart, then fail.
J. Memory: auto-compact on DONE, checkpoints during work (§6), PROMETHEUS.md per
   project folder. Folder handle is stored PER WORKSPACE ("projectDir:<name>" in the
   cockpit-fs IndexedDB). OBSERVED rev 26: Chrome does NOT keep the write permission
   across launches (NotAllowedError on every save and patch). Since rev 26 PROMETHEUS.md
   and all AI file writes/reads go through the bridge (/write, /read) whenever a command
   path and token exist; the handle is only a fallback. The save is skipped (Forge
   toasts a warning) only when there is neither a command path nor a linked folder.
K. Length-limit recovery (DeepSeek): see §20.2; end-to-end still UNVERIFIED.
L. New-session detection: implemented in chrome-driver (SESSION_PROBE -> SESSION_INFO).
   End-to-end UNVERIFIED for both providers (§10).
M. Forge UI: COMPLETE as described in §22. Not covered by automated tests.
N. Chrome driver: COMPLETE and VERIFIED for Qwen (connect, auto-dock, trusted paste,
   send, stream, capture, cancel, diagnostics, tall-block recovery). DeepSeek is
   UNVERIFIED end to end.

===============================================================================
8. CASE STUDY — QWEN DOCK PROJECT SELECTION
===============================================================================
Key lesson: an isolated-world content script cannot see page JS, and synthetic
events are isTrusted:false; diagnose with evidence before inventing hacks (rule F).
Full write-up is in git history of this file. The concrete fix is recorded in §25.3.

===============================================================================
9. MASTER ROADMAP — CURRENT STATUS
===============================================================================

STAGE 1 Foundation: COMPLETE.
STAGE 2 Push infrastructure + extensibility: COMPLETE (WebSocket now built, §28).
STAGE 3 Ambient agent / gateway: NOT STARTED.
STAGE 4 Reload-the-gun / account pooling: NOT STARTED (isolated, optional).
STAGE 5 Electron migration: SUPERSEDED — Electron deleted in rev 25.
STAGE 5b Chrome migration: COMPLETE (§28). Restructure COMPLETE (§29).
STAGE 6 Next: Web-dev plugin phases 3-4 (§31.9/§31.10; 2.5 DONE 2026-11-24), 30-minute regression,
        swarm (§18.3), more MCP servers (SQLite, GitHub, Puppeteer, Blender),
        Android remote viewer.

===============================================================================
9.5 PLUGIN DEVELOPMENT GUIDE
===============================================================================

Layout: plugins/<id>/ with plugin.json (required), package.json (if deps), server.js
(bridge env, optional), client.js (UI env, optional).

plugin.json: { id, name, version, description, dependencies: [],
  environments: { bridge: {entry}, ui: {entry} },
  capabilities: { provides: [...], requires: [...] } }

Bridge env: server.js exports init(app, registry, config) (may be async).
Core services: registry.registerService(name, api) / registry.getService(name). The
browser-control plane (§31) is registered as 'browser-control' AFTER plugin init, so
plugins resolve it lazily at tool-call time and degrade with a clear error if absent.
registry.registerTool(pluginId, {name, description, parameters}, async (args)=>...).
Validate args (AI output is untrusted). Routes added with app.get/post are PROTECTED
by the token hook unless they look like static files (GET with a file extension). Do
not rely on public plugin routes.

UI env: client.js runs via new Function('CockpitAPI', '$', code) in Forge.
CockpitAPI: on(event, cb) for fileWritten / patchApplied / promptBuilt /
responseParsed / commandExecuted / pluginLoaded / projectSwitched, runCommand
(emits commandExecuted), getField/setField, readFile, log, registerTemplate,
getPluginSettings/setPluginSettings, toast, getState, getSettings (token redacted).
UI plugin source is served at /plugin/<id>/<entry>.js (token required; node_modules
paths refused). The Tools & plugins modal lists loaded tools and plugins.

Tool metadata: plugin-registry.js getToolDefinitions() returns name, description,
parameters plus `plugin` (the manifest NAME, used to group tools in Forge),
`pluginId`, and `readOnly` when the tool's annotations carry readOnlyHint
(mcp-filesystem passes tool.annotations through). Tools modal grouping order:
`plugin` field, then a "[Name]" tag at the start of the description (legacy
fallback), then a "prefix__name" tool name, else "Other tools". readOnly falls back
to a name-based GUESS when the server gives no hint. Tool names are global: a second
plugin registering an existing name is ignored with a warning. plugin-loader.js: a
plugin with a missing dependency is skipped, and so are its dependents.
mcp-filesystem config: plugin.json "config.allowedDirs": [absolute folders] (old
single "allowedDir" still works). The folders must exist (case-sensitive) and cover
every project root the AI should reach, or its tool calls fail with "Access denied".
If none exists the plugin does not start (it logs why). Non-text MCP content is
reported as "[type content not shown]". The MCP child is closed on process exit
(best effort, UNVERIFIED after a hard kill).
UNVERIFIED: `npx -y` fetches an unpinned server on every start (needs internet).

Plugin dependencies: install INSIDE the plugin directory.
MCP pattern: spawn the server with StdioClientTransport, listTools(), register a
forwarding handler per tool. See plugins/mcp-filesystem/server.js.

===============================================================================
10. SPECIFIC CURRENT BUGS / RISKS TO KEEP VISIBLE
===============================================================================

RESOLVED (kept so nobody re-proposes the old theory):
- Window/tab throttling: SOLVED for Qwen on KDE Wayland (§28.3). Other OSes untested.
- Duplicate chat messages: FIXED. Two causes: ws-transport.js could hold more than
  one socket (now exactly one, with teardown + retry timer), and chrome-driver
  defaulted unknown CMD_RESULT to 'SEND', so every dock sync and cancel pushed a
  phantom SEND_RESULT that Forge turned into a user bubble. CMD_RESULT is now routed
  ONLY by a tracked requestId+kind; unknown answers are ignored. Forge also
  deduplicates user and assistant rows by requestId.
- "AI page is idle but no reply was captured" firing instantly: FIXED. The watchdog
  used lastSessionChange (which could be minutes old). It now measures from
  watchPendingAt (set when the prompt goes out) and watchLastProgress (set on every
  RESPONSE_PROGRESS): idle+20 s, or 60 s waited with 45 s of silence.
- Send button stuck as Stop after the card appeared: FIXED. The watchdog now calls
  abandonPendingRequest(), which clears pendingRequestId and the streaming bubble.
  The loop stays ARMED so pasting the reply continues it.
- Loop never ending after the memory update: FIXED. The compact turn is terminal.
- Auto-dock not firing: FIXED. The trigger was placed below an unrelated
  "selected tab only" early return in SESSION_STATE_CHANGED; it now runs first.
- Service worker registration failure (status 15): FIXED. chrome.tabs.onDiscarded
  does not exist; the invalid listener threw at evaluation time. Discard is observed
  via chrome.tabs.onUpdated. Also offscreen reason 'CLIPBOARD' is invalid; 'BLOBS'
  is used.
- DeepSeek ban theory "volume and cadence": WRONG for that account (§25.1).
- Offline startup (rev 26): forge/index.html loads nanostores, idb-keyval, marked and
  dompurify from /vendor/ through its import map. No esm.sh dependency remains.
- Dead Forge code (rev 26): openSettingsModalLegacy, openToolsModalLegacy,
  setupWorkspaceTabs and hideModal are gone from main.js, and no unused prefs/theme
  imports remain.
- cmatrix-style programs ran for minutes and flooded the AI report: FIXED (§30.1).
- "No folder permission" on every write after a Chrome restart: FIXED by bridge
  writes (§30.4). AI file writes user-verified after a fresh Chrome launch; the
  PROMETHEUS.md save uses the same path but is not yet confirmed.
- A reply that ended without its closing ``` hung the capture in SETTLING: mitigated
  by repairFences (§30.5).
- Commands waiting on stdin (cat, python REPL) hung until the 120 s kill: FIXED.
- A WebSocket 'error' event with no listener could crash the server: FIXED.
- Clicking a provider twice quickly left an orphan AI tab: FIXED (§28.1).
- Tall code block truncation (Monaco/viewer virtualization): FIXED (Phase B, §31.8).
  When a tall code block is rendered with only visible .view-lines, the capture now
  clicks the block's own "Copy" button (trusted CDP click, works in a hidden tab)
  and reads the clipboard via the content script (direct readText with focus
  emulation, or execCommand('paste') fallback). A guard rejects stale/mismatched
  clipboard content to prevent file corruption. The recovery is a one-shot guarded
  step during SETTLING; finish() remains strictly synchronous and clears pending
  atomically.
- Duplicate tool rows in chat: FIXED. loop.js emitted toolExecuted, but main.js had
  two identical listeners for it. Removed the redundant listener.
- Inside-fence FILE hints written as code comments: FIXED. parser.js now recognizes
  a first-line comment FILE hint (<!-- -->, //, #, /* */) inside a fence, uses it as
  the filename, and STRIPS that line from the written content (preventing invalid
  syntax like // FILE: in .py files).

OPEN:
P2 Captured replies may lose their ``` fences (seen once: a NEED_INFO reply whose
   JSON machine block arrived as plain text). Provider unknown. UNVERIFIED cause;
   suspected in agent-page/dom-utils.js toMarkdown (DeepSeek splits code into spans).
   Evidence needed: the "FENCE-LOSS evidence" console line that content-chat finish()
   already logs (html tail + probe) plus which provider. Fence loss would also stop
   file/command blocks from being written/run.
P2 NOISE_CLASS in dom-utils.js uses SUBSTRING matching ("rating" matches "operating",
   "action" matches "transaction"). Do not change without evidence. Evidence
   one-liner (run in a provider page on a real reply):
   [...document.querySelectorAll('.response-message-content *, .ds-markdown *')]
   .map(e=>String(e.className)).filter(c=>/(action|toolbar|feedback|operate|footer|
   thinking|thought|reasoning|rating|menu-trigger|dropdown|collapse)/i.test(c))
P2 Qwen "stuck at generating" after picking one of two replies: OPEN. Diagnostic:
   after picking, run in the Qwen console
   document.querySelectorAll('.response-choice,.qwen-chat-message-select-turn-message,
   [class*="response-choice"],[class*="select-turn-message"]').length
   If > 0 the comparison selectors are too broad; if 0 get the "Entering SETTLING" /
   PROBE_DOM lines. The stall watchdog is only a safety net.
P2 Update-only prompts (§24) can make a weaker model drift from the output format.
   Mitigations: format reminder each turn, full resend every 8 prompts, switch in
   Settings -> AI context.
P2 SSE token and WS token in query strings: acceptable on loopback; revisit before
   any non-loopback exposure.
P2 UI plugins use new Function in the Forge page and can post FROM_COCKPIT messages,
   so they can drive the AI tabs. Acceptable on loopback; only load plugins you trust.
P2 DeepSeek end-to-end UNVERIFIED on the Chrome driver (paste chip, length-limit
   recovery, session probe). Test on a throwaway/new account, never a valued one.
P2 A chat reply once showed "Tool read_code does not exists." Not our wording.
   Hypothesis (UNVERIFIED): Qwen's own UI saw the tool_calls JSON and tried a native
   function call. The tools section now tells the AI not to use built-in calling.
P2 A reply ended without its closing ``` (rev 26, memory-compact reply on Qwen).
   repairFences only closes the block when its braces balance. UNVERIFIED whether the
   page lacked the fence or the capture dropped it. If it recurs, get the
   "FENCE-LOSS evidence" console line.
P3 renderChatHistory rebuilds the whole chat on every message; it will slow down
   near the 300-message cap. A windowed renderer is the fix.
P3 forge/js/ui/folder-panel.js is unused, but main.js still imports setupFolderPanel.
   Remove both together, then run scripts/check-forge-imports.js.
P3 The context builder asks /api/tools before the token is loaded: one harmless 401
   at startup.
P3 A TUI program that prints under 2 KB, or mostly plain text, is not detected and
   runs until the 120 s timeout.
P3 Files over 800 KB cannot be written (the bridge refuses with a clear error).
P3 Dock first attempt can fail with "Could not open sidebar" while the page is still
   settling; the retry succeeds (observed 2026-11-15). Cosmetic but noisy. A proper
   fix would wait for a sidebar-ready signal instead of retrying blindly.
P3 Ctrl+Shift+D is reserved by Chrome (bookmark all tabs), so the manifest's
   `open-diagnostics` command never fires. The toolbar icon works. Either delete the
   command entry or rebind to an unreserved key.
P3 Human-check (CAPTCHA) detection in content-chat.js is a best guess: it only sees
   visible reCAPTCHA / hCaptcha / Cloudflare challenge frames. If a real one does not
   surface, run [...document.querySelectorAll('iframe')].map(f => f.src) in that page.
P3 "Load project tree" still runs before every send and writes a tree into the
   manifest field. It is stripped from prompts and PROMETHEUS.md but is wasted work
   when repo_map exists.
P3 Repo map shows non-code files as "0 lines" (cosmetic).
P3 forge/js/main.js: the dead functions are deleted (verified rev 26). Only the
   redundant `pendingSince` remains (watchPendingAt replaced it).
P3 MCP child process may still be orphaned on a hard kill.
P3 DeepSeek class-hash fragility: bd74640a (send), _52c986b (stop), db183363 (action
   row). First place to look if the DeepSeek adapter breaks.
P3 NEW-SESSION detection only runs after connect/dock. A manual "New chat" in the
   middle of a session is not noticed (§20.5); use /fresh.
P3 Memory checkpoints can replace a field with a worse one; the compact template has
   line limits, the checkpoint rule does not. Watch the first updates.
P3 Server command whitelist includes interpreters; still a guardrail only.
P3 Extension click path is a direct press/release at the target centre — no curved
   mouse path or jitter (the Electron version had one). Trusted, but less human-like.
   Do not add stealth without evidence of an actual block (§2F).
P3 (CLOSED rev 26) Forge libraries are vendored in forge/vendor/.
P2 git-auto-commit rows show "git commit ... (exit undefined)" (Phase 2.5 Qwen regression,
   2026-11-24). Unknown exit status must not read as success (§2D). Mechanism UNVERIFIED
   (plugin not yet read). Diagnostic: git -C <project> log --oneline — commits present means
   a result-shape/display bug; absent means silent failure. Commit message also always names
   the first file (index.html) regardless of the file written.
P2 AI double-writes: native FILES/FIND-REPLACE AND mcp-filesystem write_file/edit_file for the
   same change (Phase 2.5 regression). Redundant writes; edit_file then fails "already patched".
   Candidate: guidance against duplicating native writes, or hide write_file/edit_file for
   in-root targets (hiding outright removes writes outside the root). Decision pending.
P3 web_serve note says "put web_serve and web_open in ONE reply", but web_open needs the URL
   web_serve returns, so they cannot batch without guessing the port. Reword or let web_open
   accept a served dir. Minor.

===============================================================================
11. COMPATIBILITY IDENTIFIERS — DO NOT MASS-RENAME
===============================================================================

Legacy "qwen"/"cockpit" names are load-bearing for existing user data:
- localStorage: qwen-cockpit-settings, qwen-prompt-cockpit-v1,
  qwen-prompt-cockpit-global-v1, cockpit-plugin-<id>, prometheus-ui-layout (left
  sidebar width), and the per-workspace landing-url keys
  "prometheus:landing-url:<project>" (written by Qwen's hook inside the AI page's
  origin).
- IndexedDB: "cockpit-fs" (folder handles, keys "projectDir:<workspace>"), idb-keyval
  default store with keys "prometheus-idb-<project>-<field>" (and the chat history).
- Also: prometheus-theme, prometheus-prefs, prometheus-prompt-history,
  prometheus-draft:<project>, prometheus-drawer-h, prometheus-context (§24).
  Chat history entries may have role "event" (kind file/patch/command/tool) besides
  user/assistant.
- Bridge token file: ~/.config/qwen-cockpit/bridge-token. Env: QWEN_BRIDGE_PORT.
- Chrome profile: ~/.prometheus-chrome (dedicated user-data-dir).
- Old systemd unit: qwen-bridge (must stay disabled or port 4321 is taken).
- Message contract: FROM_COCKPIT / TO_COCKPIT, action names (PING, PING_RESULT,
  SEND_PROMPT, SEND_RESULT, SELECT_TARGET, SELECT_RESULT, CANCEL_CAPTURE,
  CANCEL_RESULT, NEW_CHAT, NEW_CHAT_RESULT, CONNECT_PROVIDER,
  CONNECT_PROVIDER_RESULT, CLOSE_AGENT, DOCK_ENSURE, DOCK_ENSURE_AND_SYNC,
  DOCK_STATE, DOCK_RESULT, SESSION_STATE_CHANGED, SESSION_INFO, SESSION_PROBE,
  RESPONSE_PROGRESS, RESPONSE_SCRAPED, RECEIVE_RESPONSE, TARGET_CHANGED,
  TRANSPORT_READY).
- Extension-internal actions: OPEN_TAB, CLOSE_TAB, TAB_OPENED, TAB_OPEN_FAILED,
  TAB_CLOSED, EXT_HELLO, CMD_RESULT, INJECT_PROMPT, DOCK_SETUP, DOCK_PROGRESS,
  DOCK_HELLO, TRUSTED_INPUT, PROMETHEUS_TICK, DIAG_REPORT, DIAG_CONFIG, DIAG_PING,
  DIAG_RESET, DIAG_SNAPSHOT_REQ, WS_HELLO, CDP_TABS, CDP_OPEN, CDP_ATTACH, CDP_SEND, CDP_DETACH, CDP_CLOSE, CDP_PRESENT, CDP_RESULT, CDP_EVENT, CDP_HELLO, CDP_SURFACE_CLOSED (browser control, §31); diag port name 'prometheus-diag';
  alarm name 'prometheus-keepalive'; storage key 'diagCfg'.
- Globals: CockpitAPI, CockpitDOM, CockpitAdapters, window.loopState,
  window.workspaceStore, globalThis.__prometheusTick, __cockpitChatLoaded,
  __cockpitDomUtils, __promDiagProbe.
- Agent id == "tabId" in every message to Forge.
- Hidden-UI element ids (§22.3). Renaming them breaks the visible UI.
REMOVED in rev 25 (no longer exist): IPC channels transport:request,
transport:to-forge, transport:from-view, transport:view-reply, transport:to-view,
transport:input, tabs:state, tabs:select, tabs:theme, agents:connect, agents:close;
console prefix __PROMETHEUS_THEME__ and theme.tabbarCss consumption.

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
   It builds extension/ai-bundle.js, starts server/server.js, waits for /health,
   then launches Chrome with the anti-throttle flags and opens Forge.
   IMPORTANT: quit EVERY Chrome window first. If Chrome is already running with that
   profile it hands off to the existing instance, the flags do NOT apply, and the
   launcher exits (it now prints an explicit warning when Chrome exits within 4 s).
   Check with: pgrep -af prometheus-chrome
   In Forge: Settings -> paste the bridge token -> Test bridge; set the project path;
   link the project folder. Pick a project, then connect a provider from the pill in
   the chat input. Qwen auto-docks to the current workspace.

B. What needs a reload/restart
   - forge/** (html, css, js, themes): Ctrl+R in Forge.
   - agent-page/** or providers/**: node scripts/build-extension.js, then
     chrome://extensions -> Reload. (launch-chrome.js builds automatically.)
   - extension/background.js, manifest.json, offscreen/, diagnostics/:
     chrome://extensions -> Reload. No bundle rebuild needed.
   - server/**: restart the launcher.
   - plugins/**: restart the launcher; check the tool count in Tools & plugins.
   - After moving/renaming files under forge/: node scripts/check-forge-imports.js

C. Tests
   - node tests/bridge.test.js   needs the server running. 22 tests. Last result 22/22.
   - forge/tests.html            open http://127.0.0.1:4321/tests.html.
                                 Parser/state logic only, not the UI. Last result
                                 26/26 (includes FILE-hint stripping tests).
   - node plugins/web-dev/test/run.js   web-dev regression; app + extension running.
                                 32 tests. Last result 32/32 (snapshots/expect,
                                 web_serve, auto-reload, auto-present added 2026-11-23/24).
   - node scripts/ws-probe.js    end-to-end over the WS hub: sends a test prompt and
                                 prints "CAPTURE complete N chars". Server must be up.
   - There is NO transport test any more (the Electron one was deleted). A
     chrome-driver.test.js is still to be written (§17.5).

D. Greps: always exclude extension/ai-bundle.js (generated) and node_modules.

===============================================================================
13. DEBUGGING PROTOCOL FOR FUTURE SESSIONS
===============================================================================
1. Follow rule 2F. Name the runtime first: Forge page, extension service worker,
   AI page content script, or server process. There is no Electron main any more.
2. Ask for real output from the right place:
   - Forge DevTools console (F12 with Forge focused)
   - the terminal running node scripts/launch-chrome.js (server logs, driver logs)
   - the AI page's own DevTools console ([Prometheus] and [Prometheus Dock] lines)
   - the extension service worker console (chrome://extensions -> "Inspect views:
     service worker")
   - the diagnostics dashboard (extension toolbar icon) for throttling/CDP/capture
3. Quote what was observed, then list hypotheses, then pick the smallest diagnostic.
4. Change one mechanism, have the user verify it, and only then continue.
5. Provider-DOM bugs: get the real element/class evidence from the page before
   editing adapter.js or dom-hooks.js; remember isolated-world limits (§5C).
6. "The fix did nothing" is often a stale bundle. Confirm the launcher printed
   "[launch] built extension/ai-bundle.js (N bytes)" and the extension was reloaded.

===============================================================================
14. DEFINITION OF DONE FOR A CHANGE
===============================================================================
- Expected behavior and failure behavior are defined.
- Relevant regression tests pass (§12C), and a new test exists when logic changed.
- The user verified it in the running app.
- This handoff is updated (status, risks, ids/contracts touched).
- No unrelated changes.

===============================================================================
15. PROVIDER GUIDE (HOW TO ADD A SITE)
===============================================================================

Create providers/<id>/ with:

1. metadata.js
   module.exports = { id, label, url, note?, capabilities: { projects: bool } };
   id must be unique and not "forge". Invalid metadata is skipped with a warning.
   capabilities.projects=true makes the driver expect a dock (project sidebar).
2. adapter.js (pure data), wrapped in an IIFE:
   globalThis.CockpitAdapters.push({ id, name, hostTest: /regex/, selectors: {
     composer, sendButton, stopControl, assistantRoot, assistantContent,
     completion, generating, comparison, errorCard, retryButton, codeHeader, noise,
     ...}, textSignals: {comparison: []}, dock?: {...}, paste?: {...} });
   Kill switches: noPaste, noTrustedTyping.
3. dom-hooks.js (optional) attaches adapter.hooks with any of:
   - checkInterruptions(ctx) -> {status, reason, data, how} | null
   - handleChunking(ctx) -> bool
   - startNewChat(ctx) -> Promise<{ok, error?}>   (length-limit recovery; swarm needs
     it for Qwen)
   - detectSession(ctx) -> {newSession, detail}   (§20.5)
   It must find its adapter via globalThis.CockpitAdapters.find(a => a.id === '<id>').

scripts/build-extension.js discovers provider folders alphabetically, syntax-checks
each adapter+hooks with vm.Script, and wraps each in its own function so one broken
provider (or a clashing top-level const) cannot break another. It then concatenates
agent-page/dom-utils.js, content-chat.js and dock-manager.js into
extension/ai-bundle.js. Generic code (agent-page/, server/, forge/) must never
contain a provider URL, class name, or behavior. Provider facts found there are bugs.

Also add the site's origin to extension/manifest.json host_permissions AND
content_scripts.matches AND web_accessible_resources.matches, and to AI_HOSTS in
extension/background.js. (AI_HOSTS is the one remaining provider fact in generic
code; moving it into metadata is a known cleanup.)

===============================================================================
16. FINAL GUIDANCE TO THE NEXT AI
===============================================================================

Think like an engineer joining a project with real user data, real provider drift,
and a working but fragile automation surface. The user's central goal is a
dependable, extensible local tool that uses free chat interfaces for real
development work without API credits.

Current state: Chrome-only. The driver works end to end on Qwen (connect, auto-dock,
trusted paste, send, stream, capture, cancel, tall-block recovery). Throttling is
solved. The repository has been restructured and Electron deleted. DeepSeek is not
yet verified on this driver.

Likely next work, in order:
(1) DONE in rev 26 (libraries vendored). Verify the rev 26 changes end to end (§30.6).
(2) Instant reload detection: extension notices a tab reloading mid-capture and the
    driver pushes a failed RECEIVE_RESPONSE, instead of waiting for the watchdog.
(3) 30-minute regression: covered window, hidden AI tab, long reply, memory turn.
(4) Verify DeepSeek end to end on a throwaway account.
(5) Write tests/chrome-driver.test.js (timeouts, CMD_RESULT routing, probe).
(6) Web-dev plugin Phase 2.5 (efficiency) and Phase 3 (debugger) (§31.9/§31.10).
(7) Swarm (§18.3 step 5): several agents on one site.
(8) Evidence-gated cleanups: NOISE_CLASS, dead Forge code.

Do not go in circles. Gather evidence, reason carefully, change one mechanism, prove
the result. Do not skip steps. Do not rewrite working parts. Do not resurrect
Electron.

===============================================================================
17. PLATFORM PROGRESS LOG AND AUTHORITATIVE PLAN
===============================================================================

17.1 WORKING AGREEMENT WITH THE USER
- The user is an absolute beginner. Plain language, one small step at a time, exact
  instructions. Code changes are given as "FIND [exact existing code] / REPLACE WITH
  [new code]" (and FIND / delete). New files are given in full. Say which file, and
  whether Ctrl+R in Forge, an extension reload, or a launcher restart is needed.
- Ask the user to paste the current file before editing it; never patch from memory.
- Follow §2F and §2G. Ask for real console/terminal output. Mark unverified claims.
- The user wants a clear UI with no lost functionality, and dislikes redundant
  controls and status text. Remove, do not hide, unless code still writes into the
  element (see §22.3).
- Do not shorten this handoff when asked to output it. It is a continuity document;
  every section matters.

17.2 ENVIRONMENT
Arch Linux, KDE Plasma, Wayland. Real Chrome (google-chrome-stable) via yay, launched
with a dedicated --user-data-dir=~/.prometheus-chrome. Node used for the server and
scripts. The old systemd service qwen-bridge must stay disabled. Electron is gone.

17.3 WHAT IS DONE
- Local server on 127.0.0.1:4321 serving Forge, tools and the /agent-ws hub.
- Chrome extension driver: tab management, CDP trusted input, capture ticks, tab
  hardening, diagnostics (§28).
- Throttling solved and measured (§28.3).
- Auto-dock on connect; command timeouts; session probe; no phantom SEND_RESULT.
- One-command launcher that always rebuilds the bundle and warns if Chrome was
  already running.
- Repository restructured; Electron and its artifacts deleted (§29).
- Packaging: NOT STARTED (and no longer Electron packaging — decide the shape:
  a plain Node app + unpacked extension, or a store-listed extension).
- Offline Forge start (vendored libraries), bridge file writes, TUI handling, folder
  button (rev 26). 30.1-30.3 user-verified; 30.4 file writes user-verified (memory
  save not yet); 30.5 not yet.
- 30-minute covered-window regression: NOT RUN.
- Capture truncation of tall blocks (Phase B): VERIFIED (rev 28).

17.4 KNOWN ISSUES (carry forward)
K3 Hidden-tab capture VERIFIED OK for Qwen on KDE Wayland. DeepSeek hidden streaming
   UNVERIFIED. Other OSes untested.
K4 RESOLVED rev 26: the libraries are vendored in forge/vendor/.
K7 SSE/WS token in query string: acceptable on loopback.
K10 UNVERIFIED: new-session detection end to end (Qwen landing-URL hook, DeepSeek base
   URL hook). Read the "[chrome-driver] session probe" line in the launcher terminal.
K11 UNVERIFIED: length-limit recovery end to end (needs a real DeepSeek limit hit).
K12 UNVERIFIED: memory checkpoint quality over a real multi-feature session.
K13 ANSWERED rev 26: it does not. File access no longer depends on it (§30.4).
K14 The extension needs `debugger`. Chrome shows no infobar only because the launcher
   passes --silent-debugger-extension-api. Launching Chrome by hand loses that.
Resolved, kept for context: port 4321 held by the old systemd service; first prompt
after docking (Qwen replaces the composer element; content-chat re-finds the live
composer); dock stuck at "loading" (DOCK_HELLO re-sends the request, max 3).

17.5 REMAINING PLAN (finish and verify one step before the next)
a. DONE (rev 26): libraries vendored, import map rewritten.
b. DONE (rev 28): capture truncation fix (Phase B), parser FILE hints, tool rows.
c. Instant reload detection (extension -> driver -> failed RECEIVE_RESPONSE).
d. 30-minute regression run, then update README.
e. Verify DeepSeek on the Chrome driver (throwaway account).
f. tests/chrome-driver.test.js; consider a NEW_CHAT scenario.
g. Add a Qwen startNewChat hook (needed by swarm and length-limit recovery).
h. Web-dev plugin Phase 2.5 (efficiency/live loop) and Phase 3 (debugger) (§31).
i. Swarm (§18.3 step 5).
j. Evidence-gated cleanups: NOISE_CLASS, dead Forge code.
k. Housekeeping: (dead Forge functions: DONE rev 26); remove folder-panel.js and its import;
   remove the reserved open-diagnostics command; rmdir providers/chatgpt and
   providers/claude if still present; move/remove the stray root Funding.yml if still
   present; refresh docs/STRUCTURE.md (a replacement was drafted, applied status
   UNVERIFIED); replace your-username placeholders in the README; make
   plugins/mcp-filesystem allowedDirs match the real project folders; pin the MCP
   filesystem server version; move AI_HOSTS out of background.js into provider
   metadata.

===============================================================================
18. TARGET ARCHITECTURE: AGENTS
===============================================================================

18.1 What the user wants
- Provider picker in the chat input (DONE). Docking depends on site capability:
  projects (Qwen) vs only "new chat" (DeepSeek).
- Two rows: row 1 active agents, row 2 what the selected agent operates on
  ("surfaces", e.g. controlled web pages).
- A MAIN agent can work alone or coordinate others (swarm-like).
- MODE 1 (default): same account; extra agents on the same site dock to the SAME
  project but each starts its OWN new chat; the main agent collects replies.
- MODE 2: account pooling; each agent a different account; manual login first.

18.2 Design notes (proposals, UNVERIFIED until built)
- Same account = several tabs in ONE Chrome profile. Different accounts = one profile
  per account (own --user-data-dir, own window, same flags, extension loaded in each).
  Each profile's background connects to the same hub and must identify its account.
- Orchestration through tool_calls (spawn_agent / send_to_agent / read_agent_reply).
  Proposal: loop.js handles agent.* calls by sending transport messages, so the
  orchestration lives in Forge and the driver stays dumb.
- Worker agents need their own prompt template and one requestId per agent so replies
  are not mixed. Forge's pendingRequestId / lastCaptureStatus / watchPendingAt are
  SINGLE values today; they must become per-agent maps for steps 5/6.
- Row 2 needs a SURFACE concept (extra tabs owned by an agent).
- Several accounts from one IP raise ban risk: opt-in, test on throwaway accounts.

18.3 Build order
1-4b. DONE: agent registry keyed by AGENT ID, provider picker, capabilities,
    auto-dock on connect, per-agent close, dockStates (Map by tabId) and
    freshSessionTabs (Set) in Forge.
5. NEXT: second agent on the same account/project, separate chat. Requires:
   - relax closeAll() in server/chrome-driver.js CONNECT_PROVIDER (it currently
     closes every other agent so only one provider is connected at a time);
   - allow a second agent on an already-connected provider (the reuse branch returns
     the existing agent instead of creating one);
   - a Qwen startNewChat hook so each worker gets its own chat;
   - per-agent pendingRequestId / lastCaptureStatus / watchdog timers in Forge;
   - an agent list in the UI. Chrome's own tab strip shows the tabs, so the old
     custom tab bar is NOT needed — but Forge still needs to show which agent is
     selected and which one needs attention.
6. Orchestration tool calls and worker prompt template.
7. Second row (surfaces).
8. Multi-account mode (one Chrome profile per account).
9. Account pooling plugin and login automation (last, highest risk).

===============================================================================
19. WORKFLOW DECISIONS (permanent)
===============================================================================

19.1 Naming history: the original extension/ became electron/ai-page/, which became
agent-page/ in rev 25. adapters.js no longer exists; each site is a providers/<id>/
folder. Any old note mentioning extension/ (as the content-script home) or
ai-page/adapters.js means agent-page/ and providers/<id>/ today. The name extension/
now means the Chrome MV3 extension only.

19.2 The user does not intend to watch AI tabs. Do not design UI that assumes an AI
tab is visible; no auto-scroll, focus stealing or "look here" prompts aimed at an AI
tab. A passive indicator is allowed (the provider dot, and the needsYouCard in the
chat). The step-7 second row shows what the agent operates on, not the AI tab.

19.3 Consequence: the dock guard only tracks dock state reported during a DOCK_SETUP.
If the user changes the project in Qwen's own sidebar, the driver does not notice.
Do not add MutationObserver/polling to close this without an explicit user decision.

19.4 Chrome-only was a deliberate decision, not an accident: Electron's fingerprint
(no window.chrome, no plugins, no proprietary codecs, UA/brand mismatch) is a whole
class of bot-detection risk that real Chrome removes. Do not propose going back.

===============================================================================
20. PROVIDERS, LENGTH-LIMIT RECOVERY, MEMORY, NEW-SESSION DETECTION
===============================================================================

20.1 DeepSeek adapter (APPLIED; verified on Electron, UNVERIFIED on Chrome)
- metadata: capabilities.projects=false (auto-dock skipped).
- adapter.js selectors: send = div.ds-button--primary.ds-button--circle.bd74640a;
  stop = same classes :not(.bd74640a); assistantRoot =
  .ds-message:has(.ds-assistant-message-main-content); completion = Read aloud /
  .db183363; noise = code-block-banner; newChatButton candidates filtered by SVG path
  signature (newChatIconPath); lengthLimitText regex and toast selectors.
- dom-hooks.js: checkInterruptions (length-limit toast), handleChunking (Continue
  button, latch, retry every 3 s, give up after clicks/15 s), startNewChat,
  detectSession. Constants LL_PARTIAL_MAX and LL_THINK_MAX live here.
- dom-utils: toMarkdown skips role="button"; findCodeBody returns null for a <pre>
  with several content children (DeepSeek splits code into spans); tables convert to
  markdown tables.

20.2 Length-limit recovery (end-to-end UNVERIFIED, K11)
On the length-limit toast, content-chat finishes with captureStatus 'length-limit'
and sends separate fields: partialAnswer (tail of the visible reply, <=
LL_PARTIAL_MAX) and thinkingTail (<= LL_THINK_MAX). The driver passes both to Forge.
Forge (handleLengthLimitCapture) caps at 2 consecutive recoveries, posts NEW_CHAT,
then finishLengthLimitReload builds buildLengthLimitReloadPrompt (the ORIGINAL prompt
+ INTERRUPTED SESSION RECOVERY block with partial answer and thinking tail) and sends
it through sendPromptGuarded({remember:false}). On NEW_CHAT failure the resume prompt
is left in the prompt box for a manual send.

20.3 Design decisions locked
- DeepSeek has no projects. Class hashes are the current differentiator for its
  identical icon buttons. Non-interactive chrome (role=button, NOISE_CLASS, adapter
  noise) is skipped by toMarkdown for all providers. innerText may be CSS-truncated;
  fallbacks use textContent with a length-ratio threshold.

20.4 Memory (COMPLETE, partly UNVERIFIED in real use)
Five fields: project, decisions, gotchas, manifest, philosophy (the "state" key in
memory objects maps to philosophy). Paths to update them:
1. Auto-compact on DONE (loop sends the `compact` template; 'compact' and
   'agent_intake' replies never trigger another compact; template is restored to
   agent_start afterwards; pendingCompact is cleared on stop or send failure).
   The compact reply is TERMINAL: the loop ends when it lands (§28.5).
2. Checkpoints during work (§6 item 13), applied from any reply.
3. Manual Load/Save buttons (hidden legacy UI) and project-switch / startup load of
   PROMETHEUS.md.
PROMETHEUS.md format is pure strings (prometheus-md.js); parsing only recognizes the
five known "## " headers, so "## " lines inside a section body are preserved. The
tools section is not appended to compact / agent_intake prompts. Writing requires the
project folder to be linked; otherwise Forge warns and keeps memory only in Forge.

20.5 New-session detection (implemented; UNVERIFIED end to end, K10)
Purpose: when an agent's chat is brand new, Forge makes sure the first prompt carries
current memory.
Flow:
1. chrome-driver.probeSession(agentId, project) sends SESSION_PROBE (4 s timeout,
   tracked as kind 'PROBE'). content-chat calls adapter.hooks.detectSession(ctx).
2. For dock providers the probe runs on dock "ready" BEFORE the ready state is
   published, so Forge already knows. For non-dock providers it runs on the agent's
   FIRST SESSION_STATE_CHANGED (which proves the content script is alive).
3. The driver pushes SESSION_INFO {tabId, newSession, supported, detail} and logs
   "[chrome-driver] session probe <provider> {...}" to the launcher terminal.
4. Forge: if newSession, add the tab to freshSessionTabs, resetChat, and reload
   PROMETHEUS.md into the store. sendPromptGuarded prepends newChatNotice()
   ("=== NEW CHAT === ... continue from the log") to the next prompt for that tab
   (not if the prompt already carries a NEW CHAT or RECOVERY block). The flag clears
   on SEND_RESULT ok.
5. Provider logic only in hooks: DeepSeek = URL equals the base URL and no assistant
   messages. Qwen = the URL equals the project's RECORDED landing URL (first probe of
   a project with no replies records it in localStorage
   "prometheus:landing-url:<project>").
Design choice: no separate priming message. Every prompt template already contains
the five memory fields, so memory arrives in the first prompt.
Known limits: detection only after connect/dock; a manual "New chat" mid-session is
not noticed (probing at send time would close this); if localStorage is unusable in
the content script the probe detail says so.

===============================================================================
21. 2026-11 REVIEW CHANGELOG (historical; Electron parts now deleted)
===============================================================================

Forge loop / memory (still in force)
- main.js: imported sendPrompt (auto-compact threw ReferenceError before); compact
  flow uses the store, waits for send, resets state on failure; failed SEND_RESULT
  stops the loop; length-limit passes the partial answer and uses sendPromptGuarded;
  export/import/clear hydrate and clean IndexedDB; deleteProject moved into state.js.
- loop.js: stopLoop clears pendingCompact; tool-failure signatures use JSON.
- prompts.js: item 13 memory checkpoints; newChatNotice(); tools omitted for memory
  templates.
- filesystem.js: folder handle per workspace; ".git" paths blocked.
- parser.js: strict header matching; announced shell files are not commands.
- prometheus-md.js: only known headers split sections; CRLF safe.
- store.js: listenKeys per binding; setMany/getMany transactions; delete/clear helpers.
- state.js: single migration write; `switching` guard; deleteProject; async starter
  seeds IndexedDB; pagehide flushes large fields.
- agent/bridge.js: terminal output capped at 3000 nodes; dead SSE handlers removed.
- ui/dom.js: toast timer fix; askUser handles native Esc (window.prompt is unusable).

Content scripts (still in force, now in agent-page/)
- content-chat: error-retry cap, throttled comparison text scan, SESSION_PROBE,
  `injecting` guard, finish() only converts a NEW reply, contenteditable-aware
  composer emptiness check, constant SETTLING reason. buildProbe is KEPT (used by the
  SETTLING auto-dump). Phase B added tall-block recovery via Copy button + AI-tab
  clipboard read.
- dom-utils: checkVisibility fast path, markdown tables, <ol> keeps its numbers,
  Monaco global read removed, realClick KEPT because provider hooks call it.
- dock-manager: loaded flag set; project-item selector comes from the adapter.

Server (still in force)
- Default-deny auth hook; /run kills the process tree after 120 s and settles once;
  /find async; CORS loopback only; /plugin/* refuses node_modules and checks the path
  boundary; no SPA fallback; `find -exec/-delete` blocked.
- tests/bridge.test.js: auth for /plugins, /api/tools, 404 and node_modules tests.

Deleted with Electron (do not re-apply): trusted-input.js, ai-preload-shim.js,
electron/main.js and its tab bar, transport.js, preload.js, build-ai-preload.js,
the Electron transport test and golden file, release/ build output.

Intentionally NOT done (need evidence first): NOISE_CLASS token matching.

===============================================================================
22. FORGE UI (CURRENT STATE)
===============================================================================
Comments in the code that say "§22 Phase N" are historical labels.

22.1 FILES
forge/index.html, css/style.css (base), css/codex.css (layout, composer, theme kit),
css/panels.css (settings, tools, drawer). Load order matters: later wins. Colors are
CSS variables; new styling uses variables. js/: main.js, core/, agent/, context/,
ui/. Themes: §22.8.

22.2 LAYOUT
#appContainer: left sidebar (projects + files) | main column. There is NO right
sidebar: #rightSidebar is the BOTTOM DRAWER inside #mainContent (§22.5). Top bar
(#topBar): left toggle, project title button (#agentTabsContainer; click = back to
the start screen), drawer toggle. Shortcuts: Ctrl+B left sidebar, Ctrl+J drawer,
Ctrl+K command palette, Ctrl+F chat search, Ctrl+L focus the message box, Ctrl+/ list.
START SCREEN (welcome mode): screen only, the last project is still loaded underneath.

22.3 HIDDEN LEGACY UI (STILL LOAD-BEARING)
#legacy-ui is display:none but remains the source of many bindings. Do not delete or
rename these ids without moving the logic first:
- Store-bound fields: project, decisions, gotchas, manifest, philosophy, task,
  constraints, currentCode, errorLog, sessionLog, aiResponse, template, projectPath;
  plus bridgeUrl, bridgeToken, promptOut, reportOutput, stepStatus radios,
  projectSelect, targetTabSelect, dockStatus, sessionStatus, transportStatus,
  treeStatus, dirStatus, bridgeStatus, pluginList, pluginCount, pluginConsole,
  loopStatus, liveTerminal/terminalOutput/terminalCommand.
- Buttons the new UI clicks: parseBtn, loopToggleBtn, loopStopBtn, testBridgeBtn,
  findPathBtn, loadTreeBtn, selectDirBtn, buildBtn, sendToChatBtn, dockBtn,
  cancelCaptureBtn, loadMdBtn, saveMdBtn, exportBtn, importFile, clearBtn, starterBtn,
  saveNow, reloadContextBtn, buildReportBtn, addProjectBtn, deleteProjectBtn, and the
  loop checkboxes (loopAutoParse, loopAutoExecute, loopRequireApproval, loopAutoReport,
  loopMaxRetries).
- #template <select> is MOVED into #templateSelectHost; #checklist, #workspaceFeed and
  #workspaceTerminal are MOVED into the drawer by ui/drawer.js (which first empties
  #rightSidebar, so those nodes must be fetched before; keep that order).
- #providerStatusText and #chatActionHost must stay in the DOM.
- #btnOpenFolder (left sidebar, rev 26) is the single folder button. #folderPanel is
  no longer created.
- window.prompt/alert replacements: askUser uses the #askDialog <dialog>.

22.4 CHAT
- One scroller #chatScroll holds #chatMessagesPanel (messages) and #chatActionHost
  (approval, questions, dock, needs-you and paste-reply cards), so cards that need the
  user appear IN the conversation. Sticks to the bottom unless scrolled up; a "jump to
  latest" button appears.
- Messages: user bubble (Edit = put the text back in the box), AI reply (short view:
  status line, SUMMARY, "Show full reply"; expanded state survives a redraw via
  openReplies; hover actions Copy, Parse, and Retry on the last reply), streaming
  bubble. EVENT ROWS: files written, patches applied, commands run and tool results
  are role:"event" entries (click a row for output; textContent only).
  User and assistant rows are deduplicated by requestId.
- Composer: [provider pill] [template] [Auto-loop chip] [Paste reply] and a round Send
  button. While a request is pending (pendingRequestId) Send becomes a red STOP button
  plus an elapsed timer. Stop = loop stop + CANCEL_CAPTURE; content-chat also presses
  the AI page's own stop control. A cancelled capture ("Cancelled by user.") is
  swallowed so no Paste-reply card opens. The provider menu lists provider names only
  (no "(connected)"/"✓" text); the dot is the connection indicator. Right-click the
  pill closes the current agent.
  Slash commands (/preview /paste /loop /stop /retry /clear /export /context /theme
  /template /fresh /help), prompt history (Up/Down on an empty box, last 50),
  per-project drafts, drop text files on the chat to add them to the next prompt only.
- Context chip (ui/context-meter.js): shows "next prompt / chat so far" and opens the
  AI context panel (per-section sizes, Full/Update badge, chat fill gauge).
- Toasts are stacked (ui/dom.js, #toastStack).
- Desktop notification/sound when Forge is not focused and the AI finished, or an
  action card appears (ui/prefs.js notify()). Prefs: text size, chat width, notify, sound.
- Loop banner (#loopBanner) above the composer while the loop is armed, with an
  "Ask me before running" checkbox mirroring #loopRequireApproval.
- Stall watchdog: measured from when the prompt went out, not from the last session
  change. On firing it ABANDONS the request (Send returns) and opens the paste card,
  leaving the loop armed so a pasted reply continues it.

22.5 DRAWER (ui/drawer.js)
Bottom panel, closed by default, Ctrl+J. Drag the top edge to resize (height saved in
prometheus-drawer-h), double-click or the maximize button for 72vh, Esc restores. Tabs:
Reply (#checklist, collapsible sections, summary chips, long sections start folded),
Activity (#workspaceFeed, filters All/Files/Patches/Commands, Clear, "Run again"),
Terminal (#workspaceTerminal with Running/Exit N status, Copy, Clear). Header buttons
Parse, Write files (disabled until the reply has files, shows a count), Apply patches,
Report results. A parse shows a count badge on Reply; a command switches to Terminal.

22.6 LEFT SIDEBAR
Project list, one "📁 Open folder…" button (#btnOpenFolder), files tree (plain text
from GET /tree, NOT clickable), footer: Command
palette, Settings, Tools & plugins. Width resizable (prometheus-ui-layout). It sits
ABOVE the theme layer (z-index) so mascots/particles never cover it.

22.7 MODALS
Settings (ui/settings.js, actions built in main.js settingsActions()): Appearance
(theme cards, text size, chat width, notifications), Connection (status pill, address,
token, Test), Auto-loop (toggles mirrored to the hidden checkboxes), AI context (§24
limits), Memory & data (load/save PROMETHEUS.md, reload context, starter,
export/import, Clear all in a danger zone). Every action shows a spinner then a green
check or red cross with the reason and time. The "Project folder" section is back in
Settings (rev 26; it existed but was missing from the nav). Its Link folder action also
sets the command path. The sidebar button picks a folder, links it, then asks the server
(/find) for its absolute path: one match sets the command path, several ask for a
number, none tells you to type it. The button shows the folder name (from the handle or
the command path).
Tools & plugins (ui/tools-modal.js): grouped by plugin (§9.5), collapsed, search,
read-only / may-change tags (a GUESS from the tool name, a label only), Run opens a
typed form (enum, boolean, number, JSON for arrays/objects; cwd filled from the project
path), result card with success/failure, timing, Copy, Add to chat (becomes an event
row), recent runs.

22.8 THEMES (forge/themes)
A theme is a FOLDER: theme.js (default export {id,label,scheme,vars,attrs,css,strings,
decorate,mount}) and optional theme.css loaded only while active. Add one: copy
_template, rename, add the id to THEME_IDS in themes/index.js (the only edit outside
the folder). Engine (index.js): applies vars and data-theme/data-msg/data-input on
<html>, loads css, runs decorate() on every chat row (inserted nodes need
data-theme-deco), mount(ctx) once (ctx.on('generating'|'send'|'reply'|'error'),
ctx.layer(el) for fixed overlays, ctx.asset(file)), data-generating on <html>, strings
override the placeholder and "Receiving reply…". _kit.js: avatars(), tags(),
particles(), mascot(). Shipped: midnight, light, terminal, aurora, ember, nord, sakura.
The old tabbarCss property and the __PROMETHEUS_THEME__ console publish were REMOVED
in rev 25 (nothing consumed them after Electron was deleted). Themes may still declare
tabbarCss; it is ignored.

22.9 PROVIDER PICKER
renderTargetTabs renders the provider list FIRST, so it is populated even when no
agent is connected. The first PING is retried at 0.3/1.2/3/6 s while no provider list
is known. Connecting a provider always makes it the active agent.

22.10 REGISTRIES (forge/js/ui/registries/panels.js, tabs.js, components.js)
Still NOT imported by anything. Decide when the first viewer is built; do not describe
as in use.

22.11 OPEN UI WORK
- (DONE rev 26) Dead functions removed.
- Clickable file tree (needs a server route that returns JSON).
- Tool calls from the loop do not create event rows.
- Theme cleanup: remaining hardcoded colors in style.css.
- Per-agent list and the surface row (§18.3 steps 5 and 7).
- The plugin console log is not surfaced in Tools & plugins.
- No automated UI tests; forge/tests.html covers parser/state only.

22.12 HARD REQUIREMENTS AND TRAPS (still binding)
1. AI output is untrusted: DOMPurify for markdown, textContent for everything else
   (file names, commands, tool results, theme strings, event rows). Never innerHTML AI
   text.
2. Escape hatch: the AI page is a real Chrome tab; the user can click it in the tab
   strip. §19.2 forbids focus stealing.
3. Hidden tabs must keep working (§28.3). Streaming progress stays throttled (1/s).
4. Provider facts stay in providers/<name>/ (§2C). The chat UI must not know
   Qwen/DeepSeek details.
5. The loop must keep working: approval gate, questions card, paste-reply card live in
   #chatActionHost inside #chatScroll. loop.js showApprovalGate inserts there.
6. Before editing a UI file, ask for its current contents.

===============================================================================
23. TRUSTED INPUT, IDENTITY AND DETECTION POSTURE (rewritten for Chrome, rev 25)
===============================================================================

23.1 HOW IT WORKS (verified from source)
- extension/background.js attaches chrome.debugger ('1.3') per AI tab in
  ensureAttached(), lazily, and tracks attached tab ids. onDetach clears the set and
  logs the reason. hardenTab() then applies, each in its own try/catch:
    chrome.tabs.update(tabId, {autoDiscardable:false})
    Emulation.setFocusEmulationEnabled {enabled:true}
    Page.enable
    Page.setWebLifecycleState {state:'active'}
  Domains used: Input.*, Emulation.*, Page.enable + Page.setWebLifecycleState.
  Runtime / Debugger / Console are NEVER enabled on AI tabs — sites can detect those.
  (Dev surfaces §31 do enable them, on localhost only, behind the browser-control rails.)
- Path for input: agent-page/dom-utils trusted() ->
  chrome.runtime.sendMessage({action:'TRUSTED_INPUT', op, ...}) ->
  extension/background.js trustedInput(tabId, op) -> CDP. Ops:
    click {x,y}  -> Input.dispatchMouseEvent mousePressed + mouseReleased
    type {text}  -> Input.insertText
    key  {key}   -> Input.dispatchKeyEvent rawKeyDown + keyUp (Enter is the used one)
    paste {text} -> writeClipboard(text) then Ctrl+V (rawKeyDown/keyUp, modifiers:2)
  writeClipboard tries navigator.clipboard.writeText in the service worker and falls
  back to the offscreen document (extension/offscreen/, reason 'BLOBS'), so no tab
  needs focus.
- dom-utils gates: HAS_CDP is true whenever chrome.runtime.sendMessage exists (it does
  in the extension). clickTrusted logs "click target OK/MISSED", runs
  waitMainThreadIdle(2500), re-measures the rect, and sends a deadline of
  Date.now()+2500 with a page-side timeout of 4500 so a late click cannot land on the
  stop button that replaces send. typeTrusted/pressKeyTrusted fall back to synthetic
  events with a logged warning. pasteTrusted falls back to pasteViaClipboard
  (execCommand copy+paste) if the CDP op fails.
- Prompt injection order (content-chat injectPrompt): clear leftover chips -> select
  composer content -> pasteTrusted -> accept only if the text is in the box OR the
  provider's chip is visible AND send is enabled -> else trusted typing -> else
  synthetic typing. Per-page-session kill switches pasteOff / trustedTypingOff, and
  per-provider noPaste / noTrustedTyping.
- Identity: NONE is spoofed. Real Chrome supplies a genuine UA, client hints, plugins
  and codecs. This is the main reason Electron was abandoned.

23.2 DETECTION POSTURE (assessment, UNVERIFIED against real detectors)
Helps: genuine Chrome fingerprint and network stack; no webdriver flag; no
Runtime/Console domain; trusted paste that produces DeepSeek's attachment chip;
trusted clicks and Enter; the content script lives in the isolated world.
Hurts / unknown:
1. The extension click is a direct press+release at the target centre — no curved
   path, no jitter (the Electron version had one). Trusted but mechanically regular.
2. The debugger is attached to every AI tab. Input-only CDP is hard to detect, but it
   is not proven invisible. --silent-debugger-extension-api hides the infobar from the
   USER, not from the page.
3. Server-side behaviour (identical large prompts, regular cadence, no other page
   activity) cannot be fixed client-side.
4. Account / IP / terms layer is outside our control.
Rule: do not add more stealth without evidence of an actual block (§2F).

23.3 PASTE FINDINGS (measured, rev 24)
- document.execCommand('paste') from a content script produces a TRUSTED paste event
  (isTrusted=true). Verified with a bare probe extension.
- DeepSeek's attachment chip is CONTENT-based, not trust-based: a single-line run of
  1500 chars stayed plain text; a realistic multi-line 2000-char prompt became a chip
  (composer length 0, text lives in the chip). Both were trusted.
- Clipboard paste needs the tab focused; CDP Ctrl+V does not. That is why the Chrome
  driver uses CDP for paste and keeps execCommand only as a fallback.

===============================================================================
24. PROMPT PIPELINE, CODE INTELLIGENCE
===============================================================================

24.1 WEAKNESSES FOUND IN THE OLD PROMPT
No code awareness (raw tree, whole-file read_files up to 12 files / 300k chars); rules,
memory and the full tool schemas re-sent every turn; session log up to 60k chars
re-sent and every report stored twice in one prompt; tool and command output
unbounded; generated tree written into the manifest and PROMETHEUS.md; no search,
range reads or diagnostics; the context meter counted raw fields, not what is sent.

24.2 FILES
forge/js/core/prompts.js is a THIN FACADE (buildPrompt = context buildContextPrompt,
populateTemplateSelect, newChatNotice). The work is in forge/js/context/:
- index.js     assemble(): sections -> hash -> unchanged/deferred/sent -> fitToBudget
               -> text. Exports buildContextPrompt, commitPrompt, previewContext
               (no side effects), getLastReport, initContext, resetChat, noteReply,
               forceFullNext.
- sections.js  registerSection({id, build|field|text, title, cadence 'change'|'always',
               priority (higher = trimmed first, 1 = never), maxTokens, minTokens,
               trim, minGap, reminder, deferNote}).
- templates.js registerTemplate({id, label, sections, fullContext}). Built-in ids:
               agent_start, agent_report, agent_reload, compact, agent_intake,
               universal, feature, bug, review, re_function. A plugin template
               registered through CockpitAPI.registerTemplate still wins.
- budget.js    pure: estimateTokens (chars/3.8), trimText, clipOutput, clipToolResult,
               clipLogEntry, fitToBudget.
- log.js       pure: logDelta, dropLatestIfDup, reportBody.
- chat-state.js per-agent record of what the chat already has (hashes, sent count, log
               snapshot, forceFull).
- retrieval.js talks to code-intel: tool cache, repoMap, prepareToolArgs, readFileSpec,
               runDiagnostics, touchFile.
- settings.js  limits, localStorage prometheus-context. Defaults: delta true,
               refreshEvery 8, promptBudget 24000, mapBudget 1800, logBudget 3000,
               toolResultTokens 4500, outputLines 120, readTotalChars 48000,
               readFileLines 300, chatWindow 64000, diagnostics true, hiddenTools
               (native read/list/search tools).
To add context: registerSection(...) and put its id in a template. To add a template:
registerTemplate(...).

24.3 WHEN A FULL CONTEXT IS SENT
Full when: template.fullContext (compact, agent_reload, agent_intake); first prompt of
a chat; chat reset; user asked (/fresh or the meter button); every refreshEvery
prompts; delta switched off. Otherwise unchanged cadence:'change' sections become one
line "[Not repeated (unchanged, already in this chat): ...]" plus short reminders for
rules/output. The chat "remembers" a prompt only after SEND_RESULT ok (commitPrompt),
so a failed send does not hide sections. chat-state is keyed by the selected agent id
and RESETS on: SESSION_INFO newSession, project switch, length-limit recovery (which
also rebuilds lastSentPrompt as FULL). Known gap: a manual "New chat" in the AI page is
not noticed (§20.5); use /fresh.

24.4 CODE INTELLIGENCE PLUGIN (plugins/code-intel, server side, restart needed)
Tools: repo_map (ranked by import in-degree, task words, recently touched files;
incremental index by mtime), search_code (string/regex, glob, context), find_symbol
(definitions + first 15 uses), read_code (range, one symbol, or outline for files over
maxLines), check_syntax (JS via node --check, JSON, python3 ast, bash -n; never runs
code). All annotated readOnlyHint. Symbols are REGEX based ("ctags-lite", not an AST):
lib/languages.js is the single place to add languages or replace the engine with
tree-sitter. Secrets are never mapped, searched, read or checked (.env, keys, .git,
credentials) and .gitignore is respected. prepareToolArgs forces cwd to the project
root for tools that take one and resolves relative path/source/destination against the
project root for tools that do not. read_files accepts "path", "path:120-220",
"path#function". Not done: embeddings/RAG, a real LSP.
NOTE: check_syntax used ELECTRON_RUN_AS_NODE to run node --check. With Electron gone,
verify it now uses a plain `node` binary; UNVERIFIED (§17.5 housekeeping).

24.5 LOOP AND REPORT CHANGES
loop.js: command output clipped (outputLines), tool results clipped (toolResultTokens),
the session log stores a short version of each report while the prompt carries the full
one once, files just written are syntax-checked and the result goes into the report,
tool args pass through prepareToolArgs. prometheus-md.js: stripGenerated() removes the
generated tree block from the manifest in prompts and PROMETHEUS.md. agent/bridge.js:
setFileReader hook, limits from context settings. Settings -> AI context edits the
limits. forge/tests.html gained 4 pure-logic tests (expected 22; 23 with the optional
"// FILE:" test). UNVERIFIED whether those were applied and run.

===============================================================================
25. BAN FINDINGS AND PASTE WORK
===============================================================================

25.1 FACTS
- DeepSeek suspended the first account twice. Message: "Due to violation of user
  policies, your account has been suspended until November 14, 2026 00:28." The user
  had sent only 3 prompts in total and was logged out on the very first one. So the
  "volume and cadence" theory was WRONG for this account.
- A new DeepSeek account used MANUALLY in real Chrome (log in, paste the big prompts,
  send) was not flagged. So account, home IP and prompt content are cleared. What
  differed was how the app looked or behaved.
- DeepSeek turns a long multi-line paste into an ATTACHMENT CHIP (file icon, a name
  like "STATUS READY.txt", a "Paste original" button, a close "x"). It answers
  normally to a chip. Qwen has no chip. The old app inserted the prompt straight into
  the box (CDP insertText or a value setter): a human cannot do that. Strongest
  suspect, NOT proven.
- Other tells that existed in Electron: no window.chrome, no plugins, no proprietary
  codecs, UA override claiming Chrome brands. All gone with real Chrome.
- Rejected approaches: ScrapingBee (paid scraper, needs the account's cookies),
  AgentQL (Playwright on top), ds2api-style headless bridges (headless is easier to
  detect), anti-detect browsers and Browserbase (paid, multi-account, datacenter IPs,
  rotating fingerprints suit anonymous scraping, not one persistent account).
  Camoufox: last resort only.
- The "pacing / hourly cap" loop edits proposed 2026-11-07 were NOT applied (the
  premise "ran all day" was wrong). Do not re-propose them as a ban fix.

25.2 PASTE-FIRST (implemented in the Chrome driver, verified on Qwen)
- background.js writeClipboard: service-worker navigator.clipboard.writeText, falling
  back to extension/offscreen/ (reason 'BLOBS'). Then CDP Ctrl+V produces a genuine
  trusted paste in a BACKGROUND tab.
- content-chat injectPrompt: select the composer content, pasteTrusted, accept only if
  the text is in the box OR the provider's chip is visible AND send is enabled;
  otherwise set pasteOff for the page session and fall back to trusted typing, then
  synthetic typing. Chip mode: "sent" means the chip is GONE (cleared() checks
  chipPresent). clearChips() removes leftover chips before pasting.
- Per-provider data in providers/<id>/adapter.js: paste: { attachmentText: regex on the
  chip's button text, attachmentSelectors?, chipRoot, removeIconPath }.
  DeepSeek: attachmentText /paste original/i, chipRoot '.ds-animated-size-item',
  removeIconPath 'M10.6074 4.40278'. Qwen: no paste key.
  Log lines: "Prompt PASTED (trusted) in N ms (... chars, chip=true|false)",
  "Paste did not land".
- Known gaps: the system clipboard is briefly overwritten; a failed send can leave a
  chip (clearChips handles it, UNVERIFIED); if DeepSeek is shown in another language
  the attachmentText regex must change.

25.3 QWEN CREATE-PROJECT BUG (FIXED, user confirmed)
Cause: the Forge project was named "new project" and Qwen's create button is also a
.project-item whose text is "New Project". findProjectItem matched the button, so the
dock kept clicking it; the click behind the opened modal closed it. Fix:
providers/qwen/adapter.js dock.project.createRow =
'.project-item:has([*|href="#qwpcicon-add"])' (the create row is recognised by its
icon); dock-manager.js isCreateRow() skips it in findProjectItem/isProjectSelected and
uses it as the create trigger. Also fixed: D.clickTrusted was not exported (dock now
uses D.realClick) and D.typeTrusted was called with the wrong arguments (it takes only
the text and types into the FOCUSED field; the dock now clicks and focuses the input
first and verifies the value). Confirm-button regex /^(create(\s*project)?|confirm|ok)$/i.
Qwen's name input is .pnn-edit__input; the confirm button starts disabled.

===============================================================================
26. UI CHANGES AFTER THE REDESIGN (status notes)
===============================================================================
Verified working unless marked UNVERIFIED. Forge-only (Ctrl+R).
- Scroll-down button positioned with left:calc(50% - 17px), no transform, so the global
  button:active transform cannot push it away from the cursor.
- Approval/question cards scroll the chat to the bottom (MutationObserver on
  #chatActionHost).
- The drawer does not open by itself on a parse; the Reply tab shows a count badge.
- "Build prompt" button removed from index.html. /build and the palette entry became
  /preview (previewPrompt() shows the prompt card). /fresh sends the full context next.
- "Ask me before running" checkbox on the approval card and in the loop banner.
- Project folder controls: rev 26 reversed this. One "Open folder…" sidebar button;
  the full controls are in Settings → Project folder.
- needsYouCard (session needs_input), dockCard (dock failed, Retry sync), stall watchdog
  (now abandons the request, §22.4).
- parser.js FILE_HINT_RE accepts a leading "//" ("// FILE: x" before a fence), which had
  produced "code-1.c / generic fallback name" and an unwritten file.
- retrieval.prepareToolArgs resolves relative paths for filesystem tools; the tools
  section tells the AI not to use built-in function calling.
- Provider menu shows names only; the dot is the connection indicator.
- UNVERIFIED: dropping text files on the chat in Chrome.

===============================================================================
27. MIGRATION DECISION (2026-11-08) — DONE, kept for the evidence
===============================================================================

History: extension + bridge (Chrome throttled the AI tab) -> Electron (throttling
solved, but exposed to bot detection) -> real Chrome launched by us with anti-throttle
flags plus an extension. The last step is now the only implementation.

27.1 THROTTLE EVIDENCE (user, real Chrome on Arch, own measurements)
- With the flags, page left covered for hours: 86,108 ticks of a 100 ms timer, 2 late.
- Without the flags: 253 ticks, 76 late (about 30%).
Flags are command-line switches, not chrome://flags entries. Memory Saver must also be
off for the profile.

27.2 WHAT WAS BUILT (see §28 for the current shape)
A Node launcher starts the server and Chrome with the flags and opens Forge; the
extension's content scripts are the same generic scripts Electron used; a background
service worker talks to the server over a loopback WebSocket; the agent registry moved
into the server. Forge's UI, themes, drawer, composer, settings, loop, parser, context
pipeline, code-intel, MCP tools and memory all work unchanged.

27.3 RISKS — RESOLVED
1. "Extensions cannot create isTrusted:true events": resolved. execCommand('paste')
   yields a trusted paste, and CDP Input yields trusted clicks/keys in a background
   tab (§23.3).
2. "Branded Chrome ignores --load-extension": confirmed. Load unpacked once by hand in
   the dedicated profile.
3. "MV3 workers can be stopped": mitigated. An open WebSocket plus a 30 s alarm plus
   the diagnostics port keep it alive; reconnect is automatic.
4. "Wayland cannot raise another window": accepted. Nothing needs to raise a window;
   the AI tab stays in the background.
5. Fingerprint: genuine Chrome now. Account/IP/terms remain outside our control.

27.4 STILL OPEN FROM THE ORIGINAL PLAN
- An API driver (no browser at all: DeepSeek API, Google AI Studio, OpenRouter free
  models). Limits and prices UNVERIFIED. This is the cleanest ban-proof path for
  DeepSeek and is still not built.
- Android: Chrome for Android has no extensions, so no automation there. The realistic
  version is Forge as a remote control over LAN/Tailscale to the desktop server, which
  needs real authentication first.

===============================================================================
28. THE CHROME DRIVER (authoritative, rev 25)
===============================================================================

28.1 COMPONENTS

server/server.js
- Fastify on 127.0.0.1:4321. Serves forge/ statically, /run /read /write /tree /find /info,
  /plugins /plugin/*, /api/tools /api/tools/:name/execute, SSE /events, /health.
- After listen, creates the /agent-ws WebSocket hub: two pools (extSockets,
  forgeSockets). Extension upgrades are accepted from chrome-extension:// origins;
  Forge/probe upgrades must carry ?token=<TOKEN>. Extension messages go to
  driver.handleExt; Forge messages go to driver.handleForge and the returned replies
  are sent back on that socket; driver.pushToForge broadcasts to all Forge sockets.

server/chrome-driver.js
- Agent registry: agents Map (agent id -> {id, providerId, label, url, tabId, session,
  dock, probed}), tabToAgent Map (Chrome tab id -> agent), selected agent id.
- handleForge: PING, SELECT_TARGET, CONNECT_PROVIDER, CLOSE_AGENT, SEND_PROMPT,
  CANCEL_CAPTURE, NEW_CHAT, DOCK_ENSURE, DOCK_ENSURE_AND_SYNC.
- handleExt: EXT_HELLO (reconcile: drop agents whose tab is gone), TAB_OPENED,
  TAB_OPEN_FAILED, TAB_CLOSED, CMD_RESULT, SESSION_STATE_CHANGED, RESPONSE_PROGRESS,
  RESPONSE_SCRAPED, DOCK_PROGRESS, DOCK_HELLO.
- COMMAND TRACKING: every command gets a requestId and a kind (SEND, NEWCHAT, CANCEL,
  DOCK, PROBE) with a timer (20 s; PROBE 4 s). On timeout it pushes the matching
  failure result and, for DOCK, sets the dock failed. CMD_RESULT is routed ONLY by a
  tracked entry — an unknown or late answer is IGNORED. This is what stopped dock
  syncs and cancels from appearing as phantom prompt sends.
- CONNECT_PROVIDER requires hasExt(); if no extension socket is connected it returns
  an explicit error instead of creating a phantom agent. It closes other agents
  (closeAll) so only one provider is connected — relax this for swarm (§18.3).
  A second CONNECT_PROVIDER for the same provider within 15 s of creation reuses the
  still-opening agent (createdAt), so a double click no longer leaves an orphan tab.
- probeSession sends SESSION_PROBE and pushes SESSION_INFO. For dock providers it runs
  on dock ready BEFORE publishing ready; for others on the first SESSION_STATE_CHANGED.

extension/background.js
- WS client to /agent-ws with automatic reconnect; EXT_HELLO reports existing AI tabs.
- Tab management: OPEN_TAB (reuses an existing tab for the same host, else
  chrome.tabs.create({active:false})), CLOSE_TAB, TAB_OPENED/TAB_OPEN_FAILED,
  chrome.tabs.onRemoved -> TAB_CLOSED, chrome.tabs.onUpdated -> harden on load.
- Command relay: INJECT_PROMPT, CANCEL_CAPTURE, NEW_CHAT, SESSION_PROBE, DOCK_SETUP ->
  chrome.tabs.sendMessage, answer wrapped as CMD_RESULT with the same requestId.
- CDP trusted input (§23.1) and tab hardening.
- Capture driver: a `capturing` Set of tab ids; while non-empty, a service-worker
  interval sends PROMETHEUS_TICK every CFG.tickMs (default 400 ms) and records the
  round-trip time. This is unthrottled because it is not a page timer.
- Diagnostics: collects DIAG_REPORT snapshots, serves a 'prometheus-diag' port with
  DIAG_GET / DIAG_SET / DIAG_HARDEN / DIAG_RESET / DIAG_FOCUS_TAB / DIAG_CLOSE_TAB /
  DIAG_OPEN_PROVIDER / DIAG_REATTACH, broadcasts a snapshot every 700 ms, keeps a
  bounded event log, persists config in chrome.storage.local ('diagCfg').
- Keepalive: chrome.alarms 'prometheus-keepalive' every 30 s reconnects the socket and
  re-hardens AI tabs; onStartup/onInstalled also connect.
- Toolbar icon opens the diagnostics page.

extension/ai-bundle.js (GENERATED)
- Built by scripts/build-extension.js from providers/*/adapter.js + dom-hooks.js
  (each in its own IIFE, syntax-checked) then agent-page/dom-utils.js,
  content-chat.js, dock-manager.js, wrapped in __prometheusRunContent() and run on
  DOMContentLoaded (or immediately if the document is already parsed).
- No Electron shim: chrome.runtime is the real API.

agent-page/content-chat.js
- The capture state machine: IDLE, SENDING, AWAITING, STREAMING, SETTLING,
  NEEDS_INPUT, COMPLETE, FAILED, LENGTH_LIMIT. POLL_MS 400, SETTLE_MS 3000,
  MIN_TURN_MS 1500, AWAIT_FIRST_MS 60000, MAX_WAIT_MS 15 min, HEARTBEAT_MS 10000.
- Exposes globalThis.__prometheusTick() — the single entry point three drivers call:
  the service-worker PROMETHEUS_TICK message, the in-page worker clock, and the page's
  own interval (which Chrome may clamp). Whichever fires first advances capture.
- finish() only converts a NEW reply, logs "FENCE-LOSS evidence" when a machine block
  arrives without fences, and auto-dumps buildProbe() when SETTLING has no text.
- Phase B (rev 28): tall-block recovery via Copy button + AI-tab clipboard read runs
  during SETTLING. finish() remains strictly synchronous.

28.2 STARTUP AND FLOWS

Startup:
1. node scripts/launch-chrome.js rebuilds extension/ai-bundle.js and prints its size.
2. It spawns server/server.js and waits for /health (60 tries, 300 ms apart).
3. It spawns google-chrome-stable with the flags and opens http://127.0.0.1:4321/.
4. The extension (loaded unpacked once) connects to /agent-ws and sends EXT_HELLO.
5. If Chrome exits within 4 s the launcher prints the "already running / flags not
   applied" warning and stops the server.

Connecting a provider:
Forge CONNECT_PROVIDER -> driver creates the agent, selects it, sends OPEN_TAB ->
background opens/reuses the tab, hardens it, replies TAB_OPENED -> driver records the
tab id, publishes DOCK_STATE 'none' for dock providers, pushes TARGET_CHANGED ->
Forge shows the provider and arms auto-dock. The agent's first SESSION_STATE_CHANGED
proves the content script is alive and triggers the dock (and, for non-dock providers,
the session probe).

Sending a prompt:
Forge SEND_PROMPT (requestId) -> driver tracks kind SEND and forwards INJECT_PROMPT ->
background hardens the tab, marks it capturing, starts the tick loop, forwards to the
content script -> content-chat pastes (trusted) and clicks send -> CMD_RESULT becomes
SEND_RESULT -> Forge records the user row and commits the prompt context ->
RESPONSE_PROGRESS streams into the chat -> RESPONSE_SCRAPED becomes RECEIVE_RESPONSE
-> Forge records the assistant row, parses, and the loop continues if armed.

28.3 THROTTLING — SOLVED, THREE LAYERS

Layer 1: Chrome flags (scripts/launch-chrome.js)
  --user-data-dir=~/.prometheus-chrome
  --disable-renderer-backgrounding
  --disable-background-timer-throttling
  --disable-backgrounding-occluded-windows
  --disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,
    TabHoverCards,TabHoverCardImages,ProactiveTabFreezeAndTabDiscard
  --disable-background-media-suspend
  --silent-debugger-extension-api
  --no-first-run --no-default-browser-check
Also turn Memory Saver off in chrome://settings/performance for this profile.

Layer 2: CDP tab hardening (background.js hardenTab, re-asserted every CFG.hardenSec)
  autoDiscardable:false, focus emulation, Page.setWebLifecycleState 'active'.

Layer 3: Unthrottled tick sources
  A dedicated Web Worker (extension/diagnostics/diag-worker.js) ticks inside the AI
  page and calls __prometheusTick(). Worker timers are not subject to the page's
  background-tab clamping. Independently, the service worker sends PROMETHEUS_TICK.

MEASURED EVIDENCE (diagnostics dashboard, foreground baseline):
  Page timer p95 502 ms against a 500 ms target, 0% late, worst gap 595 ms.
  Worker clock 400 ms average over 1101 beats.
  rAF 15 fps, setTimeout(0) 4 ms, MessageChannel RTT 0 ms.
Interpretation: rAF/FPS dropping to 0–15 in a background tab is NORMAL and irrelevant —
capture never uses rAF. What matters is the page-timer interval versus the worker
clock. If the page timer spikes but the worker clock stays flat, capture is still
driven. If BOTH spike, Chrome is suspending the worker too: enable Audio keep-awake.
The probe and worker also keep the page busy enough that Chrome does not treat it as
idle, which is why the throttling symptom disappeared once diagnostics was installed —
it runs whether or not the dashboard is open.

28.4 DIAGNOSTICS DASHBOARD (extension/diagnostics/)
Open with the extension toolbar icon. (Ctrl+Shift+D is reserved by Chrome and does not
work — §10 P3.)
Shows: bridge/driver/tab-count/uptime chips; a verdict card; one card per AI tab with
provider, URL, visibility, focus, window state, CDP status, capture state, page-timer
metrics, worker-clock metrics, extension tick RTT, rAF fps, audio state; three
sparklines (page timer, extension RTT, worker clock) with an expected-interval dashed
line; and a filterable tab-life event log.
Controls: probe interval, capture tick, re-harden interval, chart smoothing, sample
window, tab filter; toggles for worker clock, audio keep-awake, focus emulation,
lifecycle active, block discard, probes running; buttons Harden all, Export JSON,
Copy report, Reset statistics, Clear event log.
Audio keep-awake plays a 19 kHz tone at low gain so Chrome counts the tab as audible
and exempts it from throttling. It adds a speaker icon. Off by default.

28.5 BUGS FOUND AND FIXED IN THIS DRIVER (all user-verified)
1. Provider selection did not switch: CONNECT_PROVIDER only set the target when none
   existed. It now always selects the connected/reused agent.
2. Phantom "connected" labels: the menu labelled every known agent. Names only now;
   the dot is the indicator.
3. Service worker registration failed (status 15): chrome.tabs.onDiscarded does not
   exist and threw at evaluation. Removed; discard is seen via onUpdated. Offscreen
   reason 'CLIPBOARD' is invalid; 'BLOBS' is used.
4. Duplicate chat messages: multiple Forge sockets, plus CMD_RESULT defaulting to
   'SEND'. Single socket with teardown; kind-based routing; requestId dedupe in Forge.
5. No command timeout: added (20 s, PROBE 4 s) with explicit failure results.
6. Session probe missing: added, with the Electron ordering preserved.
7. Docking race: auto-dock now triggers on the agent's first SESSION_STATE_CHANGED,
   and the trigger runs BEFORE the unrelated selected-tab guard.
8. Stall watchdog fired instantly: it now measures from watchPendingAt /
   watchLastProgress, not lastSessionChange.
9. Send stuck as Stop after the watchdog card: abandonPendingRequest() clears the
   pending request and the streaming bubble; the loop stays armed.
10. Loop never ended after the memory update: the compact turn is terminal.
Remaining: the FIRST dock attempt can still fail with "Could not open sidebar" while
the page settles; the retry succeeds (§10 P3).

28.6 FILE OWNERSHIP (quick map)
server/server.js            HTTP + SSE + WS hub + plugin host
server/chrome-driver.js     agent registry, request contract, timeouts, probe
server/providers.js         provider metadata loader
extension/manifest.json     permissions, hosts, content scripts, commands
extension/background.js     service worker: everything in §28.1
extension/offscreen/*       clipboard without focus
extension/diagnostics/*     dashboard, probe, worker clock
agent-page/content-chat.js  capture state machine, injection, __prometheusTick
agent-page/dom-utils.js     DOM helpers, markdown, trusted/synthetic input
agent-page/dock-manager.js  project docking
providers/<id>/*            all site-specific facts
forge/js/agent/ws-transport.js  the live Forge transport
scripts/build-extension.js  bundle builder
scripts/launch-chrome.js    one-command launcher
scripts/ws-probe.js         end-to-end WS test

===============================================================================
29. RESTRUCTURE LOG (2026-11-15)
===============================================================================

29.1 WHAT MOVED
  electron/ai-page/{content-chat,dom-utils,dock-manager}.js  ->  agent-page/
  electron/providers.js                                     ->  server/providers.js
  electron/build-ai-preload.js (buildExtensionBundle only)   ->  scripts/build-extension.js
  bridge-server/                                            ->  server/
  bridge-server/bridge.js                                   ->  server/server.js
  chrome-extension/                                         ->  extension/
  extension/offscreen.{html,js}                             ->  extension/offscreen/
  extension/diagnostics.{html,css,js}, diag-probe.js,
    diag-worker.js                                          ->  extension/diagnostics/

29.2 WHAT WAS DELETED
  electron/ entirely: main.js, preload.js, transport.js, tabbar.html,
    tabbar-preload.js, trusted-input.js, ai-preload-shim.js,
    ai-preload.generated.js, build-ai-preload.js
  chrome-paste-probe/   (one-off experiment; findings recorded in §23.3)
  release/              (Electron build output)
  tests/transport.test.js and tests/transport.golden.json (tested Electron transport)
  Root package.json: main, electron:dev, test:transport, electron + electron-builder
    devDependencies. Lockfiles regenerated with npm install / npm prune.
  forge/themes/index.js: PALETTE_KEYS, publishPalette() and its call — nothing read
    the __PROMETHEUS_THEME__ console line after Electron was deleted.

29.3 PATH RULES THAT MADE THIS SAFE (remember these)
- chrome.runtime.getURL() resolves from the EXTENSION ROOT, not the script's folder.
  A moved asset needs its full folder prefix (diag-probe.js asks for
  'diagnostics/diag-worker.js' even though it lives in that same folder).
- HTML src/href resolve from the HTML FILE. Files that move together keep their
  relative references (diagnostics.html -> diagnostics.css/.js, offscreen.html ->
  offscreen.js needed no edit).
- manifest content_scripts.js and web_accessible_resources are extension-root
  relative, so both needed the diagnostics/ prefix. The worker MUST stay
  web-accessible or the unthrottled clock dies.
- path.join(__dirname, '..', X) is invariant under a folder rename at the same depth,
  which is why server/plugin-loader.js, plugin-registry.js and providers.js needed no
  path edits when bridge-server/ became server/.
- The chrome-extension:// origin check in server/server.js is FUNCTIONAL, not a
  comment. Comment sweeps must not touch it.

29.4 ORDER THAT WAS USED (repeat it for future moves)
  1. Commit. 2. Move the load-bearing shared code out first and update every
  reference. 3. Verify the app still works. 4. Only then delete the old shell.
  5. Rename folders. 6. Group internals. 7. Sweep stale comments. 8. Rebuild and
  re-verify. Doing the deletion first would have broken the working driver.

29.5 VERIFICATION AFTER THE RESTRUCTURE (user-confirmed)
  node scripts/build-extension.js       -> wrote extension/ai-bundle.js
  node scripts/check-forge-imports.js   -> OK, every import resolves
  node scripts/launch-chrome.js         -> server banner + agent WebSocket hub
  extension reloaded from extension/    -> no service worker error
  diagnostics page opens from the toolbar icon, styled, live charts
  worker clock beats increase; trusted paste logs "Prompt PASTED (trusted)"
  connect -> auto-dock ready -> send -> stream -> capture all work
  Settings, Tools & plugins, drawer, themes all work

===============================================================================
30. REV 26 CHANGELOG (2026-11-20)
===============================================================================
30.1-30.3 ran in the app and were confirmed by the user. 30.4: AI file writes
through the bridge are confirmed (after a fresh Chrome launch, with no Open folder
click). The memory save and 30.5 are applied but still UNVERIFIED (§30.6).

30.1 SCREEN-REDRAWING (TUI) PROGRAMS (cmatrix, htop...)
- server/server.js: INTERACTIVE_MS 400, INTERACTIVE_BYTES 2048, CSI ratio 0.35. On
  detection the live relay is cut (relayCut), then SIGINT, then SIGKILL after 250 ms.
  RELAY_MAX is 65536.
- Output is discarded only when WE stopped the program, or when it exited cleanly
  (code 0) with >= 8 KB of output and >= 50% escape codes. Before, any run at 20%
  escape codes lost all output, which could hide a real failure.
- The result carries interactive:true and a brief (<= 400 chars) written for the AI:
  "COMMAND: x / This is a full-screen/animated terminal program; it started fine and
  was stopped automatically after Ns. Its output is screen-control codes, so none is
  shown. This is NOT an error: do not retry it. Treat the step as done, or ask the
  user to check it visually."
- command_complete broadcasts code 0 for those and -1 instead of null (the drawer's
  terminal status needs a number).
- loop.js counts an interactive result as ok and reports only the brief.
  buildAndSendReport caps any report at 12000 chars (3000 head + 9000 tail). The chat
  event row shows "stopped automatically". bridge.js appendToTerminal strips ANSI
  codes, and the manual Run path keeps up to 400 chars of the brief.

30.2 BUG SWEEP
- parser.js: per-command (expect)/(verify) (§6); agent-state parse failures log at
  debug level (half-streamed text is normal).
- composer.js: a no-argument slash command matches only when nothing follows it.
- dom.js askUser: Esc on a dialog button resolves null; a second call closes an open
  dialog first.
- state.js: no extra empty "Default" project when the saved current-project pointer
  is invalid.
- filesystem.js: applyPatch refuses an empty FIND; renameDirHandle keeps the linked
  folder when a project is renamed (main.js calls it).
- bridge.js: checkBridgeConnection(quiet, force) caches a success for 15 s ("Test
  bridge" forces a real check). 'bridge-authenticated' fires only on the first success.
- main.js CockpitAPI.runCommand refuses to run with no project path (the server would
  fall back to its own folder).
- server: socket 'error' listener, stdin closed on /run, /find accepts a full path.
- chrome-driver.js: double-click provider fix (§28.1).

30.3 FOLDER FLOW
- See §22.6 and §22.7. #btnNewProject uses the same colour pair as the send button, so
  it is visible in every theme (codex.css).

30.4 FILE ACCESS THROUGH THE BRIDGE (file writes VERIFIED; PROMETHEUS.md save and
     reads UNVERIFIED)
- server POST /write (§5H). filesystem.js tries bridgeWrite/bridgeRead first when a
  command path and a token exist; the folder handle is the fallback when the bridge is
  unreachable. ensureProjectDir returns true when the bridge path is usable.
  hasProjectFiles() replaces getProjectDirHandle() in savePrometheusMd and
  loadPrometheusMd. loop.js failure text now says "No project folder is set. Ask the
  user to pick the project folder".
- A stored AI memory may still contain an old gotcha saying patches fail with "No
  folder permission". Remove it at the next memory update.

30.5 CAPTURE
- agent-page/content-chat.js repairFences(): when the last open block's braces balance,
  the closing fence is added. Used once the text has been stable for 2x SETTLE_MS with
  nothing generating, and in finish().
- main.js: the stall watchdog's paste card is pre-filled with the last streamed text
  (watchLastText).

30.6 TO VERIFY NEXT
- Restart the launcher, rebuild and reload the extension, Ctrl+R in Forge.
- DONE: AI file writes after a Chrome restart without clicking Open folder.
- Still to check: a memory save (PROMETHEUS.md) after a Chrome restart; a patch
  applied; a reply that ends without a closing fence; renaming a project keeps its
  folder. (cmatrix through the loop was verified in §30.1.)

===============================================================================
31. BROWSER CONTROL PLANE AND THE WEB-DEV PLUGIN
===============================================================================
Goal: let the AI open, inspect and test web apps on localhost (later: act, debug, and
show them live inside Forge). Phase 0 and Phase 1 are built. The master plan (phases
1.5 glow overlay, 2 act, 3 debugger, 4 in-Forge viewer) lives with the plan document.

31.1 OWNERSHIP RULE (permanent)
Anything outside plugins/web-dev/ must be generic and useful to ANY plugin. Core knows
no plugin names. Test: this grep prints nothing:
  grep -rniE "web-dev|web_dev|webdev|fixture" server extension forge scripts agent-page
  providers --include=*.js --include=*.json --include=*.html --exclude=ai-bundle.js
Deleting plugins/web-dev/ and restarting leaves the app unchanged (deletion test passed
in phase 0).

31.2 CORE PIECES
- server/plugin-registry.js: registerService(name, api) / getService(name). Plugins
  resolve services at tool-call time (initializePlugins runs before the driver exists).
- server/browser-control.js (service name 'browser-control'): checkUrl, listTabs, open,
  attach, send, detach, close, present, subscribe, onSurfaceClosed, listSurfaces,
  handleExt. Own pending map with timeouts (default 10 s, max 30 s): a CDP reply can
  never become a phantom SEND_RESULT. CDP_* messages go ONLY to it; server.js routes
  them before driver.handleExt.
- extension/background.js "generic browser control" section: devSurfaces / devOpened
  sets, batched CDP_EVENT (200 ms / 50 events, drop-oldest with a counter), cleanup on
  tab removal and debugger detach, cdpHello() on reconnect. Dev tabs never get AI
  hardening. Reuses ensureAttached.
- manifest.json needed no change.

31.3 SAFETY RAILS (enforced in core, both sides)
- Default-deny allowlist: http:// on localhost, 127.0.0.1, [::1] only. The bridge port
  (4321) is refused, so Forge itself can never be a surface. AI provider hosts, https,
  chrome://, file:// refused. listTabs hides everything else.
- Navigation guard: Page.frameNavigated to a non-allowed origin detaches the surface.
- CDP method allowlist (server DOMAINS + extension DEV_DENY): no cookie methods,
  Storage, Target, Browser, Fetch, Security, IO. The profile holds AI-site session
  cookies, so this matters.
- The plugin fixture is served on its OWN port (4322), never by the bridge: a page on
  the bridge origin would share localStorage (the bridge token) with Forge.
- Screenshots are stored outside the repo (APPDATA or ~/.config, qwen-cockpit/web-dev/
  shots, newest 30) and never served over GET (any GET with a file extension is public).
- Only tabs opened by Prometheus can be closed.
- Event flooding: extension batching, bounded plugin buffer (console 500, network 300).

31.4 WEB-DEV PLUGIN (plugins/web-dev, id web-dev)
- server.js: fixture server on 4322 (env WEBDEV_FIXTURE_PORT), tool web_cdp_probe
  (permanent self-test; hide it via Settings -> AI context -> hiddenTools).
- lib/state.js (buffers, cursors, event decoding), lib/layout.js (in-page outline
  function sent as text), lib/shots.js, lib/tools.js.
- Tools: web_tabs, web_open, web_console, web_network, web_layout, web_eval,
  web_screenshot, web_present, web_close.
- web_open reloads a NEWLY opened tab once so the network log is complete (console
  history is replayed by Runtime.enable: verified, replayedLoadLog true). Tabs attached
  by tabId are not reloaded, so their earlier network traffic is missing.
- web_eval uses Runtime.evaluate timeout (default 5 s), then Runtime.terminateExecution
  if the call itself hangs. replMode is on (top-level await, redeclaring let/const).
- Tool arguments never use the names path, source or destination (prepareToolArgs
  rewrites them, and its absolute-path check is wrong for Windows drive paths).
- Screenshots are for the user; the AI chat cannot view images.

31.5 PORTABILITY RULES
Pure JS + CDP + WebSocket. No shell, spawn, signals or POSIX paths in new code; path.join
everywhere; data dir APPDATA on win32 else ~/.config. Existing Windows blockers (launcher,
/run process groups, bare npx, retrieval.js absolute-path check) are separate work.

31.6 STATUS
- PTY experiment REMOVED (rev 27 fix): an unrelated node-pty command engine had been
  added to server.js /run (unrecorded). node-pty's IPty has onData/onExit, not
  stdout/stderr streams, so it would have broken every /run if installed. Reverted to
  the rev-26 pipe engine; stripAnsi and the dead signal-route pty branch removed.
  Startup confirms no PTY line; commands work.
- Phase 0: VERIFIED (probe attached/eval 2/log/error/replayedLoadLog/detached; patch
  regression passed, closing that part of §30.4).
- Phase 1: VERIFIED (every checklist item passed).
- Phase 1.5: VERIFIED. Cursor glide+ripple to #boom; inserted node flashes green;
  #rect stays 100x50 (no layout shift); overlay survives web_reload; off leaves no
  residue (layer+api gone); highlight:false stops flashes while the cursor still glides.
- Regression test: plugins/web-dev/test/run.js (Node 18+, app running). 32 tests:
  probe, open, console, network, layout rect+overflow, eval click-error, eval
  runaway-terminate+survive, present+screenshot, overlay test, overlay off-residue,
  close, bridge-port refusal, https refusal, viewport, wait_for, web_act,
  open-snapshot, act-expect+digest, viewport-snapshot, serve (index/dotfile/traversal),
  serve-reuse+bridge-port-refusal, serve+open, serve-stop, auto-reload (write-reloads,
  debounce-one-reload, outside-write-no-reload), auto-present (presented-once,
  no-window-churn). Last result 32/32 (2026-11-24).
- Hardening (applied, regression-tested): server DENY = Page.setDownloadBehavior,
  Page.close, Page.crash, DOM.setFileInputFiles (bogus Page.getCookies removed).
  Extension DEV_DENY adds DOMStorage/IndexedDB/CacheStorage + DOM.setFileInputFiles +
  Page.close/crash. layout.js walker capped at 5000 visited nodes / 250 ms, selector
  validated. DEV_BRIDGE_PORT hardcode in the extension deferred to phase 4 (one shared
  allowlist copy); the server gate already uses the real PORT.
- UNVERIFIED: background-tab screenshots without web_present; Wayland window position.

31.7 PHASE 2 (rev 27, VERIFIED)
- Tools added: web_act (click/type/press/scroll/hover), web_wait_for (selector/text/ready,
  bounded), web_viewport (device metrics + reset).
- Core: browser-control DOMAINS allows Input.dispatchMouseEvent/dispatchKeyEvent/insertText
  on dev surfaces only. No extension change. Generic for any future plugin.
- web_act glides the overlay cursor to the target before the real trusted input. Tool
  descriptions say "for testing, not building" so the AI stays on batched file writes +
  batched checks, not mouse micromanagement.
- Viewport lesson: setDeviceMetricsOverride applies (dpr/outer change), but mobile:true
  without a viewport meta falls back to a 980px layout viewport; innerWidth/visualViewport
  can differ. fixture.html now declares <meta name=viewport width=device-width,initial-scale=1>.
  web_layout reports viewport(innerWidth), layout(clientWidth), visual(visualViewport+scale),
  dpr, outer; horizontalOverflow uses layout width.

31.8 PHASE 2 follow-ups & CAPTURE FIX (rev 27/28, VERIFIED)
- Stuck-capture bug (Monaco/viewer virtualization): FIXED (Phase B). When Qwen put a
  long code block in its viewer, it virtualized to ~10 visible lines. extractCodeBlock
  read only the rendered .view-line elements, truncating the captured text mid-JSON.
  Unclosed fence + unbalanced braces made isStructurallyComplete false, so the capture
  sat in SETTLING until the 15-minute timeout.
  Fix: When a tall block is detected during SETTLING, the capture clicks the block's
  own "Copy" button (trusted CDP click, works in a hidden tab) and reads the clipboard
  via the content script (direct readText with focus emulation, or execCommand('paste')
  fallback). A guard rejects stale/mismatched clipboard content to prevent file
  corruption. The recovery is a one-shot guarded step during SETTLING; finish() remains
  strictly synchronous and clears pending atomically. Regression: the stuck compact
  reply and tall HTML blocks now complete cleanly with full code intact.
- Tool rows missing from chat: FIXED. loop.js executed tool_calls via executeTool but
  never emitted an event. Added toolExecuted emit in loopExecuteTools + a
  toolExecuted listener in main.js that calls addActivity + pushChatEvent.
  Tool calls now render in the chat exactly like files/patches/commands. (Duplicate
  listener bug also fixed).
- Filename parser bug: FIXED. inferFilename's last-resort regex matched "**style.css**"
  (markdown emphasis) as "style.css *" because the trailing character class
  couldn't consume both asterisks before the $ anchor. Fixed by stripping
  bold/italic/code markers from the line ends before matching. Also added support for
  inside-fence FILE hints (<!-- -->, //, #, /* */) which are now stripped from the
  written content.
- Test suite after hardening: green (current count in §31.6).

31.9 WEB-DEV PLUGIN MASTER PLAN (Phases 0-4)
Principles that govern every phase:
1. Mechanism in core, policy in plugin. Core code never contains the words "web-dev".
2. The AI driver is not touched. chrome-driver.js, plugin-loader.js, manifest.json,
   agent-page/*, providers/* get zero edits in phases 0–3.
3. Every visual marks a real action. No fake progress, no fake typing.
4. Evidence gates. Each phase ends with a deterministic test + a Qwen loop regression.
5. Portable by construction. No shell, no spawn, no signals, no POSIX paths.

Architecture and ownership:
Core (generic, one-time): server/browser-control.js (Surface registry; listTabs/open/
attach/send/detach/close/subscribe/listSurfaces/present/input/screencast), server/
plugin-registry.js (registerService/getService), server/server.js (wire control plane),
extension/background.js (devSurfaces Map, CDP proxy).
Plugin (plugins/web-dev/): plugin.json, server.js, lib/ (console, layout, debugger,
overlay, shots, state), fixture.html, test/run.js, client.js (viewer).

Safety rails (core, not removable): AI-tab firewall, Origin allowlist default-deny
(localhost only), Timeout on every CDP call, Never leave a tab paused (watchdog),
Runaway eval recovery (Runtime.terminateExecution), Event flooding protection,
Screenshots stored outside repo and POST-only, DevTools collision handling, Overlay
pointer-events:none and Trusted-Types safe.

Portability rules: Pure JS + CDP + WebSocket + Fastify. No OS calls. path.join
everywhere. No tool argument named path, source, or destination.

Phases:
- Phase 0 (Prove the chain): DONE. Core changes + web_cdp_probe + fixture.html.
- Phase 1 (Observe + watch live): DONE. web_tabs, web_open, web_console, web_layout,
  web_eval, web_screenshot, web_network, web_present, web_close.
- Phase 1.5 (Watch it grow): DONE. Overlay injected via CDP eval. Change highlights,
  cursor glide + click ripple, web_reload.
- Phase 2 (Act): DONE. web_act, web_wait_for, web_viewport.
- Phase 3 (Debugger): NOT STARTED. web_debug (breakpoint/exception_trap/status/clear/
  resume), web_debug_wait. Core pause watchdog backstop.
- Phase 4 (In-Forge viewer): NOT STARTED. CockpitAPI.onServerEvent, surface row,
  live screencast panel, console feed, layout view, screenshot strip, allowlist grant UI.

End-state workflow: Agent opens app, presents it beside Forge. Writes files -> page
hot-reloads -> new sections glow. Reads console, fixes CSP. Clicks flow, arms exception
trap, gets crime-scene report, patches root cause, re-tests.

Deliberately NOT doing: Puppeteer, second browser, content scripts on dev tabs,
companion extensions, human-like mouse paths, driving an iframe, 30 fps streaming,
dev-server process management, per-tool risk-gating redesign, fixing retrieval.js
Windows bug now, swarm multi-agent surfaces.

31.10 PHASE 2.5 LIVE LOOP (EFFICIENCY)
Context: The AI takes too many turns doing chores (fetching observations, reloading).
Roughly half the turns in a real run were the AI fetching observations or performing
chores, not thinking. Phase 2.5 fixes this before Phase 3 (debugger), because
debugging is the most observation-hungry activity.

Three rules:
1. Push, don't pull (digests in tool results):
   - web_open returns a small automatic snapshot: node count, visible-text length,
     console errors, overflow — and a loud warning when the body is effectively empty.
   - web_act returns a post-action snapshot (body classes, activeElement, new console
     errors), or accepts an optional `expect` expression so click-and-assert is one call.
   - web_viewport returns the layout/overflow summary directly.
2. The environment reacts to events without an AI turn:
   - Auto-reload: when a file write/patch lands under the project root a surface was
     opened for, the plugin reloads that surface (debounced ~400 ms, only plugin-owned
     surfaces, never AI tabs). Every write becomes visible immediately.
   - Auto-present: web_open presents the window automatically (default on; it DOES take
     keyboard focus on KDE Wayland — KWin policy, user-accepted 2026-11-24;
     WEBDEV_AUTOPRESENT=0 turns it off).
3. Batch deterministic sequences:
   - The loop already executes tool_calls in order within one reply. The AI only needs
     a new turn when a result should change its decision. Tool descriptions should say
     explicitly: "put the whole verification sequence — viewport, layout, act, assert
     — in ONE reply; stop only if a result surprises you."

Additional tool:
- web_serve: The AI previously wrote a double-fork daemon to escape /run's 120 s kill.
  web_serve is a tool where the plugin itself serves the project directory statically
  on its own port (exactly like the 4322 fixture — never 4321, dotfiles/.git refused).
  No Python, no spawn, portable. One call replaces the whole daemon dance.

Net effect: ~14 turns -> ~6, ~12 min -> ~4-5 min. Automation does the chores and
observing, never the deciding and testing. The AI still authors every test.

All of this lives inside plugins/web-dev/. Auto-reload hooks successful /write
responses from the plugin's init(app, ...), no core change.

STATUS (2026-11-23): Rule 1 DONE, VERIFIED (24/24): web_open pushes a first snapshot
+ empty-page warning; web_act pushes an after-digest and accepts expect (bounded 3 s,
terminated on hang); web_viewport returns the layout/overflow snapshot (bounded 1.2 s
poll, viewport-meta warning). Batching guidance added to those three tool descriptions.
web_serve DONE, VERIFIED (28/28): lib/serve.js — loopback-only static server per dir,
first free port from 4323, bridge/fixture ports refused, dotfiles/'..'/symlinks refused,
no listing, no-store, idempotent reuse, stop:true. Arg is dir (not path/cwd).
auto-reload DONE, VERIFIED (31/31): lib/auto-reload.js hooks successful POST /write
(onResponse), reloads only surfaces on web_serve's own ports whose served dir contains
the written file, 400 ms per-tab debounce, clears logs + pushes an 'auto-reloaded after
file write' console marker, terminal log line, WEBDEV_AUTORELOAD=0 kill switch. Patches
trigger it too (they go through /write). state.note() and serve.entries() added.
auto-present BLOCKED (2026-11-24): the live focus probe (scripts/present-focus-probe.js)
showed CDP_PRESENT steals keyboard focus on KDE Wayland even though the extension calls
chrome.windows.create({tabId, ..., focused:false}); focus returns to Forge when the
window closes. Cause UNVERIFIED — H1: Chrome ignores focused:false when MOVING a tab;
H2: KWin activates the new window anyway. Next: URL-variant window probe from the
service worker console to distinguish them. auto-present DONE (2026-11-24): web_open auto-presents pages opened by url, once per tab
(presented Map tabId->windowId, cleared on surface close), BEFORE the snapshot so the
snapshot matches the presented window; attach-by-tabId is never auto-presented.
WEBDEV_AUTOPRESENT=0 kill switch. Result carries presented/windowId (or presentError).
Platform finding (VERIFIED): on KDE Wayland a new Chrome window takes keyboard focus even
with focused:false — Chrome reports focused=false, KWin activates it anyway; both tab-move
and URL variants. The user explicitly waived the no-focus requirement ("just have it as
it is"). Probe kept: scripts/present-focus-probe.js. Regression 32/32 (2026-11-24).
Phase-end Qwen loop regression DONE, VERIFIED (2026-11-24, scratch project): web_serve on 4323;
web_open auto-presented windowId 206539597; two web_act click-expects passed; a native
FIND/REPLACE patch auto-reloaded the page (web_wait_for + web_eval confirmed version-two);
second web_open returned the SAME windowId (no churn); web_viewport 390x844 mobile showed
horizontalOverflow false; STATUS DONE then terminal memory compact. ~8 AI replies (target ~6;
serve->open split is forced by the URL dependency, checkpoint D could have been one reply).
PHASE 2.5 COMPLETE. New findings in §10 (git-commit exit undefined; native+MCP double-writes;
web_serve batching note). Next: Phase 3 debugger (§31.9), after the §10 items.

===============================================================================
END OF HANDOFF
===============================================================================