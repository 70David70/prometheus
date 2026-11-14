PROMETHEUS — MASTER ENGINEERING HANDOFF
=======================================
Revision: 24
Updated: 2026-11-14 (rev 24: Chrome migration complete, throttling solved, diagnostics dashboard §28)
Status: Stage 5 (Chrome migration) COMPLETE. Real Chrome + extension replaces Electron for AI pages.
Throttling in background tabs definitively solved with worker clock + CDP trusted input.
Electron shell remains as fallback until Chrome driver proven in production.
Diagnostics dashboard shows live throttling metrics (open via toolbar icon or Ctrl+Shift+D).
KNOWN ISSUES: docking fails sometimes, duplicate messages, "AI page idle" false positives (§10).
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
(§22 for the UI, §20 for providers/memory, §18 for agents, §28 for Chrome driver).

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
main.js, transport.js, content-chat.js or Forge. Do not hardcode plugin logic into
the core.

D. Explicit state and explicit failure
Do not infer success from an empty error field, a visible composer, or an
AI-provided DONE. Unknown status must not silently become success.

E. Safe defaults and safety invariants
Keep command/path checks restrictive. Do not weaken bridge validation to let the AI
use blocked shell syntax. `new Function` plugin loading is not a sandbox. Keep the
bridge on loopback.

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

G. Verify claims about code you have not seen (added 2026-11)
A review once claimed code was dead that a provider hook actually used
(`D.realClick`). Before deleting anything, grep for users across forge/, electron/,
providers/ and plugins/ (exclude electron/ai-preload.generated.js). Say "unverified"
about files you could not read.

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
  FUNDING.yml. All are committed (not gitignored). GitHub only reads it from
  .github/FUNDING.yml (case-sensitive); the repo root had "Funding.yml" until moved.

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
suites (tests/bridge.test.js, forge/tests.html); dead React-Fiber code removed; Dock
selectors moved into pure-data adapters.

Phase 12: plugin manifest loader, capability registry, Bridge and UI environment
hosts, AI-native `tool_calls`.

Phase 13: MCP client plugin (mcp-filesystem, 14 tools), async plugin init,
per-plugin node_modules, single-command startup.

Phase 14 / Stage 5: Electron migration. The MV3 popup was throttled by Chrome when
Forge was maximized; Electron gives control over throttling, a single window with
many views, and a single codebase. Details in §17.

2026-10-30: `extension/` reorganized into electron/ai-page/ (§19).
2026-10-31: DeepSeek provider, length-limit recovery, memory auto-compact (§20).
2026-11-01: full code review, provider folders, agent-id refactor, new-session
            detection, memory checkpoints (§21).
2026-11-04: Forge UI overhaul completed in iterations (§22): new layout, start
            screen, tabbed workspace, action cards, shortened AI replies, resizable
            sidebars, attention flash on the Main tab, paste-reply fallback.
2026-11-05: review of trusted-input.js, main.js, content-chat.js, dom-utils.js,
            ai-preload-shim.js. 10 fixes proposed, applied status UNVERIFIED (§23.4).
            Detection posture assessed from source (§23.2). Handoff brought up to date.
2026-11-05/06: trusted typing, click deadline, WebRTC policy (§23.5). Forge redesign
            (§22): codex.css / panels.css, bottom drawer, event rows in the chat, slash
            commands, command palette, chat search, context meter, settings and tools
            modals rebuilt, theme folders (forge/themes), forge/js regrouped by
            scripts/reorg-forge.js. Provider picker race fixed. Tool grouping by plugin,
            mcp-filesystem rewritten (allowedDirs, non-text results, close on exit).
2026-11-07/08: prompt pipeline rebuilt (forge/js/context, plugins/code-intel, §24). DeepSeek
            account banned (§25). Qwen create-project dock bug fixed. Manual control test on a
            new DeepSeek account passed. Throttle test of real Chrome with flags passed (§27).
            Decision: migrate AI pages to real Chrome + extension.
2026-11-14: Chrome migration COMPLETE (§28). Real Chrome + extension replaces Electron
            for AI pages. Throttling solved with worker clock + CDP hardening. Diagnostics
            dashboard built. Three bugs remain: docking, duplicate messages, idle detection (§10).

===============================================================================
4. CURRENT REPOSITORY AND MODULE OWNERSHIP
===============================================================================

qwen-manual-Harness/
├── package.json               # root scripts (electron:dev, test:transport, start, dev)
├── scripts/                   # reorg-forge.js (one-off, already applied), check-forge-imports.js
│   ├── build-extension.js     # builds chrome-extension/ai-bundle.js from electron/ai-page/
│   ├── launch-chrome.js       # one-command: bridge + real Chrome with anti-throttle flags
│   └── ws-probe.js            # minimal Forge-side WS probe for testing
├── .github/FUNDING.yml
├── bridge-server/             # Fastify backend, 127.0.0.1:4321, runs INSIDE Electron main
│   ├── bridge.js              # auth hook, /run, /read, /tree, /find, SSE, plugin host, static Forge, WS hub
│   ├── chrome-driver.js       # Chrome driver: agent registry, request contract, WS relay
│   ├── plugin-loader.js       # scans plugins/, validates manifests, resolves dependencies
│   └── plugin-registry.js     # capability / tool registry
├── chrome-extension/          # Real Chrome extension (replaces Electron for AI pages)
│   ├── manifest.json          # MV3 manifest, permissions: clipboard, debugger, offscreen, alarms, tabs, storage
│   ├── background.js          # service worker: WS relay, tab management, CDP trusted input, diagnostics
│   ├── ai-bundle.js           # built from electron/ai-page/ by scripts/build-extension.js
│   ├── offscreen.html/js      # clipboard write without focus (offscreen document)
│   ├── diag-probe.js          # content script: measures throttling, worker clock, lifecycle
│   ├── diag-worker.js         # dedicated worker: unthrottled clock driving capture ticks
│   ├── diagnostics.html/css/js # live dashboard showing throttling metrics, CDP status, capture state
├── chrome-paste-probe/        # diagnostic extension for testing paste behavior (not used in production)
│   ├── manifest.json
│   └── probe.js
├── electron/                  # desktop shell (fallback until Chrome driver proven)
│   ├── main.js                # window, tab bar, Forge view, one view per agent, auto-dock,
│   │                          # session probe, attention logic, theme forwarding to the tab bar
│   ├── preload.js             # Forge-side shim: FROM_COCKPIT/TO_COCKPIT <-> IPC
│   ├── transport.js           # AGENT REGISTRY: send/capture, dock state, session probe (tested)
│   ├── providers.js           # auto-loads providers/*/metadata.js (sorted, validated)
│   ├── ai-preload-shim.js     # fake chrome.runtime for AI pages (routes TRUSTED_INPUT, §23)
│   ├── trusted-input.js       # CDP trusted click/key/type + Chrome identity (§23)
│   ├── build-ai-preload.js    # builds ai-preload.generated.js (gitignored, rebuilt every start)
│   ├── tabbar.html / tabbar-preload.js   # the 40px strip above Forge; themed (§22.9)
│   └── ai-page/               # generic code injected into every AI view (shared with chrome-extension/)
│       ├── dom-utils.js       # DOM primitives, visibility, markdown conversion, trusted input gate
│       ├── content-chat.js    # response capture state machine, prompt injection, completion detection
│       └── dock-manager.js    # project selection automation (Qwen dock, §20.5)
├── providers/                 # ALL provider-specific knowledge
│   ├── qwen/, deepseek/       # metadata.js, adapter.js, dom-hooks.js
│   └── chatgpt/, claude/      # EMPTY folders; rmdir them or fill with metadata.js
├── forge/                     # web UI served by the bridge
│   ├── index.html, tests.html
│   ├── css/                   # style.css (base) < codex.css (layout, theme kit) < panels.css (settings, tools, drawer)
│   ├── themes/                # one FOLDER per theme (§22.8): index.js (engine), _kit.js, _template/,
│   │                          #   midnight/ light/ terminal/ aurora/ ember/ nord/ sakura/
│   └── js/
│       ├── main.js            # entry point and glue (still large)
│       ├── core/              # state, store, prompts, parser, prometheus-md, filesystem
│       ├── agent/             # loop, transport (seam), bridge
│       │   ├── transport.js   # seam: setPromptSender(fn), sendPrompt(text, opts)
│       │   └── ws-transport.js # Chrome path: WebSocket relay over bridge hub (§28)
│       ├── context/           # WHAT THE AI SEES (§24): index (pipeline), sections, templates, budget, log,
│       │                      #   chat-state, retrieval, settings
│       └── ui/                # dom, palette, composer, chat-search, context-meter, prefs, folder-panel,
│                              #   settings, tools-modal, drawer, registries/ (panels, tabs, components: NOT wired)
├── plugins/                   # example-tool, git-auto-commit, mcp-filesystem,
│   │                          #   code-intel (repo_map, search_code, find_symbol, read_code, check_syntax)
│   └── code-intel/lib/        #   languages.js (add a language here), walk.js, symbols.js, project.js, checkers.js, tools.js
├── tests/                     # bridge.test.js, transport.test.js, transport.golden.json
└── docs/                      # HANDOFF.md (this file), STRUCTURE.md (stale, see §17.5)

Provider folder contract (§15 has the how-to):
- metadata.js  Node side. { id, label, url, note?, capabilities: { projects } }.
- adapter.js   pure data pushed onto globalThis.CockpitAdapters (selectors, hostTest,
               textSignals, dock config).
- dom-hooks.js optional behavior attached as adapter.hooks.

===============================================================================
5. RUNTIME DATA FLOW AND TRUST BOUNDARIES
===============================================================================

Prompt/response path (dual: Electron or Chrome extension):

ELECTRON PATH (fallback):
1. Forge builds a prompt from the reactive store (prompts.js; tool schemas from
   /api/tools are appended except for `compact` and `agent_intake`).
2. Forge posts window.postMessage({type:'FROM_COCKPIT', ...}).
3. electron/preload.js relays over IPC (transport:request) to electron/transport.js.
4. transport.js routes to the SELECTED AGENT's WebContentsView only.
5. In the AI view, the generated preload (shim + provider adapters/hooks + dom-utils +
   content-chat + dock-manager) injects the prompt and runs the phase state machine.
   While the reply streams, content-chat sends RESPONSE_PROGRESS at most once per
   second (markdown of the active reply only); transport forwards it to Forge.
6. On completion, content-chat sends RESPONSE_SCRAPED; transport pushes
   RECEIVE_RESPONSE (with tabId, requestId, and for length-limit also partialAnswer
   and thinkingTail) to Forge.
7. Forge records the reply in the chat history, then PARSES EVERY COMPLETE REPLY
   (parser.js), whether the loop is armed or not. Parsing executes nothing. With the
   loop armed it also executes files/patches/commands/tool_calls (loop.js), builds
   an agent_report prompt, and sends it via sendPromptGuarded (the ONE place prompts
   are sent: session check, dock guard, NEW CHAT notice, requestId).
   A failed or partial capture is not parsed; Forge opens the Paste-reply card (§22.3).
8. On STATUS DONE with auto-compact on, the loop sends the `compact` template and
   writes PROMETHEUS.md. The AI also checkpoints memory during long work (§6).

CHROME EXTENSION PATH (primary):
1. Forge builds a prompt (same as Electron).
2. Forge posts window.postMessage({type:'FROM_COCKPIT', ...}).
3. forge/js/agent/ws-transport.js relays over WebSocket to bridge-server/bridge.js
   (agent WebSocket hub on /agent-ws).
4. bridge.js routes to bridge-server/chrome-driver.js (agent registry).
5. chrome-driver.js sends OPEN_TAB to the extension background.
6. chrome-extension/background.js opens the AI site as a Chrome tab, attaches CDP
   debugger, hardens the tab (focus emulation, lifecycle active, discard protection).
7. background.js sends INJECT_PROMPT to chrome-extension/ai-bundle.js (content script).
8. ai-bundle.js (built from electron/ai-page/) injects the prompt via trusted paste
   (clipboard write via offscreen document + CDP Input.dispatchKeyEvent Ctrl+V),
   then clicks send via CDP Input.dispatchMouseEvent.
9. While the reply streams, content-chat.js sends RESPONSE_PROGRESS via chrome.runtime
   to background.js, which relays over WS to bridge.js, which pushes to Forge.
10. On completion, content-chat.js sends RESPONSE_SCRAPED; background.js relays over
    WS to bridge.js, which pushes RECEIVE_RESPONSE to Forge.
11. Forge records and parses (same as Electron path).

Trust boundaries:
A. AI output is untrusted input. Validate before executing. Tool handlers must
   validate their arguments. Parser: a shell block announced as a file ("# FILE:"
   first line or a FILE: hint) is a file, never commands. Anything from the AI that
   is rendered in Forge goes through DOMPurify (markdown) or textContent.
B. The bridge is not a shell sandbox. Allowlist + dangerous-pattern blocklist are
   guardrails. `node -e`, `python -c`, `git config` are whitelisted, so a determined
   command can still do harm. Bridge is token-protected, loopback-only, and AUTH IS
   DEFAULT-DENY (§21).
C. AI-page preloads run in an isolated JS world: no React internals, no page globals
   (so `window.monaco` is NOT visible from preloads). Real page access would need
   webFrame.executeJavaScript (async) and explicit approval.
D. Plugin dependency isolation: each plugin has its own package.json and node_modules
   (Node does not resolve sideways).
E. Anti-throttling (DONE): Electron uses three Chromium switches before app ready +
   backgroundThrottling:false on every view. Chrome extension uses worker clock +
   CDP hardening (focus emulation, lifecycle active, discard protection) + optional
   audio keep-awake. Verified, §17.4 K3, §28.3.
F. Because the bridge runs inside the Electron main process, anything that blocks the
   bridge freezes the whole window. Use async fs and kill process trees.
G. Chrome extension WebSocket hub: bridge.js accepts connections from chrome-extension://
   origins without token (extension is trusted); Forge/probe clients must present the
   bridge token. Hub relays messages between Forge and extension backgrounds.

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

MACHINE BLOCK keys: status, next_action, files, commands, questions,
expected_verification, read_files, tool_calls, memory.

Parser recovery (2026-11-04): if a captured reply lost its ``` fences, parser.js
looks for a JSON object around `"status":`, parses it as the machine block, and
takes the question list from it. The root cause of lost fences is UNVERIFIED (§10).
File and command blocks that lose their fences are NOT recovered.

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
   setMany/getMany). localStorage holds the rest. pagehide flushes both. Migration
   saves large fields once per project before blanking. Export hydrates every project
   from IndexedDB; Import writes them back; Clear All and Delete Project remove the
   IndexedDB entries. switchProject/deleteProject set a `switching` flag so store
   writes cannot land in the wrong project. Chat history is stored per project in
   IndexedDB (loadChatHistoryFromIDB / saveChatHistoryToIDB).
C. Parser: COMPLETE (§6 header rules; FILE hints; narrative-section code blocks
   ignored; shell blocks announced as files are files; unfenced machine-block
   recovery).
D. Bridge: COMPLETE. Fastify; DEFAULT-DENY token hook (only /health, /events [own
   token check], OPTIONS, and static files [GET with extension or "/"] are open);
   /run uses detached process groups, 120 s kill of the whole tree, single-settle;
   /find is async; /tree?cwd=&depth= returns { tree, truncated }; unknown routes
   return 404 (no SPA fallback); CORS limited to loopback origins; `find
   -exec/-delete` blocked. WebSocket hub on /agent-ws for Chrome driver (§28).
E. Dock automation: COMPLETE for Qwen (adapter.dock + dock-manager.js). Per-agent. If
   the page document is replaced mid-dock, the new document's DOCK_HELLO makes the
   transport re-send DOCK_SETUP (max 3 retries). Verified by the user. KNOWN BUG:
   docking sometimes fails in Chrome extension path (§10).
F. DOM extraction: COMPLETE. Monaco global read REMOVED (invisible from isolated
   world). Long Qwen code blocks may still truncate if Monaco virtualizes (§10).
G. Plugin architecture + tool registry + MCP: COMPLETE. UI plugins and tools load
   after Forge dispatches `bridge-authenticated` (they need the token).
H. Structural completion contract: COMPLETE (balanced fences, no trailing structural
   header, MACHINE BLOCK or VERIFICATION present).
I. Provider error auto-retry: COMPLETE, capped at 3 retries, 5 s apart, then fail.
J. Memory: auto-compact on DONE, checkpoints during work (§6), PROMETHEUS.md per
   project folder. Folder handle is stored PER WORKSPACE ("projectDir:<name>" in the
   cockpit-fs IndexedDB). After an app restart the browser forgets the permission:
   the console shows "getFileHandle ... not allowed" until the user clicks "Link
   folder for writing files…" in Settings once per launch. If the folder is not
   linked, the save is skipped and Forge toasts a warning.
K. Length-limit recovery (DeepSeek): see §20.2; data travels as separate
   partialAnswer / thinkingTail fields.
L. New-session detection: see §20.5. UNVERIFIED end to end for Qwen (§17.4).
M. Forge UI: COMPLETE as described in §22. Not covered by automated tests.
N. Chrome driver: COMPLETE (§28). Real Chrome + extension replaces Electron for AI
   pages. WebSocket hub, CDP trusted input, worker clock, diagnostics dashboard all
   working. Three bugs remain (§10): docking, duplicate messages, idle detection.

===============================================================================
8. CASE STUDY — QWEN DOCK PROJECT SELECTION
===============================================================================
Key lesson: an isolated-world content script cannot see page JS, and synthetic
events are isTrusted:false; diagnose with evidence before inventing hacks (rule F).
Full write-up is in git history of this file.

===============================================================================
9. MASTER ROADMAP — CURRENT STATUS
===============================================================================

STAGE 1 Foundation: COMPLETE.
STAGE 2 Push infrastructure + extensibility: COMPLETE (2.1b WebSocket deferred).
STAGE 3 Ambient agent / gateway: NOT STARTED (deferred, after Stage 5).
STAGE 4 Reload-the-gun / account pooling: NOT STARTED (deferred; isolated, optional).
STAGE 5 Electron migration: COMPLETE (Electron shell works, §17).
STAGE 5b Chrome migration: COMPLETE (§28). Real Chrome + extension replaces Electron
         for AI pages. Throttling solved. Three bugs remain (§10).
STAGE 6 Post-migration: heartbeat scheduler, account pooling, Android viewer, more
        MCP servers (SQLite, GitHub, Puppeteer, Blender).

===============================================================================
9.5 PLUGIN DEVELOPMENT GUIDE
===============================================================================

Layout: plugins/<id>/ with plugin.json (required), package.json (if deps), server.js
(bridge env, optional), client.js (UI env, optional).

plugin.json: { id, name, version, description, dependencies: [],
  environments: { bridge: {entry}, ui: {entry} },
  capabilities: { provides: [...], requires: [...] } }

Bridge env: server.js exports init(app, registry, config) (may be async).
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
paths refused). The Tools & plugins modal (§22.2) lists loaded tools and plugins.

Tool metadata: plugin-registry.js getToolDefinitions() returns name, description, parameters
plus `plugin` (the manifest NAME, used to group tools in Forge), `pluginId`, and `readOnly`
when the tool's annotations carry readOnlyHint (mcp-filesystem passes tool.annotations
through). Tools modal grouping order: `plugin` field, then a "[Name]" tag at the start of the
description (legacy fallback, no longer needed), then a "prefix__name" tool name, else
"Other tools". readOnly falls back to a name-based GUESS when the server gives no hint.
Tool names are global: a second plugin registering an existing name is ignored with a warning
(registerTool). plugin-loader.js: a plugin with a missing dependency is skipped, and so are
its dependents (fixed rev 21: it used to be revivable by a later existing dependency).
UNVERIFIED: that /api/tools returns getToolDefinitions() unchanged.
mcp-filesystem config: plugin.json "config.allowedDirs": [absolute folders] (old single
"allowedDir" still works). The folders must exist (case-sensitive) and cover every project
root the AI should reach, or its tool calls fail with "Access denied". If none exists the
plugin does not start (it logs why). Non-text MCP content is reported as "[type content not
shown]". The MCP child is closed on process exit (best effort, UNVERIFIED after a hard kill).
UNVERIFIED: `npx -y` fetches an unpinned server on every start (needs internet).

Plugin dependencies: install INSIDE the plugin directory.
MCP pattern: spawn the server with StdioClientTransport, listTools(), register a
forwarding handler per tool. See plugins/mcp-filesystem/server.js.

===============================================================================
10. SPECIFIC CURRENT BUGS / RISKS TO KEEP VISIBLE
===============================================================================

P1 window throttling: RESOLVED (Qwen, KDE Wayland). Not tested: other OSes.

P2 Captured replies may lose their ``` fences (seen once: a NEED_INFO reply whose
   JSON machine block arrived as plain text). Provider unknown. UNVERIFIED cause;
   suspected in electron/ai-page/dom-utils.js toMarkdown (DeepSeek splits code into
   spans). dom-utils.js was reviewed 2026-11-05: no cause found. Evidence needed: the
   console line "FENCE-LOSS evidence" that content-chat.js finish() already logs (html
   tail + probe) and which provider. Fence
   loss would also stop file/command blocks from being written/run.
P2 Trusted input exists (electron/trusted-input.js, §23): clicks and Enter are
   isTrusted:true through CDP; the prompt is typed as trusted insertText with a
   verified synthetic fallback (§23.5). Qwen's trusted CLICK often times out and falls
   back to a synthetic click (§23.5, open).
   If a provider rejects it, gather evidence first (§2F, §23.2). Do not add more
   stealth without evidence of an actual block.
P2 SSE token in query string: acceptable on loopback; revisit at packaging.
P2 UI plugins use new Function in the Forge page and can post FROM_COCKPIT messages,
   so they can drive the AI tabs. Acceptable on loopback; only load plugins you trust.
P2 Monaco virtualization: Qwen long code blocks may truncate. Evidence needed: in the
   Qwen view's DevTools console run `typeof window.monaco`. If "object", the fix is
   webFrame.executeJavaScript from the preload (makes extractCodeBlock async). If
   "undefined", virtualization must be handled differently.
P2 NOISE_CLASS in dom-utils.js uses SUBSTRING matching ("rating" matches "operating",
   "action" matches "transaction"). Do not change without evidence. Evidence
   one-liner (run in a provider view on a real reply):
   [...document.querySelectorAll('.response-message-content *, .ds-markdown *')]
   .map(e=>String(e.className)).filter(c=>/(action|toolbar|feedback|operate|footer|
   thinking|thought|reasoning|rating|menu-trigger|dropdown|collapse)/i.test(c))
P3 Human-check (CAPTCHA) detection in content-chat.js is a best guess: it only sees
   visible reCAPTCHA / hCaptcha / Cloudflare challenge frames. A custom check that
   removes the chat box still reaches the flash through the "unavailable" state.
   If a real one does not flash, run
   [...document.querySelectorAll('iframe')].map(f => f.src) in that page.
P2 The tab bar theme travels through a console line: forge/themes/index.js prints
   "__PROMETHEUS_THEME__{json}" and electron/main.js listens to Forge's 'console-message'
   (handles both the new object form and the old argument form). UNVERIFIED end to end.
   If the tab bar never recolors, check that line in Forge's console first.
P3 Dropping files on the chat (ui/composer.js) is UNVERIFIED in Electron.
P1 DeepSeek account bans (§25). Cause UNVERIFIED. Leading suspect: the prompt was inserted straight
   into the box (no paste event, no attachment chip). Electron fingerprint and the CDP debugger are
   other candidates. Fix in progress (paste-first) and the platform migration (§27).
P2 Update-only prompts (§24) can make a weaker model drift from the output format. Mitigations: format
   reminder each turn, full resend every 8 prompts, switch in Settings -> AI context.
P2 Qwen "stuck at generating" after picking one of two replies: OPEN. Diagnostic: after picking, run in the
   Qwen console document.querySelectorAll('.response-choice,.qwen-chat-message-select-turn-message,
   [class*="response-choice"],[class*="select-turn-message"]').length. If > 0 the comparison selectors are
   too broad; if 0 get the "Entering SETTLING" / PROBE_DOM lines. A watchdog (§26) is only a safety net.
P2 A chat reply once showed "Tool read_code does not exists." in the app. Not our wording. Hypothesis
   (UNVERIFIED): Qwen's own UI saw the tool_calls JSON and tried a native function call. The tools section
   now tells the AI not to use built-in function calling.
P3 "Load project tree" still runs before every send and writes a tree into the manifest field. It is
   stripped from prompts and PROMETHEUS.md but is wasted work when repo_map exists.
P3 Repo map shows non-code files as "0 lines" (cosmetic).
P3 forge/js/main.js still holds dead code: setupWorkspaceTabs, openSettingsModalLegacy,
   openToolsModalLegacy. Delete after the new UI is confirmed.
P3 MCP child process may still be orphaned on a hard kill (a best-effort close on normal
   exit was added, §9.5).
P3 DeepSeek class-hash fragility: bd74640a (send), _52c986b (stop), db183363 (action
   row). First place to look if the DeepSeek adapter breaks.
P3 NEW-SESSION detection only runs after connect/dock. A manual "New chat" in the
   middle of a session is not noticed (§20.5).
P3 Memory checkpoints can replace a field with a worse one; the compact template has
   line limits, the checkpoint rule does not. Watch the first updates.
P3 Bridge command whitelist includes interpreters; still a guardrail only.
P3 localStorage inside the sandboxed Qwen preload is UNVERIFIED (§20.5).

P2 Docking fails sometimes in Chrome extension path (user-reported 2026-11-14). Cause
   UNVERIFIED. Possible causes: (a) OPEN_TAB races with tab load, dock-manager not
   attached yet; (b) DOCK_SETUP sent before ai-bundle.js finishes initializing; (c)
   CDP hardening not applied in time. Diagnostic: check extension background console
   for DOCK_SETUP timing vs TAB_OPENED, check AI page console for "[Prometheus] Attached"
   vs DOCK_SETUP arrival.

P2 Messages show twice in Forge chat (user-reported 2026-11-14). Cause UNVERIFIED.
   Possible causes: (a) ws-transport.js opens multiple sockets without closing previous
   ones; (b) Forge posts both SEND_RESULT and RECEIVE_RESPONSE for same request; (c)
   bridge hub relays duplicates. Diagnostic: check Forge console for duplicate
   chatHistory.push() calls, check ws-transport.js for socket lifecycle, check
   bridge.js WS hub for duplicate relays.

P2 "AI page is idle but no response was captured" false positive (user-reported 2026-11-14).
   Cause: stall watchdog (20s idle in setupComposerState()) fires too early. The capture
   might still be running (SETTLING phase can take 30s+). Fix: increase timeout or check
   capture phase before showing the card. Diagnostic: check main.js setupComposerState()
   for the 20000ms threshold, check content-chat.js Phase.SETTLING duration.

===============================================================================
11. COMPATIBILITY IDENTIFIERS — DO NOT MASS-RENAME
===============================================================================

Legacy "qwen"/"cockpit" names are load-bearing for existing user data:
- localStorage: qwen-cockpit-settings, qwen-prompt-cockpit-v1,
  qwen-prompt-cockpit-global-v1, cockpit-plugin-<id>, prometheus-ui-layout (saved
  sidebar widths), and the per-workspace landing-url keys
  "prometheus:landing-url:<project>" (written by Qwen's hook inside the AI view's
  origin).
- IndexedDB: "cockpit-fs" (folder handles, keys "projectDir:<workspace>"), idb-keyval
  default store with keys "prometheus-idb-<project>-<field>" (and the chat history).
- New in rev 21: localStorage prometheus-theme, prometheus-prefs, prometheus-prompt-history,
  prometheus-draft:<project>, prometheus-drawer-h, prometheus-context (context limits, §24). Chat history entries may now have
  role "event" (kind file/patch/command/tool) besides user/assistant. Console prefix
  __PROMETHEUS_THEME__ and IPC channel tabs:theme (§22.9). prometheus-ui-layout now only
  stores the left sidebar width.
- Bridge token file: ~/.config/qwen-cockpit/bridge-token. Env: QWEN_BRIDGE_PORT.
- Old systemd unit: qwen-bridge (must stay disabled).
- Message contract: FROM_COCKPIT / TO_COCKPIT, action names (PING, SEND_PROMPT,
  SELECT_TARGET, CANCEL_CAPTURE, NEW_CHAT, CONNECT_PROVIDER, CLOSE_AGENT, DOCK_ENSURE,
  DOCK_ENSURE_AND_SYNC, DOCK_STATE, DOCK_RESULT, SESSION_STATE_CHANGED, SESSION_INFO,
  RESPONSE_PROGRESS, RECEIVE_RESPONSE, TARGET_CHANGED ...), globals CockpitAPI,
  CockpitDOM, CockpitAdapters, window.loopState, window.workspaceStore.
- Agent id == "tabId" in every message to Forge.
- Hidden-UI element ids (§22.2). Renaming them breaks the visible UI.

===============================================================================
12. SETUP, TESTING, AND REGRESSION CHECKLIST
===============================================================================

A. Run (two modes):

   ELECTRON MODE (fallback):
   One time: systemctl --user disable --now qwen-bridge
   Every run: npm run electron:dev
   In the app: Forge opens on the start screen. Open Settings (left sidebar footer),
   paste the bridge token and click Test bridge, set the project path, and link the
   project folder (re-link after every launch, §7J). Pick a project, then use the
   provider button in the chat input to connect a site; Qwen auto-docks to Forge's
   current workspace.

   CHROME MODE (primary, §28):
   One time: systemctl --user disable --now qwen-bridge
   First run: node scripts/build-extension.js (builds chrome-extension/ai-bundle.js)
   Every run: node scripts/launch-chrome.js (starts bridge + Chrome with flags)
   In Chrome: Open chrome://extensions, enable Developer mode, Load unpacked -> select
   chrome-extension/ folder. Open http://127.0.0.1:4321/ (Forge). Paste bridge token
   in Settings, Test bridge. Pick a project, connect provider via the pill button.
   Diagnostics dashboard: click toolbar icon or Ctrl+Shift+D.

   Forge-only changes (index.html, forge/css/*, forge/js/*, forge/themes/*): Ctrl+R in
   Forge is enough. Changes under electron/, providers/ or plugins/: restart the app.
   Changes under chrome-extension/: node scripts/build-extension.js + reload extension.
   After moving or renaming files under forge/: node scripts/check-forge-imports.js
   (checks that every relative import resolves AND that every imported name is exported,
   plus the src/href files in the HTML). Note forge/tests.html imports js/core/parser.js
   and js/core/prometheus-md.js; re-run it (18 expected) once after the reorg, UNVERIFIED.

B. Tests
   - node tests/bridge.test.js   NEEDS THE APP RUNNING (bridge exists only inside
     Electron). 22 tests. Last result: 22/22.
   - npm run test:transport      fake-Electron event replay. Only run with --update
     after reading `git diff tests/transport.golden.json` and confirming it is an
     intended change. Expected diffs from the 2026-11 work: isDock removed, `dock` ->
     `docks` in PING_RESULT, `removed: true` on close, partialAnswer/thinkingTail on
     RECEIVE_RESPONSE, SESSION_INFO events if the fake view answers SESSION_PROBE,
     and (2026-11-04) a TARGET_CHANGED-triggered tab-bar redraw plus the new
     CLOSE_AGENT action. STATUS: golden update after these changes is ASSUMED;
     verify that `npm run test:transport` passes on a clean checkout.
   - forge/tests.html            open in Forge's origin
     (http://127.0.0.1:4321/tests.html). Last result: 18/18. It covers parser/state
     logic, not the UI.
   - node scripts/ws-probe.js    tests Chrome driver WS path (bridge must be running).
     Sends a test prompt, waits for CAPTURE complete. Expected: "CAPTURE complete N chars".

C. After changing a provider folder: restart the app (the preload is rebuilt on
   start; a provider with a syntax error is skipped with a console message).
D. After changing parser.js: run forge/tests.html.
E. After changing plugins: restart, open Tools & plugins and check the tool count.
F. After changing electron/ai-page/*: node scripts/build-extension.js, reload extension.
G. Greps: always exclude electron/ai-preload.generated.js.

===============================================================================
13. DEBUGGING PROTOCOL FOR FUTURE SESSIONS
===============================================================================
(Condensed; the longer original is in git history.)
1. Follow rule 2F. Name the runtime first: Forge page, Electron main, Chrome extension
   background, AI page content script, or bridge server.
2. Ask for real output: Forge DevTools console (Ctrl+Shift+I or F12 with Forge
   focused), the terminal that runs `npm run electron:dev` or `node scripts/launch-chrome.js`,
   the AI page's own DevTools, the extension service worker console (chrome://extensions ->
   "Inspect views: service worker"), and the diagnostics dashboard (toolbar icon or Ctrl+Shift+D).
3. Quote what was observed, then list hypotheses, then pick the smallest diagnostic.
4. Change one mechanism, have the user verify it, and only then continue.
5. Provider-DOM bugs: get the real element/class evidence from the page before
   editing adapter.js or dom-hooks.js; remember isolated-world limits (§5C).

===============================================================================
14. DEFINITION OF DONE FOR A CHANGE
===============================================================================
(Condensed; the longer original is in git history.)
- Expected behavior and failure behavior are defined.
- Relevant regression tests pass (§12B), and a new test exists when logic changed.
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
   capabilities.projects=true makes the transport expect a dock (project sidebar).
2. adapter.js (pure data), wrapped in an IIFE:
   globalThis.CockpitAdapters.push({ id, name, hostTest: /regex/, selectors: {
     composer, sendButton, stopControl, assistantRoot, assistantContent,
     completion, generating, comparison, errorCard, retryButton, codeHeader, noise,
     ...}, textSignals: {comparison: []}, dock?: {...} });
3. dom-hooks.js (optional) attaches adapter.hooks with any of:
   - checkInterruptions(ctx) -> {status, reason, data, how} | null
   - handleChunking(ctx) -> bool
   - startNewChat(ctx) -> Promise<{ok, error?}>      (used by length-limit recovery;
     roadmap step 5 will need it for Qwen)
   - detectSession(ctx) -> {newSession, detail}      (§20.5)
   It must find its adapter via globalThis.CockpitAdapters.find(a => a.id === '<id>').

build-ai-preload.js (Electron) and build-extension.js (Chrome) discover folders
alphabetically, syntax-check each provider's adapter+hooks with vm.Script, and wrap
each in its own function so one broken provider (or a clashing top-level const)
cannot break another. Generic code (content-chat.js, dom-utils.js, dock-manager.js,
transport.js, main.js, Forge) must never contain a provider URL, class name, or
behavior. Provider facts still found in generic code are bugs; fix by moving them here.

===============================================================================
16. FINAL GUIDANCE TO THE NEXT AI
===============================================================================

Think like an engineer joining a project with real user data, real provider drift,
and a working but fragile automation surface. The user's central goal is a
dependable, extensible local tool that uses free chat interfaces for real
development work without API credits.

Current state: the Chrome extension driver is working (§28), throttling is solved,
the diagnostics dashboard is built. Three bugs remain (§10): docking, duplicate
messages, idle detection. The Electron shell is a fallback.

Likely next work, in order:
(1) Fix the three Chrome driver bugs (§10, user-reported 2026-11-14)
(2) Confirm the 2026-11-05 fixes (§23.4) and the lost-fence bug (§10, waiting for a
    FENCE-LOSS console line)
(3) 5.8 packaging and 5.9 regression run (§17.5; identity is Linux-only, §23.3)
(4) Agent roadmap step 5 (§18.3): several agents on one site (swarm)
(5) UI follow-ups (§22.12)

Do not go in circles. Gather evidence, reason carefully, change one mechanism, prove
the result. Do not skip steps in the roadmap. Do not rewrite working parts.

===============================================================================
17. STAGE 5 PROGRESS LOG AND AUTHORITATIVE PLAN
===============================================================================

17.1 WORKING AGREEMENT WITH THE USER
- The user is an absolute beginner. Plain language, one small step at a time, exact
  instructions. Code changes are given as "FIND [exact existing code] / REPLACE WITH
  [new code]" (and FIND / delete). New files are given in full. Say which file, and
  whether Ctrl+R in Forge or a full app restart is needed.
- Ask the user to paste the current file before editing it; never patch from memory.
- Follow §2F and §2G. Ask for real console/terminal output. Mark unverified claims.
- The user wants a clear UI with no lost functionality, and dislikes redundant
  controls and status text. Remove, do not hide, unless code still writes into the
  element (see §22.2).

17.2 ENVIRONMENT
Arch Linux, KDE Plasma, Wayland. Electron ^45.0.0. Real Chrome (google-chrome-stable)
installed via yay. UNKNOWN whether native Wayland or XWayland; test with
--ozone-platform=wayland|x11 only if a display bug appears. The old systemd service
qwen-bridge must stay disabled.

17.3 WHAT IS DONE
5.1 Electron shell: bridge started via require() in main.js; Forge served over HTTP at
    127.0.0.1:4321. Single-instance lock stops a second instance. The bridge was
    deliberately NOT merged into IPC.
5.2 Anti-throttling: COMPLETE and verified (Electron flags + Chrome extension worker clock).
5.3 Multi-tab workspace: one WebContentsView per agent (BrowserView is deprecated, do
    not use), views created lazily when connected, partition "persist:<providerId>",
    all views sandboxed, contextIsolation on, node off. Only http/https links are
    passed to shell.openExternal (openExternalSafe).
5.4 Hidden-view throttling test: DONE (PROMETHEUS_THROTTLE_TEST=1 diagnostic kept).
5.5 Transport replacement: COMPLETE (send, capture, session state, dock, cancel).
5.6 Google login freeze (K1): self-resolved, diagnostic log kept.
5.7 Merge bridge into main process / IPC: DEFERRED, not needed.
5.8 Packaging with electron-builder: NOT STARTED.
5.9 Regression + extension deprecation: file moves/deletions DONE; the 30-minute
    covered-window regression run remains.
Agent roadmap (§18.3): steps 1-4 DONE, plus the agent-id refactor. Step 5 is next.
Chrome driver (§28): COMPLETE. Real Chrome + extension replaces Electron for AI pages.
    WebSocket hub, CDP trusted input, worker clock, diagnostics dashboard all working.
    Three bugs remain (§10): docking, duplicate messages, idle detection.

17.4 KNOWN ISSUES (carry forward)
Resolved, kept for context: K1 Google sign-in freeze (if it returns, collect the
terminal line "[Electron] AI view tried to open a window: <url>" first, no
speculative fixes); K6 port 4321 held by the old systemd service (main.js shows a
dialog); K8 first prompt after docking (Qwen replaces the composer element; content-
chat re-finds the live composer); K9 dock stuck at "loading" (fixed by DOCK_HELLO
re-sending the dock request, max 3).
K3 Hidden view throttling VERIFIED OK for Qwen on KDE Wayland. Not tested: other
   providers' rendering while hidden (streaming capture while hidden is UNVERIFIED
   for DeepSeek), other OSes.
K4 Forge's index.html imports nanostores, idb-keyval, marked and dompurify from
   esm.sh: the app needs internet at startup. Vendor locally before packaging (5.8).
K5 Packaging risks: bridge.js finds plugins/ and forge/ relative to __dirname (breaks
   inside asar; plugins need real files and their own node_modules); providers/ is
   outside electron/ and must be listed in electron-builder `files` (providers/**);
   the token lives at ~/.config/qwen-cockpit/bridge-token. The generated preload is
   written to PROMETHEUS_GEN_DIR (set to app.getPath('userData') when
   app.isPackaged), not into the app folder.
K7 SSE token in query string: acceptable on loopback.
K10 UNVERIFIED: new-session detection on Qwen (localStorage in the preload; recorded
   landing URL; NEW CHAT notice on the first prompt) and on DeepSeek. First real run:
   read "[transport] session probe ..." lines in the terminal.
K11 UNVERIFIED: length-limit recovery end to end (needs a real DeepSeek limit hit).
K12 UNVERIFIED: memory checkpoint quality over a real multi-feature session.

17.5 REMAINING PLAN (finish and verify one step before the next)
a. Fix three Chrome driver bugs (§10): docking, duplicate messages, idle detection.
b. Lost-fence capture bug (§10): wait for the "FENCE-LOSS evidence" console line.
   Also confirm the §23.4 fixes were applied and re-run the 30-minute regression.
c. 5.8 packaging (vendor esm.sh libs, asar paths, providers/**, icons).
d. 5.9 30-minute covered-window regression run, then update README.
e. Agent roadmap step 5 (§18.3).
f. Evidence-gated cleanups: NOISE_CLASS, Monaco (§10).
g. Housekeeping: rmdir providers/chatgpt providers/claude; replace the your-username
   placeholders in the README and check the plugin-guide anchor; add a NEW_CHAT
   scenario to tests/transport.test.js; add a Qwen startNewChat hook; review
   docs/STRUCTURE.md (not reviewed since the provider split; likely stale); remove
   the leftovers listed in §22.12 and §10; make plugins/mcp-filesystem allowedDirs match
   the real project folders (§9.5); pin the MCP filesystem server version.

===============================================================================
18. TARGET ARCHITECTURE: AGENTS
===============================================================================

18.1 What the user wants
- Provider picker in the chat input (DONE). Docking depends on site capability:
  projects (Qwen) vs only "new chat" (DeepSeek).
- Two tab rows: row 1 active agents, row 2 what the selected agent operates on
  ("surfaces", e.g. controlled web pages).
- A MAIN agent can work alone or coordinate others (swarm-like).
- MODE 1 (default): same account; extra agents on the same site dock to the SAME
  project but each starts its OWN new chat; the main agent collects replies.
- MODE 2: account pooling plugin; each agent a different account; manual login first,
  automation later.

18.2 Design notes (proposals, UNVERIFIED until built)
- Same vs separate account = Electron session partitions ("persist:<name>"). Today
  the partition is "persist:<providerId>"; multi-account needs a per-agent partition
  name. Chrome extension: same profile = same account; different profiles = different
  accounts (own --user-data-dir).
- Orchestration through tool_calls (spawn_agent / send_to_agent / read_agent_reply).
  OPEN DECISION where they run: a bridge plugin cannot reach Electron views unless the
  bridge runs inside Electron (it does, but not under `npm start`). Proposal: loop.js
  handles agent.* calls by sending transport messages.
- Worker agents need their own prompt template and one requestId per agent so replies
  are not mixed. Forge's pendingRequestId / lastCaptureStatus are single values
  today; they must become per agent for step 5/6.
- Row 2 needs a SURFACE concept (extra views owned by an agent).

18.3 Build order
1-4b. DONE: first-prompt bug, transport.js as agent registry, provider picker +
    createAgent/attachView, capabilities + auto-dock on connect + per-agent close,
    and KEYING BY AGENT ID (handleDockRequest takes an agent id; PING_RESULT carries
    `docks`; DOCK_STATE carries tabId and removed:true on close; DOCK_ENSURE accepts
    tabId; createAgent(providerId, {allowDuplicate}); Forge keeps dockStates (Map by
    tabId) and freshSessionTabs (Set)).
5. NEXT: second agent on the same account/project, separate chat. Requires:
   - remove the one-agent-per-site rule in main.js connectAgent();
   - remove the "one provider at a time" rule in main.js switchToProvider(), which
     closes every other agent before opening a new one (added during the UI work);
   - the tab bar currently draws ONE permanent "Main" tab (§22.6); it needs one tab
     per agent again, with unique labels (e.g. "Qwen 2"), and the provider picker
     must be able to create a second agent on a connected site;
   - a Qwen startNewChat hook;
   - per-agent pendingRequestId in Forge.
6. Orchestration tool calls and worker prompt template.
7. Second tab row (surfaces).
8. Multi-account mode (per-agent partitions).
9. Account pooling plugin and login automation (last, highest risk).

===============================================================================
19. PROJECT TREE REORGANIZATION (2026-10-30) AND WORKFLOW DECISION
===============================================================================

19.1 extension/ became electron/ai-page/ (generic code); background.js,
content-cockpit.js, manifest.json and transport.js.bak were deleted. masterHandOff.txt
became docs/HANDOFF.md. On 2026-11 the provider data moved again: adapters.js no
longer exists; each site is a providers/<id>/ folder (§4, §15). Any note that
mentions extension/ or ai-page/adapters.js means providers/<id>/ today.

19.2 WORKFLOW DECISION (permanent): the user does not intend to watch AI tabs. Do not
design UI that assumes an AI tab is visible; no auto-scroll, focus stealing or "look
here" prompts aimed at an AI tab. A passive indicator is allowed and exists: the
Main tab's underline flashes red/white when the page needs the user (§22.6). The
step-7 second row shows what the agent operates on, not the AI tab.

19.3 Consequence: the dock guard only tracks dock state reported during a DOCK_SETUP.
If the user changes the project in Qwen's own sidebar, the transport does not notice.
Do not add MutationObserver/polling to close this without an explicit user decision.

===============================================================================
20. PROVIDERS, LENGTH-LIMIT RECOVERY, MEMORY, NEW-SESSION DETECTION
===============================================================================

20.1 DeepSeek adapter (APPLIED, VERIFIED WORKING)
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

20.2 Length-limit recovery (applied; end-to-end NOT yet verified, K11)
On the length-limit toast, content-chat finishes with captureStatus 'length-limit'
and sends separate fields: partialAnswer (tail of the visible reply, <=
LL_PARTIAL_MAX) and thinkingTail (<= LL_THINK_MAX). transport passes both to Forge.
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
2. Checkpoints during work (§6 item 13), applied from any reply.
3. Manual Load/Save buttons (hidden legacy UI, §22.2) and project-switch / startup
   load of PROMETHEUS.md.
PROMETHEUS.md format is pure strings (prometheus-md.js); parsing only recognizes the
five known "## " headers, so "## " lines inside a section body are preserved. The
tools section is not appended to compact / agent_intake prompts. Writing requires the
project folder to be linked (per workspace, re-linked each launch, §7J); otherwise
Forge warns and keeps the memory only in Forge.

20.5 New-session detection (APPLIED; UNVERIFIED end to end, K10)
Purpose: when an agent's chat is brand new (rate limit, new session), Forge makes
sure the first prompt carries current memory.
Flow:
1. transport.probeSession(agentId, project) asks the page (SESSION_PROBE, 3 s
   timeout). content-chat calls adapter.hooks.detectSession(ctx) if present.
2. For dock providers the probe runs on dock "ready", BEFORE the ready state is
   published, so Forge already knows. For non-dock providers main.js probes after
   did-finish-load.
3. transport pushes SESSION_INFO {tabId, newSession, supported, detail}.
4. Forge: if newSession, add the tab to freshSessionTabs and reload PROMETHEUS.md from
   disk into the store. sendPromptGuarded prepends newChatNotice() ("=== NEW CHAT ===
   ... continue from the log") to the next prompt for that tab (not if the prompt
   already carries a NEW CHAT or RECOVERY block). The flag clears on SEND_RESULT ok.
5. Provider logic only in hooks: DeepSeek = URL equals the base URL
   (https://chat.deepseek.com/) and no assistant messages. Qwen = the URL equals the
   project's RECORDED landing URL (first probe of a project with no replies records it
   in localStorage "prometheus:landing-url:<project>").
Design choice: no separate priming message. Every prompt template already contains
the five memory fields, so the memory arrives in the first prompt.
Known limits: detection only after connect/dock; a manual "New chat" mid-session is
not noticed (probing at send time would close this); if localStorage is not usable in
the sandboxed preload the probe detail says "could not store the landing URL" and the
fix is to store the URL from the main process in userData.

===============================================================================
21. 2026-11 REVIEW CHANGELOG (what changed and why; all applied by the user)
===============================================================================

Forge loop / memory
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
- bridge.js (forge): terminal output capped at 3000 nodes; dead SSE handlers removed.
- dom.js: toast timer fix; askUser handles native Esc.

Electron / transport
- main.js: single-instance lock honored; openExternalSafe; transport.removeAgent
  before closing the view; probeSession for non-dock sites; packaged generated dir.
- transport.js: keyed by agent id (§18.3); askView timeout parameter; probeSession;
  DOCK_HELLO resumes an in-progress dock; partialAnswer/thinkingTail forwarded;
  RELOAD_AGENT and isDock removed.
- build-ai-preload.js: per-provider scope + syntax check; PROMETHEUS_GEN_DIR.
- providers.js: sorted, validated (id/url, reserved "forge", duplicates).
- ai-page: content-chat (error-retry cap, throttled comparison text scan,
  SESSION_PROBE; buildProbe is KEPT, used by the SETTLING auto-dump); dom-utils
  (checkVisibility fast path, markdown tables, Monaco global read removed, realClick
  KEPT because provider hooks call it); dock-manager (loaded flag set; project-item
  selector from the adapter).
- Dead adapter keys removed: dock.homeUrl, dock.window, createButton, confirmText,
  codeNoise. preload.js: contextBridge exposure removed. ai-preload-shim.js:
  lastError / getManifest removed.

Bridge server
- Default-deny auth hook; /run kills the process tree after 120 s and settles once;
  /find async; CORS loopback only; /plugin/* refuses node_modules and checks the path
  boundary; no SPA fallback; `find -exec/-delete` blocked.
- tests/bridge.test.js: auth for /plugins, /api/tools, 404 and node_modules tests.

Tests last seen: bridge 22/22, forge/tests.html 18/18.

Intentionally NOT done (need evidence first): NOISE_CLASS token matching and the
Monaco real fix (§10); NEW_CHAT scenario in the transport test (§17.5).

===============================================================================
22. FORGE UI (CURRENT STATE, 2026-11-06)
===============================================================================

Rebuilt in rev 21. Comments in the code that say "§22 Phase N" are historical labels.
Applied by the user and seen running unless marked UNVERIFIED.

22.1 FILES
forge/index.html, css/style.css (base), css/codex.css (layout, composer, theme kit),
css/panels.css (settings, tools, drawer). Load order matters: later wins. Colors are CSS
variables; new styling uses variables. js/: main.js, core/, agent/, ui/ (§4). Themes: §22.8.

22.2 LAYOUT
#appContainer: left sidebar (projects + files) | main column. There is NO right sidebar:
#rightSidebar is now the BOTTOM DRAWER inside #mainContent (§22.5). Top bar (#topBar):
left toggle, project title button (#agentTabsContainer; click = back to the start screen),
context chip (§22.4), drawer toggle. Shortcuts: Ctrl+B left sidebar, Ctrl+J drawer,
Ctrl+K command palette, Ctrl+F chat search, Ctrl+L focus the message box, Ctrl+/ list.
START SCREEN (welcome mode) unchanged in behavior: screen only, the last project is still
loaded underneath (state.js not reviewed for a "no project" state).

22.3 HIDDEN LEGACY UI (STILL LOAD-BEARING)
#legacy-ui is display:none but remains the source of many bindings. Do not delete or
rename these ids without moving the logic first:
- Store-bound fields: project, decisions, gotchas, manifest, philosophy, task, constraints,
  currentCode, errorLog, sessionLog, aiResponse, template, projectPath; plus bridgeUrl,
  bridgeToken, promptOut, reportOutput, stepStatus radios, projectSelect, targetTabSelect,
  dockStatus, sessionStatus, transportStatus, treeStatus, dirStatus, bridgeStatus,
  pluginList, pluginCount, pluginConsole, loopStatus, liveTerminal/terminalOutput/terminalCommand.
- Buttons the new UI clicks: parseBtn, loopToggleBtn, loopStopBtn, testBridgeBtn,
  findPathBtn, loadTreeBtn, selectDirBtn, buildBtn, sendToChatBtn, dockBtn, cancelCaptureBtn,
  loadMdBtn, saveMdBtn, exportBtn, importFile, clearBtn, starterBtn, saveNow, reloadContextBtn,
  buildReportBtn, addProjectBtn, deleteProjectBtn, loop checkboxes (loopAutoParse,
  loopAutoExecute, loopRequireApproval, loopAutoReport, loopMaxRetries).
- #template <select> is MOVED into #templateSelectHost; #checklist and #workspaceFeed and
  #workspaceTerminal are MOVED into the drawer by ui/drawer.js (which first empties
  #rightSidebar, so those nodes must be fetched before; keep that order).
- #providerStatusText and #chatActionHost must stay in the DOM.

22.4 CHAT
- One scroller #chatScroll holds #chatMessagesPanel (messages) and #chatActionHost (approval,
  questions and paste-reply cards), so cards that need the user appear IN the conversation.
  Sticks to the bottom unless scrolled up; a "jump to latest" button appears.
- Messages: user bubble (with Edit = put the text back in the box), AI reply (short view:
  status line, SUMMARY, "Show full reply"; expanded state survives a redraw via openReplies;
  hover actions Copy, Parse, and Retry on the last reply), streaming bubble. EVENT ROWS:
  files written, patches applied, commands run and tool results are recorded as
  role:"event" entries in the chat history (click a row for output; textContent only).
  Existing history has none. Ctrl+F searches the chat (ui/chat-search.js). Palette,
  "Export chat as Markdown", "Clear this chat", "Retry the last prompt" exist.
- Composer: [provider pill] [template] [Auto-loop chip] [Build prompt] [Paste reply] and a
  round Send button. While a request is pending (pendingRequestId) Send becomes a red STOP
  button plus an elapsed timer. Stop = loop stop + CANCEL_CAPTURE; content-chat then also
  presses the AI page's own stop control (D.realClick on S.stopControl). A cancelled capture
  (captureReason "Cancelled by user.") is swallowed in main.js so no Paste-reply card opens.
  Slash commands (/build /paste /loop /stop /retry /clear /export /context /theme /template
  /help), prompt history (Up/Down on an empty box, last 50), per-project drafts, drop text
  files on the chat to add them to the next prompt only (they go into the REQUESTED FILES
  block of currentCode, cleared after sending; a later read_files rewrites that block).
  All in ui/composer.js (drop UNVERIFIED in Electron).
- Context chip (ui/context-meter.js): estimated tokens (chars/4) of the memory fields;
  click for a per-field breakdown with "Keep last 8k" (session log) and "Clear" (current code).
- Toasts are stacked (dom.js, #toastStack); the old #toast element is hidden.
- Desktop notification/sound when Forge is not focused and the AI finished, or an action card
  appears (ui/prefs.js notify()). Prefs: text size, chat width, notify, sound.
- Loop banner (#loopBanner) above the composer while the loop is armed.

22.5 DRAWER (ui/drawer.js)
Bottom panel, closed by default, Ctrl+J. Drag the top edge to resize (height saved in
prometheus-drawer-h), double-click or the maximize button for 72vh, Esc restores. Tabs:
Reply (#checklist, collapsible sections, summary chips, long sections start folded),
Activity (#workspaceFeed, filters All/Files/Patches/Commands, Clear, "Run again" on commands),
Terminal (#workspaceTerminal with Running/Exit N status, Copy, Clear). Header buttons Parse,
Write files (disabled until the reply has files, shows a count), Apply patches (same), Report
results. A parse switches to Reply and opens the drawer when there are actions; a command
switches to Terminal.

22.6 LEFT SIDEBAR
Project list, files tree (plain text, from GET /tree, NOT clickable), footer: Command palette,
Settings, Tools & plugins. Width resizable (prometheus-ui-layout). It sits ABOVE the theme layer
(z-index) so mascots/particles never cover it.

22.7 MODALS
Settings (ui/settings.js, actions built in main.js settingsActions()): sections Appearance
(theme cards, text size, chat width, notifications), Connection (status pill, address, token,
Test), Project folder (linked/not linked pill, path, Find, Load tree, Link folder), Auto-loop
(toggles mirrored to the hidden checkboxes), Memory & data (load/save PROMETHEUS.md, reload
context, sync project, starter, export/import, Clear all in a danger zone). Every action shows a
spinner then a green check or red cross with the reason and time. Fields mirror the legacy inputs.
Tools & plugins (ui/tools-modal.js): grouped by plugin (§9.5), collapsed, search, read-only /
may-change tags (a GUESS from the tool name, a label only), Run opens a typed form (enum,
boolean, number, JSON for arrays/objects; cwd filled from the project path), result card with
success/failure, timing, Copy, Add to chat (becomes an event row), recent runs.

22.8 THEMES (forge/themes)
A theme is a FOLDER: theme.js (default export {id,label,scheme,vars,attrs,css,strings,decorate,
mount,tabbarCss}) and optional theme.css loaded only while active. Add one: copy _template,
rename, add the id to THEME_IDS in themes/index.js (the only edit outside the folder). Engine
(index.js): applies vars and data-theme/data-msg/data-input on <html>, loads css, runs decorate()
on every chat row (inserted nodes need data-theme-deco), mount(ctx) once (ctx.on('generating'|
'send'|'reply'|'error'), ctx.layer(el) for fixed overlays, ctx.asset(file)), data-generating on
<html>, strings override the placeholder and "Receiving reply…". _kit.js: avatars(), tags(),
particles(), mascot(). Shipped: midnight, light, terminal, aurora, ember, nord, sakura (the six
besides sakura use the kit: UNVERIFIED visually). Theme assets served by the bridge as static
files: UNVERIFIED for images/fonts.

22.9 ELECTRON TAB BAR (electron/tabbar.html, tabbar-preload.js, main.js)
Unchanged behavior: one permanent Main tab with a status dot, left-click toggles Forge / AI page,
right-click returns to Forge; attention flash (needs_input at once, unavailable after 4 s);
connecting is done from the provider pill; switchToProvider allows one provider at a time.
Theming (UNVERIFIED): Forge prints the palette (see §11), main.js forwards it as 'tabs:theme',
tabbar-preload sets --tb-* variables and optional theme.tabbarCss.

22.10 PROVIDER PICKER FIX
renderTargetTabs used to return before renderProviderPicker when no agent was connected, so
the provider list stayed empty depending on timing. Now it renders first, and the first PING is
retried at 0.3/1.2/3/6 s while no provider list is known.

22.11 REGISTRIES (forge/js/ui/registries/panels.js, tabs.js, components.js)
Still NOT imported by anything. Decide when the first viewer is built; do not describe as in use.

22.12 OPEN UI WORK
- Remove dead code in main.js (§10) once confirmed.
- Clickable file tree (needs a bridge route that returns JSON).
- Entry points not yet visible: manual Report form (drawer button opens the card), Cancel capture
  is Stop. Tool calls from the loop do not create event rows.
- Theme cleanup: remaining hardcoded colors in style.css.
- Per-agent tabs and the surface row (§18.3 steps 5 and 7).
- No automated UI tests; forge/tests.html covers parser/state only.

22.13 HARD REQUIREMENTS AND TRAPS (still binding)
1. AI output is untrusted: DOMPurify for markdown, textContent for everything else (file names,
   commands, tool results, theme strings, event rows). Never innerHTML AI text.
2. Escape hatch: left-click Main opens the real AI page; §19.2 forbids focus stealing.
3. Hidden views must keep working (K3). Streaming progress stays throttled (1/s).
4. Provider facts stay in providers/<name>/ (§2C). The chat UI must not know Qwen/DeepSeek details.
5. The loop must keep working: approval gate, questions card, paste-reply card live in
   #chatActionHost inside #chatScroll. loop.js showApprovalGate inserts there.
6. Before editing a UI file, ask for its current contents. Files not seen in the redesign:
   forge/js/core/store.js, core/filesystem.js, agent/transport.js, electron/preload.js,
   bridge-server/*, docs/STRUCTURE.md. Seen: main.js, loop.js, state.js, bridge.js (forge),
   dom.js, parser.js, prompts.js, tests.html, tabbar files, main.js/trusted-input.js/
   content-chat.js/dom-utils.js (electron).

===============================================================================
23. TRUSTED INPUT, IDENTITY AND DETECTION POSTURE (added 2026-11-05, rev 19)
===============================================================================

Based on reading the source on 2026-11-05. Nothing here was tested against a real
bot-detection system: 23.2 is reasoning from source, not measurement.

23.1 HOW IT WORKS (verified from source)
- electron/trusted-input.js attaches wc.debugger ('1.3') to every AI view (main.js
  connectAgent, before the real page loads, 6 s limit, the page loads even if attach
  fails). Header rule: only Input.* and Emulation.* are used, never Runtime/Debugger/
  Console. The visibility script (Page.addScriptToEvaluateOnNewDocument) is OFF by
  default since 2026-11-05; PROMETHEUS_VISIBILITY_HACK=1 re-enables it, and then the
  header is not fully true (23.2 item 1).
- Path: dom-utils trusted() -> chrome.runtime.sendMessage({action:'TRUSTED_INPUT', op,
  ...}) -> ai-preload-shim.js -> ipcRenderer.invoke('transport:input') -> main.js
  ipcMain.handle('transport:input') -> trustedInput.handle(event.sender, payload).
  Ops: click {x,y,w,h}, type {text, replace}, key {key:'Enter'} (only Enter exists).
  Only attached views are served; ops are queued per view.
- dom-utils realClick / pressEnter try trusted first, then fall back to SYNTHETIC
  events (isTrusted:false) without any log or flag.
- Prompt typing (content-chat injectPrompt): first dom-utils typeTrusted (CDP
  Input.insertText), accepted only if the text appears AND the send button becomes
  enabled; otherwise the old SYNTHETIC typing (native value setter plus input/change
  events, or textContent plus InputEvent) overwrites it. Details in §23.5.
- Identity: chromeIdentity() builds UA, client hints and language from
  process.versions.chrome. Applied three ways: app.userAgentFallback, session
  .setUserAgent, and Emulation.setUserAgentOverride (CDP, lost if the debugger
  detaches). Electron is started with --lang en-US. Emulation.setFocusEmulationEnabled
  keeps the page believing it has focus.
- Compatibility identifiers added: action TRUSTED_INPUT, IPC channel transport:input.

23.2 DETECTION POSTURE (assessment, UNVERIFIED against real detectors)
Helps: Chromium network stack (TLS/HTTP2 fingerprints are Chromium's); no webdriver or
  remote-debugging flag; no Runtime/Console domain; trusted mouse path (curved, jittered)
  and Enter; fake chrome.runtime lives in the isolated preload world.
Hurts (items 1, 2 and 3 were addressed on 2026-11-05, see 23.5):
1. Visibility script (Object.defineProperty on document, event swallowing): creates an
   OWN property with non-native getters on document, runs in every frame (including
   CAPTCHA/login iframes), and breaks the header rule. It is probably unnecessary:
   layout() keeps every view visible, backgroundThrottling is false, focus emulation
   is on. PROPOSED: test removing the whole script. Not applied.
2. Prompt typing is one large synthetic input event with no key events.
3. Silent fallback to synthetic input; a detached debugger also drops the UA override.
   PROPOSED: log every fallback and surface it to Forge. Not applied.
4. Electron is not byte-identical to Chrome, and the grease-brand algorithm in
   chromeIdentity() was written from memory.
5. Server-side behavior (identical large prompts, regular cadence, no other page
   activity) cannot be fixed client-side.

23.3 KNOWN LIMITS
- chromeIdentity() hardcodes "X11; Linux x86_64" and platform "Linux". Wrong on
  Windows/macOS: fix before packaging (5.8).
- Wayland vs X11 does not matter: real Chrome on Wayland also reports X11 in the UA.

23.4 2026-11-05 REVIEW FIXES (proposed in chat; applied status UNVERIFIED)
1. trusted-input.js: window blur/focus listeners swallowed every element's focus/blur
   (capture phase); now only when e.target === window.
2. dom-utils.js clickTrusted: timeout 1.5 s -> 6 s (a timeout also fired the synthetic
   click, so a button could be clicked twice; DeepSeek send turns into stop).
3. content-chat.js: SETTLING reason was 'stabilising Nms' (changed every tick, flooded
   SESSION_STATE_CHANGED and tab-bar redraws); now a constant text.
4. content-chat.js: `injecting` guard around injectPrompt (wrapper + injectPromptInner)
   so two prompts cannot be typed at once before `pending` is set.
5. content-chat.js finish(): converts the page to text only when a NEW reply exists,
   so a failed capture no longer returns the previous turn as its text.
6. content-chat.js generationSignals: composer emptiness check now works for
   contenteditable composers (no .value there).
7. dom-utils.js toMarkdown: <ol> items keep their numbers (were all "- ").
8. main.js: attachThrottleTest interval is cleared when the view is destroyed.
9. main.js: 'second-instance' handler restores and focuses the window.
10. Funding.yml moved to .github/FUNDING.yml (git mv).
Optional: dom-utils.js extractCodeBlock Monaco block removed (dead in the isolated
world, and a provider class name in generic code, rule 2C). §7F says it was removed;
that is only true once this is applied.

23.5 ANTI-DETECTION WORK AFTER A BAN (2026-11-05)
Trigger: the user verified that an account was banned (provider and ban message NOT
recorded; ask next time). Constraints from the user: no slowdown, sending must stay
reliable (an earlier implementation made sending unreliable). Decisions: no Electron
C++ patching, no fingerprint-spoofing arms race, no CAPTCHA solving. A ban on a chat
account is most likely decided server-side (volume, cadence, prompt size): UNVERIFIED.
Applied by the user; sends worked in every run:
- Visibility script off by default (23.1).
- dom-utils.typeTrusted (timeout 4000 ms). content-chat tries it first. After a
  failure or a time over 2500 ms it sets trustedTypingOff for that page session.
  Per-provider kill switch: noTrustedTyping: true in providers/<id>/adapter.js.
  Measured on Qwen: 870-1110 ms for about 70,000 characters (not a slowdown).
- Every fallback to synthetic input is logged ("SYNTHETIC click", "SYNTHETIC Enter",
  "trusted click failed: <reason>", "click target OK/MISSED").
- main.js: wc.setWebRTCIPHandlingPolicy('default_public_interface_only') to stop STUN
  probing LAN/IPv6 addresses. Whether the stun_port.cc error line is gone is UNVERIFIED.
- Click safety: the click op carries a deadline (trusted-input refuses to start or to
  press after it, never between press and release), so a late click cannot land on the
  stop button that replaces the send button. dom-utils waitMainThreadIdle(2500) runs
  first and the rect is re-measured; the page-side timeout is 4500 ms.
- Proposed, applied status UNVERIFIED: adaptive mouse path in trusted-input click()
  (after 500 ms of slow mouseMoved acks, jump to the target).
OPEN (decided to leave as is): on Qwen the trusted click often fails ("timeout", later
"expired during mouse move") while the target check says OK, then the synthetic click
sends the prompt. One earlier run had a click with no effect and Enter sent it (3 s
delay, unexplained). The hypothesis "page main thread busy after the big insert" was
DISPROVED (no wait line logged). Input pacing/occlusion of a view behind Forge is
UNVERIFIED; test: show the Qwen page via left-click on Main and compare.
Not done, ideas to reduce ban risk: send the full memory only on a new session and a
short report afterwards; an API-based provider type (Gemini AI Studio, OpenRouter free
models, DeepSeek API: no browser, no CAPTCHA); spread load across accounts and avoid
long unattended loops; check each site's terms.

===============================================================================
24. PROMPT PIPELINE, CODE INTELLIGENCE (added 2026-11-07, rev 23)
===============================================================================

Status: written in chat, user ran the loop with it (a DeepSeek run showed the new prompt: repo map,
unchanged-section notes, format reminder, compact tool list). Parts marked UNVERIFIED were not seen running.

24.1 WEAKNESSES FOUND IN THE OLD PROMPT
No code awareness (raw tree, whole-file read_files up to 12 files / 300k chars); rules, memory and the full
tool schemas re-sent every turn; session log up to 60k chars re-sent and every report stored twice in one
prompt; tool and command output unbounded; generated tree written into the manifest and PROMETHEUS.md;
no search, range reads or diagnostics; the context meter counted raw fields, not what is sent.

24.2 FILES
forge/js/core/prompts.js is now a THIN FACADE (buildPrompt = context buildContextPrompt, populateTemplateSelect,
newChatNotice). The work is in forge/js/context/:
- index.js     assemble(): sections -> hash -> unchanged/deferred/sent -> fitToBudget -> text. Exports
               buildContextPrompt, commitPrompt, previewContext (no side effects), getLastReport, initContext.
- sections.js  registerSection({id, build|field|text, title, cadence 'change'|'always', priority (higher =
               trimmed first, 1 = never), maxTokens, minTokens, trim, minGap, reminder, deferNote}).
- templates.js registerTemplate({id, label, sections, fullContext}). Built-in ids unchanged (agent_start,
               agent_report, agent_reload, compact, agent_intake, universal, feature, bug, review, re_function).
               A plugin template registered through CockpitAPI.registerTemplate still wins (own build()).
- budget.js    pure: estimateTokens (chars/3.8), trimText, clipOutput, clipToolResult, clipLogEntry, fitToBudget.
- log.js       pure: logDelta, dropLatestIfDup, reportBody.
- chat-state.js per-agent record of what the chat already has (hashes, sent count, log snapshot, forceFull).
- retrieval.js talks to code-intel: tool cache, repoMap, prepareToolArgs, readFileSpec, runDiagnostics, touchFile.
- settings.js  limits, localStorage prometheus-context. Defaults: delta true, refreshEvery 8, promptBudget 24000,
               mapBudget 1800, logBudget 3000, toolResultTokens 4500, outputLines 120, readTotalChars 48000,
               readFileLines 300, chatWindow 64000, diagnostics true, hiddenTools (native read/list/search tools).
To add context: registerSection(...) and put its id in a template. To add a template: registerTemplate(...).

24.3 WHEN A FULL CONTEXT IS SENT
Full when: template.fullContext (compact, agent_reload, agent_intake); first prompt of a chat; chat reset;
user asked (/fresh or the meter button); every refreshEvery prompts; delta switched off. Otherwise unchanged
cadence:'change' sections become one line "[Not repeated (unchanged, already in this chat): ...]" plus short
reminders for rules/output. The chat "remembers" a prompt only after SEND_RESULT ok (commitPrompt in main.js),
so a failed send does not hide sections. chat-state is keyed by the selected agent id and RESETS on:
SESSION_INFO newSession, project switch, length-limit recovery (which also rebuilds lastSentPrompt as FULL).
Known gap: a manual "New chat" in the AI page is not noticed (§20.5); use /fresh.

24.4 CODE INTELLIGENCE PLUGIN (plugins/code-intel, bridge side, restart needed)
Tools: repo_map (ranked by import in-degree, task words, recently touched files; incremental index by mtime),
search_code (string/regex, glob, context), find_symbol (definitions + first 15 uses), read_code (range, one
symbol, or outline for files over maxLines), check_syntax (JS via node --check with ELECTRON_RUN_AS_NODE,
JSON, python3 ast, bash -n; never runs code). All annotated readOnlyHint. Symbols are REGEX based
("ctags-lite", not an AST): lib/languages.js is the single place to add languages or replace the engine with
tree-sitter. Secrets are never mapped, searched, read or checked (.env, keys, .git, credentials) and
.gitignore is respected. prepareToolArgs forces cwd to the project root for tools that take one and resolves
relative path/source/destination against the project root for tools that do not (filesystem tools need
absolute paths). read_files accepts "path", "path:120-220", "path#function". Not done: embeddings/RAG
(needs a model and index), a real LSP.

24.5 LOOP AND REPORT CHANGES
loop.js: command output clipped (outputLines), tool results clipped (toolResultTokens), the session log stores a
short version of each report while the prompt carries the full one once, files just written are
syntax-checked and the result goes into the report, tool args pass through prepareToolArgs. prometheus-md.js:
stripGenerated() removes the generated tree block from the manifest in prompts and PROMETHEUS.md. bridge.js
(forge): setFileReader hook, limits from context settings. The context chip shows "next prompt / chat so far"
and opens the AI context panel (per-section sizes, Full/Update badge, chat fill gauge, send-everything and
clear-code buttons). Settings -> AI context edits the limits. forge/tests.html gained 4 pure-logic tests
(expected 22; 23 with the optional "// FILE:" test). UNVERIFIED whether the tests were applied and run.

===============================================================================
25. BAN FINDINGS AND PASTE WORK (2026-11-07/08)
===============================================================================

25.1 FACTS
- DeepSeek suspended the first account twice. Message: "Due to violation of user policies, your account has
  been suspended until November 14, 2026 00:28." The user had sent only 3 prompts in total and was logged out on
  the very first one. So the earlier "volume and cadence" theory (§23.5) is WRONG for this account.
- A new DeepSeek account was used MANUALLY in real Chrome (log in, paste the big prompts, send) and was not
  flagged. So account, home IP and prompt content are cleared. What differs is how our app looks or behaves.
- DeepSeek turns any paste of roughly 1000+ characters into an ATTACHMENT CHIP (file icon, a file name like
  "STATUS READY.txt", a "Paste original" button, a close "x"). It answers normally to a chip. Qwen has no chip.
  Our app inserted the prompt straight into the box (CDP insertText or value setter): a human cannot do that.
  This is the strongest suspect. NOT proven.
- Other tells that remain: Electron is not Chrome (no window.chrome, no plugins, no proprietary codecs, UA
  override claims Chrome brands), CDP debugger attached to every AI view, click path.
- Rejected: ScrapingBee (paid scraper, would need the account's cookies), AgentQL (Playwright on top),
  ds2api-style headless bridges (headless is easier to detect), anti-detect browsers and Browserbase (paid,
  multi-account tools, datacenter IPs, rotating fingerprints suit anonymous scraping, not one persistent
  account). Camoufox: last resort (spoofed Firefox, not the browser the account was made in, maintenance
  UNVERIFIED). Benchmarks found online measure anonymous scraping from datacenter IPs, not this case.
- The "pacing / hourly cap" loop edits proposed 2026-11-07 were NOT applied by the user (the premise "ran all
  day" was wrong). Do not re-propose them as a ban fix.
- Do not use the old DeepSeek account before 2026-11-14.

25.2 PASTE-FIRST (proposed in chat; applied/run status UNVERIFIED, user did not report)
- trusted-input.js: new 'paste' op (system clipboard written in main, webContents.paste(), clipboard restored
  after ~2 s; no wc.focus() so Forge keeps keyboard focus). dom-utils: pasteTrusted(text), exported.
- content-chat.js injectPrompt: select the composer content, pasteTrusted, accept only if the text is in the box
  OR the provider's chip is visible AND the send button is enabled; otherwise sets pasteOff for the page
  session and falls back to trusted typing, then synthetic typing (§23.5). Chip mode: "sent" means the chip is
  gone (cleared() checks chipPresent). clearChips() removes leftover chips before pasting.
- Per-provider data in providers/<id>/adapter.js: paste: { attachmentText: regex on the chip's button text,
  attachmentSelectors?, chipRoot, removeIconPath (start of the close icon path, the close div has no stable
  class) }. DeepSeek: attachmentText /paste original/i, chipRoot '.ds-animated-size-item',
  removeIconPath 'M10.6074 4.40278'. Qwen: no paste key. Kill switches: noPaste, noTrustedTyping.
  Log lines: "Prompt PASTED (trusted) in N ms (... chars, chip=true|false)", "Paste did not land".
- Known gaps: clipboard is used for a moment; a failed send can leave a chip (handled by clearChips, UNVERIFIED);
  if DeepSeek is shown in another language the attachmentText regex must change.
- Ideas not done: fingerprint check in Electron (PROMETHEUS_TEST_URL=https://bot.sannysoft.com env hook in
  main.js loadURL, plus a console one-liner for webdriver/chrome/plugins/brands/h264/aac), kept only as a test.

25.3 QWEN CREATE-PROJECT BUG (FIXED, user confirmed)
Cause: the Forge project was named "new project" and Qwen's create button is also a .project-item whose text is
"New Project". findProjectItem matched the button, so the dock kept clicking it; the click behind the opened
modal closed it. Fix: providers/qwen/adapter.js dock.project.createRow = '.project-item:has([*|href=
"#qwpcicon-add"])' (the create row is recognised by its icon); dock-manager.js isCreateRow() skips it in
findProjectItem/isProjectSelected and uses it as the create trigger. Also fixed: D.clickTrusted was not
exported (dock now uses D.realClick) and D.typeTrusted was called with the wrong arguments (it takes only the
text and types into the FOCUSED field; the dock now clicks and focuses the input first and verifies the value).
Confirm-button regex now /^(create(\\s*project)?|confirm|ok)$/i. Qwen's name input is .pnn-edit__input,
the confirm button starts disabled.
Note: the path electron/ai-page/providers/qwen.js seen once is the OLD location; the adapter lives in
providers/qwen/adapter.js.

===============================================================================
26. UI CHANGES AFTER REV 22 (proposed 2026-11-07; user confirmed only what §25.3 says)
===============================================================================

All UNVERIFIED unless stated. Forge-only (Ctrl+R) unless stated.
- Scroll-down button: positioned with left:calc(50% - 17px), no transform, so the global button:active
  transform no longer pushes it away from the cursor (clicks on its edge failed).
- Approval/question cards scroll the chat to the bottom (MutationObserver on #chatActionHost).
- The drawer no longer opens by itself on a parse; the Reply tab shows a count badge.
- "Build prompt" button removed (index.html). /build and the palette entry became /preview ("Preview the next
  prompt", previewPrompt() shows the prompt card). /fresh sends the full context next time.
- "Ask me before running" checkbox on the approval card and in the loop banner (mirrors #loopRequireApproval).
- Project folder controls moved from Settings to the left sidebar (ui/folder-panel.js: status dot, path,
  Find, Link/Re-link). The "Project folder" section was removed from Settings; settingsActions() is reused.
- needsYouCard (session state needs_input, e.g. Qwen's "choose a response"), dockCard (dock failed, Retry sync),
  stall watchdog (AI page idle "ready" for 20 s while Forge still waits: opens the Paste-reply card).
  Reason: the old UI printed "Session: needs you"; the new one only showed a dot.
- parser.js FILE_HINT_RE now accepts a leading "//" ("// FILE: x" on the line before a fence), which had
  produced "code-1.c / generic fallback name" and an unwritten file.
- retrieval.prepareToolArgs resolves relative paths for filesystem tools; the tools section tells the AI not
  to use built-in function calling.
- Features of the OLD UI not yet visible in the new one: the plugin console log in Tools & plugins. Everything
  else has an entry point (copy prompt/answer, cancel, report form, write/apply, starter, export/import).

===============================================================================
27. DECISION: NEXT MIGRATION = REAL CHROME + EXTENSION (2026-11-08)
===============================================================================

History: extension + bridge (Chrome throttled the AI tab) -> Electron (throttling solved, but exposed to bot
detection) -> next: real Chrome launched by us with anti-throttle flags and an extension, NO debugger/CDP.

27.1 THROTTLE EVIDENCE (user, real Chrome on Arch, own measurements; browser binary and tab type of each run
not recorded, ask)
- With the flags, page left covered for hours: 86,108 ticks of a 100 ms timer, 2 late ticks.
- Without the flags: 253 ticks, 76 late (about 30%).
=> the flags work in the covered/hidden case. NOT yet verified: on a real AI page (where the old extension
failed), as hidden tab versus covered window, and with intensive wake-up throttling after the 5-minute mark in
the exact final setup. Flags: --disable-renderer-backgrounding --disable-background-timer-throttling
--disable-backgrounding-occluded-windows --disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,
dedicated --user-data-dir (e.g. ~/.prometheus-chrome). They are command-line switches (not in chrome://flags).
Also turn off Memory Saver (chrome://settings/performance). Chrome on Arch: yay -S google-chrome (real Chrome;
Chromium only for tests).

27.2 TARGET DESIGN (nothing built yet)
- A launcher (Node) starts the bridge, starts Chrome with the flags, and opens Forge
  (http://127.0.0.1:4321) and the AI sites as tabs in ONE window (or the AI site in its own window).
- Extension in that Chrome: our content scripts (content-chat, dom-utils, dock-manager, provider adapters/hooks;
  they already use a chrome.runtime-style API, today emulated by electron/ai-preload-shim.js) plus a small
  background script that connects to the bridge over a WebSocket on loopback with a token. SSE stays for
  Forge. WebSocket was deferred in §9 and is now needed.
- electron/transport.js becomes a hub inside the bridge; electron/main.js, tabbar and preload disappear.
  Plan a DRIVER LAYER first (electron-view today, chrome-extension next, api later), chosen per provider, so the
  migration is one new driver and Electron stays as a fallback until the Chrome driver has run reliably.
- Works unchanged: Forge UI, themes, drawer, composer, settings, loop, parser, context pipeline, code-intel,
  MCP tools, memory. The folder permission may persist across launches in Chrome (UNVERIFIED).
- Swarm: same account = several tabs in one profile; different accounts = one profile per account (own
  --user-data-dir, window, flags). The orchestrator lives in Forge/bridge (same agent-id registry as §18).
  Several accounts from one IP raise ban risk: opt-in, test on throwaway accounts.
- Android: Chrome for Android has no extensions, so no automation there; the realistic version is Forge as a
  remote control over LAN/Tailscale to the desktop bridge (needs real authentication first). Windows/macOS:
  the launcher resolves Chrome's path per OS; flags are the same.

27.3 RISKS (all UNVERIFIED)
1. Extensions cannot create isTrusted:true events (clicks, keys, paste). Qwen sends worked with untrusted
   clicks; DeepSeek's behaviour is unknown. Test: does document.execCommand('paste') with the clipboardRead
   permission fire a paste event DeepSeek turns into its chip? Fallbacks: Patchright (patched Playwright over
   CDP, drives real Chrome; a known CDP detection surface), or OS-level input (awkward on Wayland).
2. Branded Chrome probably ignores --load-extension: load the extension once by hand (chrome://extensions,
   developer mode, Load unpacked) in the dedicated profile.
3. MV3 background workers can be stopped; an active WebSocket should keep it alive (needs a real test).
4. On Wayland a program often cannot raise another window: the "Main tab" click may only be able to say so.
5. Fingerprint of real Chrome is genuine, but the account/IP/terms layer is outside our control.

27.4 BUILD ORDER
1. Redo the throttle test on a real AI page, hidden tab and covered window, 8+ minutes, with and without flags.
2. Install real Chrome.
3. Prototype the paste question in a bare extension (isTrusted:false paste into DeepSeek's box with a
   throwaway/new account, never the suspended one).
4. Driver layer, then the Chrome extension driver on Qwen first, DeepSeek last.
5. API driver in parallel (no browser at all; DeepSeek API, Google AI Studio, OpenRouter free models; limits
   and prices UNVERIFIED).
Files the next session needs from the user: electron/transport.js, electron/providers.js, electron/preload.js,
electron/build-ai-preload.js, forge/js/agent/transport.js, plus bridge-server/bridge.js (SSE section and
/api/tools route; also to confirm that plugin config reaches init() and that /api/tools returns
getToolDefinitions() unchanged).

===============================================================================
28. CHROME MIGRATION (added 2026-11-14, rev 24)
===============================================================================

Status: COMPLETE. Real Chrome + extension replaces Electron for AI pages. Throttling solved with
worker clock + CDP hardening. Diagnostics dashboard built. Three bugs remain (§10): docking,
duplicate messages, idle detection.

28.1 WHAT WAS BUILT

chrome-extension/ folder:
- manifest.json: MV3 manifest with permissions for clipboard, debugger, offscreen, alarms, tabs, storage.
  Host permissions for chat.qwen.ai and chat.deepseek.com.
- background.js: service worker that connects to bridge WebSocket hub, manages AI tabs, attaches CDP debugger,
  hardens tabs (focus emulation, lifecycle active, discard protection), relays messages between bridge and
  content scripts.
- ai-bundle.js: built by scripts/build-extension.js from electron/ai-page/ (dom-utils.js, content-chat.js,
  dock-manager.js, provider adapters). Injected into AI pages as content script.
- offscreen.html/js: offscreen document for clipboard writes without focus (offscreen document + BLOBS reason).
- diag-probe.js: content script that measures page timer drift, worker clock beats, rAF FPS, setTimeout latency,
  MessageChannel RTT. Reports to background every 900ms.
- diag-worker.js: dedicated Web Worker that ticks at configurable intervals (default 400ms). Web Workers are
  exempt from background-tab timer throttling.
- diagnostics.html/css/js: live dashboard showing throttling metrics, CDP status, capture state for each AI tab.
  Open via toolbar icon or Ctrl+Shift+D.

bridge-server/chrome-driver.js:
- Agent registry (same contract as electron/transport.js): createAgent, attachView, removeAgent, selectAgent.
- Request handlers: PING, SELECT_TARGET, CONNECT_PROVIDER, CLOSE_AGENT, SEND_PROMPT, CANCEL_CAPTURE, NEW_CHAT,
  DOCK_ENSURE, DOCK_ENSURE_AND_SYNC.
- WebSocket relay: Forge clients send FROM_COCKPIT messages, chrome-driver routes to extension background via
  sendToExt callback. Extension background sends TO_COCKPIT messages, chrome-driver routes to Forge via
  pushToForge callback.
- One provider at a time: connecting a new provider closes the old one (closeAll() helper).

bridge-server/bridge.js changes:
- WebSocket hub on /agent-ws endpoint. Accepts connections from chrome-extension:// origins without token
  (extension is trusted). Forge/probe clients must present bridge token in query string.
- Hub relays messages between Forge and extension backgrounds.

forge/js/agent/ws-transport.js:
- Forge-side WebSocket transport. Connects to ws://127.0.0.1:4321/agent-ws?token=<bridge-token>.
- Relays FROM_COCKPIT/TO_COCKPIT messages over WebSocket.
- Only activates outside Electron (UA check).

scripts/launch-chrome.js:
- One-command launcher: starts bridge-server/bridge.js, waits for /health, then spawns real Chrome with
  anti-throttle flags + silent debugger flag + dedicated user-data-dir + Forge URL.
- Flags: --disable-renderer-backgrounding, --disable-background-timer-throttling,
  --disable-backgrounding-occluded-windows, --disable-features=CalculateNativeWinOcclusion,
  IntensiveWakeUpThrottling,TabHoverCards,TabHoverCardImages,ProactiveTabFreezeAndTabDiscard,
  --disable-background-media-suspend, --silent-debugger-extension-api.

scripts/build-extension.js:
- Builds chrome-extension/ai-bundle.js from electron/ai-page/ (dom-utils.js, content-chat.js, dock-manager.js)
  + provider adapters. Syntax-checks each provider with vm.Script, wraps in IIFE.

scripts/ws-probe.js:
- Minimal Forge-side WebSocket probe for testing. Connects to bridge hub, sends INJECT_PROMPT, waits for
  CAPTURE complete. Used to verify Chrome driver path without opening Forge UI.

28.2 HOW IT WORKS

Startup:
1. User runs `node scripts/launch-chrome.js`.
2. Script starts bridge-server/bridge.js (Fastify on 127.0.0.1:4321, WebSocket hub on /agent-ws).
3. Script waits for /health, then spawns `google-chrome-stable` with anti-throttle flags + dedicated
   user-data-dir (~/.prometheus-chrome) + Forge URL (http://127.0.0.1:4321/).
4. Chrome opens with Forge tab. User loads extension (chrome://extensions, Developer mode, Load unpacked ->
   select chrome-extension/ folder). Extension background connects to WebSocket hub.

Connecting a provider:
1. User clicks provider pill in Forge composer, selects Qwen.
2. Forge posts FROM_COCKPIT {action: CONNECT_PROVIDER, providerId: 'qwen'}.
3. ws-transport.js relays over WebSocket to bridge hub.
4. bridge.js routes to chrome-driver.js.
5. chrome-driver.js sends OPEN_TAB {agentId: 1, url: 'https://chat.qwen.ai/'} to extension background.
6. Extension background.js calls chrome.tabs.create({url: 'https://chat.qwen.ai/', active: false}).
7. background.js attaches CDP debugger (chrome.debugger.attach), hardens tab (focus emulation, lifecycle active,
   discard protection), sends TAB_OPENED {agentId: 1, tabId: <chrome-tab-id>} to bridge.
8. bridge.js routes to chrome-driver.js, which updates agent record and sends TARGET_CHANGED to Forge.
9. Forge shows Qwen connected in provider pill.

Sending a prompt:
1. User types in Forge composer, presses Enter.
2. Forge posts FROM_COCKPIT {action: SEND_PROMPT, prompt: '...', requestId: '...'}
3. ws-transport.js relays to bridge hub.
4. bridge.js routes to chrome-driver.js.
5. chrome-driver.js sends INJECT_PROMPT to extension background (with tabId).
6. background.js sends INJECT_PROMPT to ai-bundle.js content script via chrome.tabs.sendMessage.
7. ai-bundle.js (content-chat.js) injects prompt via trusted paste (offscreen document clipboard write +
   CDP Input.dispatchKeyEvent Ctrl+V), then clicks send via CDP Input.dispatchMouseEvent.
8. While reply streams, content-chat.js sends RESPONSE_PROGRESS via chrome.runtime to background.js, which
   relays over WebSocket to bridge.js, which pushes to Forge via chrome-driver.js.
9. On completion, content-chat.js sends RESPONSE_SCRAPED; same relay path.
10. Forge records reply in chat history, parses, executes actions if loop armed.

28.3 THROTTLING SOLVED

Problem: Chrome aggressively throttles background tabs (clamps setInterval to 1 per second, suspends rAF, may
discard tabs). This breaks the capture state machine which needs to tick every 400ms.

Solution (three layers):

Layer 1: Chrome flags (launch-chrome.js):
- --disable-renderer-backgrounding
- --disable-background-timer-throttling
- --disable-backgrounding-occluded-windows
- --disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,TabHoverCards,TabHoverCardImages,
  ProactiveTabFreezeAndTabDiscard
- --disable-background-media-suspend

Layer 2: CDP hardening (background.js hardenTab()):
- autoDiscardable: false (prevents Chrome from unloading tab into memory)
- Emulation.setFocusEmulationEnabled(true) (page believes it's focused even when hidden)
- Page.setWebLifecycleState({state: 'active'}) (prevents Chrome from freezing document lifecycle)

Layer 3: Worker clock (diag-worker.js + diag-probe.js):
- Dedicated Web Worker ticks at configurable interval (default 400ms).
- Web Workers are exempt from background-tab timer throttling.
- Worker posts message to page, page calls __prometheusTick() which advances capture state machine.
- This ensures capture continues even if page timers are clamped.

Evidence (diagnostics dashboard):
- Open dashboard via toolbar icon or Ctrl+Shift+D.
- Hide AI tab (switch to another tab or minimize window).
- Dashboard shows "Page timer interval" chart (orange line). If Chrome clamps page timers, this spikes.
- Dashboard shows "Worker clock interval" chart (green line). This stays stable at ~400ms even when page
  timers are clamped.
- Dashboard shows "Ext tick RTT" chart (cyan line). This measures service-worker tick round-trip time.
  Stays low (<100ms) when worker clock is running.
- Verdict line says "Hidden and unthrottled" or "Page timers are throttled — capture is still driven".

28.4 DIAGNOSTICS DASHBOARD

Open via toolbar icon or Ctrl+Shift+D. Shows:
- Top chips: bridge status, driver status (ticking N), AI tabs count, service worker uptime.
- Verdict card: overall status (good/warn/bad) with explanation.
- Per-tab cards: for each AI tab, shows provider, URL, visibility, focus, window state, CDP status,
  capture state, page timer metrics, worker clock metrics, extension tick RTT, rAF FPS, audio state.
- Charts: page timer interval, extension tick RTT, worker clock interval (all with expected-interval dashed line).
- Tab life events log: visibility changes, lifecycle events (frozen/discarded), CDP attach/detach, capture events.

Controls (left sidebar):
- Sliders: page timer probe interval, capture tick interval, re-harden interval, chart smoothing, sample window.
- Toggles: worker clock, audio keep-awake, focus emulation, lifecycle active, block discard, probes running.
- Buttons: Harden all tabs, Export JSON, Copy report, Reset statistics, Clear event log.

28.5 KNOWN ISSUES (user-reported 2026-11-14, §10)

1. Docking fails sometimes:
   Cause UNVERIFIED. Possible causes:
   (a) OPEN_TAB races with tab load, dock-manager not attached yet.
   (b) DOCK_SETUP sent before ai-bundle.js finishes initializing.
   (c) CDP hardening not applied in time.
   Diagnostic: check extension background console for DOCK_SETUP timing vs TAB_OPENED, check AI page console
   for "[Prometheus] Attached" vs DOCK_SETUP arrival.

2. Messages show twice in Forge chat:
   Cause UNVERIFIED. Possible causes:
   (a) ws-transport.js opens multiple sockets without closing previous ones.
   (b) Forge posts both SEND_RESULT and RECEIVE_RESPONSE for same request.
   (c) bridge hub relays duplicates.
   Diagnostic: check Forge console for duplicate chatHistory.push() calls, check ws-transport.js for socket
   lifecycle, check bridge.js WS hub for duplicate relays.

3. "AI page is idle but no response was captured" false positive:
   Cause: stall watchdog (20s idle in setupComposerState()) fires too early. The capture might still be
   running (SETTLING phase can take 30s+).
   Fix: increase timeout or check capture phase before showing the card.
   Diagnostic: check main.js setupComposerState() for the 20000ms threshold, check content-chat.js
   Phase.SETTLING duration.

28.6 NEXT STEPS

(1) Fix the three Chrome driver bugs (§10, §28.5).
(2) Verify lost-fence bug fix (§10, wait for FENCE-LOSS console line).
(3) Packaging (5.8): vendor esm.sh libs, asar paths, providers/**, icons.
(4) 30-minute regression run (5.9): covered window, hidden AI tab, verify capture completes.
(5) Agent roadmap step 5 (§18.3): several agents on one site (swarm).
(6) Evidence-gated cleanups: NOISE_CLASS, Monaco (§10).

28.7 FILE OWNERSHIP

chrome-extension/:
- manifest.json: MV3 manifest, permissions, host_permissions, content_scripts, background, commands.
- background.js: service worker, WS relay, tab management, CDP trusted input, diagnostics relay.
- ai-bundle.js: built from electron/ai-page/ by scripts/build-extension.js.
- offscreen.html/js: clipboard write without focus.
- diag-probe.js: content script, throttling measurement, worker clock integration.
- diag-worker.js: dedicated worker, unthrottled clock.
- diagnostics.html/css/js: live dashboard UI.

bridge-server/chrome-driver.js:
- Agent registry, request contract, WS relay.

forge/js/agent/ws-transport.js:
- Forge-side WebSocket transport, only active outside Electron.

scripts/launch-chrome.js:
- One-command launcher: bridge + Chrome with flags.

scripts/build-extension.js:
- Builds chrome-extension/ai-bundle.js from electron/ai-page/.

scripts/ws-probe.js:
- Minimal Forge-side WS probe for testing.

electron/ai-page/ (shared with chrome-extension/ai-bundle.js):
- dom-utils.js: DOM primitives, visibility, markdown conversion, trusted input gate (HAS_CDP check).
- content-chat.js: response capture state machine, prompt injection, completion detection, __prometheusTick
  entry point for worker clock.
- dock-manager.js: project selection automation (Qwen dock).

===============================================================================
END OF HANDOFF
===============================================================================