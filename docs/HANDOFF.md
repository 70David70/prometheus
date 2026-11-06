PROMETHEUS — MASTER ENGINEERING HANDOFF
=======================================
Revision: 20
Updated: 2026-11-05
Status: Stage 5 (Electron migration) largely complete. The agent registry is keyed
by AGENT ID. Provider code lives in providers/<name>/. The Forge UI overhaul (§22)
is DONE: new three-column layout, start screen, tabbed workspace, action cards in
the chat. Remaining Stage 5 work: 5.8 (packaging), 5.9 (30-minute regression run).
Next feature work: roadmap step 5 (several agents on one site, §18.3).
Trusted input (CDP), browser identity and detection posture: §23 (added rev 19).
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
(§22 for the UI, §20 for providers/memory, §18 for agents).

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

===============================================================================
4. CURRENT REPOSITORY AND MODULE OWNERSHIP
===============================================================================

qwen-manual-Harness/
├── package.json               # root scripts (electron:dev, test:transport, start, dev)
├── bridge-server/             # Fastify backend, 127.0.0.1:4321, runs INSIDE Electron main
│   ├── bridge.js              # auth hook, /run, /read, /tree, /find, SSE, plugin host, static Forge
│   ├── plugin-loader.js       # scans plugins/, validates manifests, resolves dependencies
│   └── plugin-registry.js     # capability / tool registry
├── electron/                  # desktop shell
│   ├── main.js                # window, tab bar, Forge view, one view per agent, auto-dock,
│   │                          # session probe, attention (alert) logic
│   ├── preload.js             # Forge-side shim: FROM_COCKPIT/TO_COCKPIT <-> IPC
│   ├── transport.js           # AGENT REGISTRY: send/capture, dock state, session probe (tested)
│   ├── providers.js           # auto-loads providers/*/metadata.js (sorted, validated)
│   ├── ai-preload-shim.js     # fake chrome.runtime for AI pages (routes TRUSTED_INPUT, §23)
│   ├── trusted-input.js       # CDP trusted click/key + Chrome identity, per AI view (§23)
│   ├── build-ai-preload.js    # builds ai-preload.generated.js (gitignored, rebuilt every start)
│   ├── tabbar.html / tabbar-preload.js   # the 40px strip above Forge (§22.6)
│   └── ai-page/               # generic code injected into every AI view
│       ├── dom-utils.js       # visibility, Markdown conversion (incl. tables), code blocks, composer
│       ├── content-chat.js    # response-capture state machine, SESSION_PROBE, human-check detection
│       └── dock-manager.js    # generic project-sidebar sync driven by adapter.dock
├── providers/                 # ALL provider-specific knowledge
│   ├── qwen/      metadata.js, adapter.js, dom-hooks.js
│   ├── deepseek/  metadata.js, adapter.js, dom-hooks.js
│   └── chatgpt/, claude/      # EMPTY folders; rmdir them or fill with metadata.js
├── forge/                     # web UI served by the bridge
│   ├── index.html, css/style.css, tests.html
│   └── js/ main.js (UI + glue, large), store.js, state.js, prompts.js, parser.js,
│         bridge.js, filesystem.js, loop.js, transport.js (seam), prometheus-md.js,
│         dom.js, panels.js / tabs.js / components.js (registries, NOT wired, §22.8)
├── plugins/                   # example-tool, git-auto-commit, mcp-filesystem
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

Prompt/response path:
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
E. Anti-throttling (DONE): three Chromium switches before app ready +
   backgroundThrottling:false on every view. Verified, §17.4 K3.
F. Because the bridge runs inside the Electron main process, anything that blocks the
   bridge freezes the whole window. Use async fs and kill process trees.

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
   -exec/-delete` blocked.
E. Dock automation: COMPLETE for Qwen (adapter.dock + dock-manager.js). Per-agent. If
   the page document is replaced mid-dock, the new document's DOCK_HELLO makes the
   transport re-send DOCK_SETUP (max 3 retries). Verified by the user.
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
STAGE 5 Electron migration: IN PROGRESS, see §17 (authoritative).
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
P3 MCP child process may be orphaned if the app is killed hard.
P3 DeepSeek class-hash fragility: bd74640a (send), _52c986b (stop), db183363 (action
   row). First place to look if the DeepSeek adapter breaks.
P3 NEW-SESSION detection only runs after connect/dock. A manual "New chat" in the
   middle of a session is not noticed (§20.5).
P3 Memory checkpoints can replace a field with a worse one; the compact template has
   line limits, the checkpoint rule does not. Watch the first updates.
P3 Bridge command whitelist includes interpreters; still a guardrail only.
P3 localStorage inside the sandboxed Qwen preload is UNVERIFIED (§20.5).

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

A. Run (Electron starts the bridge in-process; port 4321 must be free)
   One time: systemctl --user disable --now qwen-bridge
   Every run: npm run electron:dev
   In the app: Forge opens on the start screen. Open Settings (left sidebar footer),
   paste the bridge token and click Test bridge, set the project path, and link the
   project folder (re-link after every launch, §7J). Pick a project, then use the
   provider button in the chat input to connect a site; Qwen auto-docks to Forge's
   current workspace.
   Forge-only changes (index.html, style.css, forge/js/*): Ctrl+R in Forge is
   enough. Changes under electron/ or providers/: restart the app.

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

C. After changing a provider folder: restart the app (the preload is rebuilt on
   start; a provider with a syntax error is skipped with a console message).
D. After changing parser.js: run forge/tests.html.
E. After changing plugins: restart, open Tools & plugins and check the tool count.
F. Greps: always exclude electron/ai-preload.generated.js.

===============================================================================
13. DEBUGGING PROTOCOL FOR FUTURE SESSIONS
===============================================================================
(Condensed; the longer original is in git history.)
1. Follow rule 2F. Name the runtime first: Forge page, Electron main, or an AI view.
2. Ask for real output: Forge DevTools console (Ctrl+Shift+I or F12 with Forge
   focused), the terminal that runs `npm run electron:dev`, and the AI view's own
   DevTools when the problem is inside a provider page.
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

build-ai-preload.js discovers folders alphabetically, syntax-checks each provider's
adapter+hooks with vm.Script, and wraps each in its own function so one broken
provider (or a clashing top-level const) cannot break another. Generic code
(content-chat.js, dom-utils.js, dock-manager.js, transport.js, main.js, Forge) must
never contain a provider URL, class name, or behavior. Provider facts still found in
generic code are bugs; fix by moving them here.

===============================================================================
16. FINAL GUIDANCE TO THE NEXT AI
===============================================================================

Think like an engineer joining a project with real user data, real provider drift,
and a working but fragile automation surface. The user's central goal is a
dependable, extensible local tool that uses free chat interfaces for real
development work without API credits.

Current state: the Electron shell, tab bar, Qwen and DeepSeek providers, plugin/MCP
system, loop, memory system, tests, and the redesigned Forge UI all work and were
used by the user. The foundation was reviewed and hardened in 2026-11 (§21).

Likely next work, in order: (1) confirm the 2026-11-05 fixes (§23.4) and the lost-fence
bug (§10, waiting for a FENCE-LOSS console line), (2) 5.8 packaging and 5.9 regression
run (§17.5; identity is Linux-only, §23.3), (3) roadmap
step 5, several agents on one site (§18.3), (4) UI follow-ups (§22.9).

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
Arch Linux, KDE Plasma, Wayland. Electron ^45.0.0. UNKNOWN whether native Wayland or
XWayland; test with --ozone-platform=wayland|x11 only if a display bug appears. The
old systemd service qwen-bridge must stay disabled.

17.3 WHAT IS DONE
5.1 Electron shell: bridge started via require() in main.js; Forge served over HTTP at
    127.0.0.1:4321. Single-instance lock stops a second instance. The bridge was
    deliberately NOT merged into IPC.
5.2 Anti-throttling: COMPLETE and verified.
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
a. Lost-fence capture bug (§10): wait for the "FENCE-LOSS evidence" console line.
   Also confirm the §23.4 fixes were applied and re-run the 30-minute regression.
b. 5.8 packaging (vendor esm.sh libs, asar paths, providers/**, icons).
c. 5.9 30-minute covered-window regression run, then update README.
d. Agent roadmap step 5 (§18.3).
e. Evidence-gated cleanups: NOISE_CLASS, Monaco (§10).
f. Housekeeping: rmdir providers/chatgpt providers/claude; replace the your-username
   placeholders in the README and check the plugin-guide anchor; add a NEW_CHAT
   scenario to tests/transport.test.js; add a Qwen startNewChat hook; review
   docs/STRUCTURE.md (not reviewed since the provider split; likely stale); remove
   the leftovers listed in §22.9.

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
  name.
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
22. FORGE UI (CURRENT STATE, 2026-11-04)
===============================================================================

Comments in the code that say "§22 Phase N" or "Step N" are historical labels from
the build-up; the sections below describe what exists.

22.1 LAYOUT
Three columns inside #appContainer: left sidebar (Explorer) | main column | right
sidebar (Workspace). Two 5 px resize handles (#resizerLeft, #resizerRight): drag to
resize, double-click to reset; widths are clamped (left 200-560, right 280-720) and
saved in localStorage "prometheus-ui-layout". Widths are the CSS variables
--sidebar-width and --right-sidebar-width. The top bar (#topBar) holds the two
sidebar toggles (inline SVG icons) and the project title button (#agentTabsContainer
hosts it; clicking it closes the project and returns to the start screen).

START SCREEN (welcome mode): the app always opens on it with both sidebars closed:
flame logo, "Prometheus", buttons New project and Settings, and a list of projects
(last used first). Choosing a project (here, in the sidebar, or by creating one)
leaves welcome mode, opens the left sidebar and refreshes the file tree. Welcome mode
is SCREEN ONLY: the last-used project is still loaded underneath (docking, memory
load, store). Not changed because state.js was not reviewed for a "no current
project" state.

22.2 HIDDEN LEGACY UI (STILL LOAD-BEARING)
#legacy-ui is display:none but remains the source of many bindings. The visible UI
presses its buttons or mirrors its inputs. Do not delete or rename these ids without
moving the logic first:
- Inputs/fields bound to the store: project, decisions, gotchas, manifest, philosophy,
  task, constraints, currentCode, errorLog, sessionLog, aiResponse, template,
  projectPath; plus bridgeUrl, bridgeToken, promptOut, reportOutput, stepStatus
  radios, projectSelect, targetTabSelect, dockStatus, sessionStatus, transportStatus,
  treeStatus, dirStatus, bridgeStatus, pluginList, pluginCount, pluginConsole,
  loopStatus, liveTerminal/terminalOutput/terminalCommand.
- Buttons the new UI clicks or whose handlers it reuses: parseBtn, loopToggleBtn,
  loopStopBtn, testBridgeBtn, findPathBtn, loadTreeBtn, selectDirBtn, buildBtn,
  sendToChatBtn, dockBtn, cancelCaptureBtn, loadMdBtn, saveMdBtn, exportBtn,
  importFile, clearBtn, starterBtn, saveNow, reloadContextBtn, buildReportBtn,
  addProjectBtn, deleteProjectBtn, and the loop option checkboxes/inputs
  (loopAutoParse, loopAutoExecute, loopRequireApproval, loopAutoReport,
  loopMaxRetries).
- The #template <select> is MOVED into the chat input bar (#templateSelectHost).
- #checklist (parsed-reply sections) is MOVED into the right sidebar's Reply pane.
Settings modal (openSettingsModal): bridge URL, token, Test bridge, project path,
Find by name, Load project tree, Link folder for writing files. Its fields mirror the
legacy inputs and dispatch input/change events so the existing listeners save.
Tools & plugins modal (openToolsModal): reads the cards loadPlugins() rendered into
#pluginList, a Run button presses the matching hidden button, plus the plugin log.
Features that currently have NO visible entry point (legacy UI only): Export/Import/
Clear all, Load starter, PROMETHEUS.md Load/Save buttons, "Reload Context", Cancel
capture, Dock & Sync, manual Report Results form, per-block Copy/Download buttons are
visible in the Reply pane only. Add entry points when the user asks.

22.3 CHAT AREA
- User messages: bubble with the typed text; "View full generated prompt" expander
  shows the whole prompt. Automatic reports show a label ("Action report sent to the
  AI", "Saving project memory…").
- AI replies are SHORT by default (summarizeReply / fillAssistantBubble in main.js):
  status line ("NEED_INFO · 2 files · 1 command"), the SUMMARY text (or the first 500
  characters of plain text if the reply has none) and a "Show full reply" details
  toggle. While streaming: only "Receiving reply… N characters" and the summary once
  it appears. All markdown goes through DOMPurify. An expanded full reply collapses
  when the chat re-renders (known limit).
- Chat history persists per project in IndexedDB.
- Input bar: provider pill [status dot][name] (click = choose/connect a provider,
  right-click = close the current AI page via CLOSE_AGENT), template picker, Build
  prompt, Paste reply, Send. Enter sends, Shift+Enter newline. The "Agent ready" text
  under the input is hidden by CSS (#providerStatusText must stay in the DOM because
  renderProviderStatus() writes to it); the dot color and its tooltip carry the state.
- Typing a new task resets the template to agent_start if it was agent_report or
  compact (the loop leaves it on agent_report after a report).
- Action cards appear in #chatActionHost above the input (class .action-card):
  1. Approval gate (loop.js showApprovalGate): lists every file/patch/tool/command
     that will run; "Approve & run" or "Pause loop". Built with textContent only.
  2. Questions card (main.js showQuestionsCard): Q1/A1 pairs for NEED_INFO replies;
     "Send answers" goes through buildAndSendReport. Shown with the loop on or off.
     It cuts the text at the first JSON-looking line as a safety net.
  3. Paste-reply card (showPasteReplyCard): opens by itself when a capture is failed
     or partial, and from the "Paste reply" button. "Use this reply" replaces the
     half-captured chat message (or adds one), stores it as aiResponse, then clicks
     the hidden Parse button so the loop continues from it.
  Stale approval and question cards are removed when a new reply is processed.
- Loop banner (#loopBanner, above the input): visible while the loop is armed; shows
  the live loop status text and a Stop button. The right sidebar's Auto-loop button
  turns green "Auto-loop: ON" (kept in sync with a MutationObserver on the hidden loop
  controls, because the loop can stop itself).

22.4 RIGHT SIDEBAR (WORKSPACE)
- Top: response action buttons (2x2): Parse reply, Write files, Apply patches,
  Auto-loop. (Build prompt lives in the chat input.)
- Two tabs, Reply and Activity (setupWorkspaceTabs). Reply = #checklist (parsed
  sections, run/write/apply buttons). Activity = feed of files written, patches
  applied and commands run (CockpitAPI events fileWritten / patchApplied /
  commandExecuted; runCommand now emits commandExecuted). A dot on a tab marks news
  while another tab is open. A parse switches to Reply; if the reply has files,
  patches or commands, the sidebar opens itself.
- The terminal is NOT a tab: it is docked at the bottom of the sidebar on every tab
  (#workspaceTerminal, height --terminal-height, 220px) with Clear and Maximize.
  Maximize makes it a fixed overlay of 70vw x 70vh; Esc restores. A starting command
  opens the sidebar. bridge.js drives it through window.showWorkspaceTerminal /
  appendWorkspaceTerminal (defined in main.js initWorkspacePanel).

22.5 LEFT SIDEBAR (EXPLORER)
Project list on top (click a row to open it; "⋯" menu: Rename, Delete with confirm;
"+ New project"; footer buttons Settings and Tools & plugins). Below it, the file tree
of the project folder: GET /tree?cwd=<projectPath>&depth=3 rendered as plain text
lines (textContent). It refreshes after files are written, patches applied, commands
run, project switch, bridge auth, project-path change, and the ↻ button. It needs the
bridge token and "Path for commands" (projectPath) to be set; otherwise it shows a
message with a button to open Settings. The linked writing folder is not enough (the
browser does not expose its full path). The tree is NOT clickable.

22.6 ELECTRON TAB BAR (electron/tabbar.html, tabbar-preload.js, main.js)
- One permanent "Main" tab (no per-agent tabs yet, §18.3 step 5) with a status dot
  (ready/busy/needs_input/unavailable). Left-click Main toggles between Forge and the
  selected agent's real AI page; right-click Main returns to Forge. There is no
  separate "View AI page" button.
- switchToProvider() allows ONE connected provider at a time (it closes the others).
  Connecting is done from the provider pill in the chat input; the tab bar's own
  connect controls are hidden.
- ATTENTION FLASH: the underline under Main flashes red/white (1 s, hard steps) when
  the selected agent's state is needs_input (immediately: comparison screen, human
  check) or unavailable (only after ATTENTION_DELAY_MS = 4000 so page loads do not
  flicker). The tooltip gives the reason. transport.js now calls onTargetChanged
  whenever the session state or reason changes, which redraws the tab bar. content-
  chat.js humanCheckReason() reports needs_input for large visible CAPTCHA frames
  (§10 P3). The old green/red status line at the top of Forge (document.body
  borderTop in bridge.js) was removed.
- Tab bar page has overflow hidden and a fixed 40px height (no scrollbar).

22.7 STYLING
style.css = the original rules (many still hardcoded colors, "legacy" selectors)
followed by appended override blocks (design pass, tabbed sidebar, resizers, terminal
dock, shortened replies...). Later rules win. Palette and sizes are CSS variables on
:root (--bg-*, --border-*, --text-*, --accent-*, --radius-*, --sidebar-width,
--right-sidebar-width, --chat-max-width, --terminal-height, --topbar-height). Button
classes: default neutral, .btn-primary (blue), .btn-ghost (borderless), .btn-block,
.icon-btn. Requirement kept: new styling uses variables, no new hardcoded colors.

22.8 REGISTRIES (forge/js/panels.js, tabs.js, components.js)
PanelRegistry, TabRegistry and ComponentRegistry singletons exist but NOTHING imports
them; the UI was built directly in main.js. They are the intended seam for future
viewers (3D, web preview, MCP surfaces). Decide when the first viewer is built:
either wire the layout/tabs through them or delete them. Do not describe them as
"in use".

22.9 OPEN UI WORK / LEFTOVERS
- Theme cleanup: move the remaining hardcoded colors in the old rules to variables and
  fold the appended override blocks into the base sections.
- Structured, expandable, clickable file tree (needs a bridge route returning JSON).
- Drag handle for --terminal-height; terminal height is fixed today.
- Entry points for the legacy-only features listed in §22.2 (Export/Import, Dock &
  Sync, Cancel capture, manual report form, PROMETHEUS.md Load/Save).
- Per-agent tabs and the second (surface) tab row: §18.3 steps 5 and 7.
- Welcome mode should become a real "no project open" state once state.js is reviewed.
- Small dead code: electron/tabbar-preload.js still builds the hidden connect controls;
  main.js sends an unused `showingProvider` flag to the tab bar.
- UI has no automated tests; forge/tests.html covers logic only.

22.10 HARD REQUIREMENTS AND TRAPS (still binding)
1. SECURITY: AI output is untrusted. Render AI markdown only after DOMPurify, and use
   textContent for everything else (file names, commands, questions, tree lines).
   Never innerHTML raw AI text.
2. ESCAPE HATCH: some situations need the real page: first login, captchas, Google
   sign-in, "choose a response" comparison screens, provider error cards, cookie
   banners. Left-click Main opens the AI page; the flash (§22.6) signals the need.
   §19.2 forbids auto-focus and "look here" nagging.
3. Hidden views must keep working (K3); streaming capture while hidden is UNVERIFIED
   for DeepSeek.
4. Streaming cost: progress messages stay throttled (1 per second) and carry only the
   active reply.
5. Provider facts stay in providers/<name>/ (§2C); the chat UI must not know
   Qwen/DeepSeek details.
6. The loop must keep working: the approval gate, questions card and paste-reply card
   all live in #chatActionHost; keep that container.
7. Before editing any UI file, ask the user for its current contents. Files the UI
   work never saw (ask before touching): forge/js/state.js, store.js, filesystem.js,
   forge/js/transport.js, electron/preload.js, docs/STRUCTURE.md.
   (electron/main.js, trusted-input.js, ai-preload-shim.js, ai-page/content-chat.js
   and dom-utils.js were reviewed 2026-11-05; still ask for the current file first.)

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