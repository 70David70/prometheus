PROMETHEUS — MASTER ENGINEERING HANDOFF
=======================================
Revision: 16
Updated: 2026-11-01
Status: Stage 5 (Electron migration) largely complete. The agent registry is now
keyed by AGENT ID (not provider). Provider code lives in providers/<name>/.
New-session detection, memory checkpoints, and the 2026-11 code review fixes
are applied. Remaining Stage 5 work: 5.8 (packaging), 5.9 (30-minute regression
run). Next feature work: roadmap step 5 (several agents on one site, §18.3).
See §17 for the authoritative Stage 5 state and §21 for the review changelog.
NEXT PLANNED WORK: a UI overhaul that shows the AI conversation inside Forge so
the user never needs to look at an AI tab (§22). Read §22 before starting it.
LICENSE: dual PolyForm (Noncommercial OR Small Business), see §2H.

PURPOSE OF THIS FILE
--------------------
Continuity document for future AI sessions working on Prometheus. Read it
before proposing or changing code. It records the product goals, architecture,
decisions, components, known defects, debugging lessons, test status, and roadmap.

The current source files and observed test results are authoritative. Whenever
a statement here disagrees with them, trust the source and fix this file. Update
this handoff whenever a finding is confirmed, a fix lands, a test changes status,
or an architectural decision is made. Mark anything unverified as UNVERIFIED.

NOTE ON PLACEHOLDERS: §8, §13 and §14 were reduced to one-line placeholders in an
earlier revision ("remains unchanged"). Their full text is in git history
(search the history of this file for "11-step debugging protocol"). Restore it
when convenient.

===============================================================================
1. PRODUCT IDEA AND ORIGINAL MOTIVATION
===============================================================================

Prometheus began as a workaround: the user has access to free AI chat websites
and wants real agentic workflows without paid model APIs.

    agentic work = plan -> act -> observe -> correct -> repeat

When a chat service has no agent API, Prometheus supplies local memory,
structured requests/responses, bounded file access, command execution,
verification, and a way to feed results back into the chat. The AI supplies
reasoning; Prometheus and the user supply tools, environment, observation, and
control.

It must remain a general tool, not installed inside any target project. Forge is
the workbench; target projects are separate directories the user selects.

===============================================================================
2. ENGINEERING PHILOSOPHY — NON-NEGOTIABLE GUIDELINES
===============================================================================

A. Reliability before new features
Do not expand capabilities while the current loop has unverified failure modes.
A feature is not complete because the happy path worked once. Define expected
behavior, failure behavior, and regression tests.

B. Small, evidence-driven changes
Inspect the actual current files before editing. One coherent change at a time.
Preserve uncommitted work; never reset, overwrite, or clean the repository
without explicit permission.

C. Extensibility through interfaces, not scattered special cases
Provider-specific selectors, URLs and state detection belong in
providers/<name>/ (adapter.js data, dom-hooks.js behavior, metadata.js). Generic
orchestration belongs in the core. Never hardcode a provider fact (a URL, class
name, project behavior) in main.js, transport.js, content-chat.js or Forge.
Do not hardcode plugin logic into the core.

D. Explicit state and explicit failure
Do not infer success from an empty error field, a visible composer, or an
AI-provided DONE. Unknown status must not silently become success.

E. Safe defaults and safety invariants
Keep command/path checks restrictive. Do not weaken bridge validation to let the
AI use blocked shell syntax. `new Function` plugin loading is not a sandbox. Keep
the bridge on loopback.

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
(`D.realClick`). Before deleting anything, grep for users across forge/,
electron/, providers/ and plugins/ (exclude electron/ai-preload.generated.js).
Say "unverified" about files you could not read.

H. License and ownership (decided 2026-11-01)
The repo is source-available, dual-licensed: PolyForm Noncommercial 1.0.0 OR
PolyForm Small Business 1.0.0 (user picks whichever applies). Goal: individuals
and small businesses are free, including selling what they build WITH Prometheus;
large companies must obtain a separate license from the author (acquirable code).
Consequences for future sessions:
- Do not copy GPL/AGPL or otherwise incompatible code into the repo.
- Keep sole copyright: the README says contributors agree the author may relicense.
- Do not suggest switching to MIT/Apache. Do not mention money in the README
  (user preference). .github/FUNDING.yml provides the sponsor button instead.
- Files: LICENSE (header + both official PolyForm texts, unmodified),
  README.md, .github/FUNDING.yml. All three are committed (not gitignored).

===============================================================================
3. PROJECT HISTORY
===============================================================================

Phases 0–7: single-file prompt helper -> modular ES-module frontend + MV3
extension transport + local Node bridge.

Phase 8: agentic loop (auto-parse, auto-execute, auto-report, approval gate,
retry counts, failure signatures / circuit breaker, explicit STOP).

Phase 9 (Reliability Sprint): expected exit codes, output verification, error
diagnosis; transport rewrite with requestId correlation and phase state machine;
context reload (`agent_reload`, `lastAgentState`); structural completion check;
full-loop regression with a multi-file app.

Phase 10: nanostores workspace store, marked-based AST parser, SSE push spine,
Qwen Dock popup, dock guard.

Phase 11: IndexedDB offloading of large fields; bridge moved to Fastify;
regression suites (tests/bridge.test.js, forge/tests.html); dead React-Fiber code
removed; Dock selectors moved into pure-data adapters.

Phase 12: plugin manifest loader, capability registry, Bridge and UI environment
hosts, AI-native `tool_calls`.

Phase 13: MCP client plugin (mcp-filesystem, 14 tools), async plugin init,
per-plugin node_modules, single-command startup.

Phase 14 / Stage 5: Electron migration. The MV3 popup was throttled by Chrome
when Forge was maximized; Electron gives control over throttling, a single window
with many views, and a single codebase. Details in §17.

2026-10-30: `extension/` reorganized into electron/ai-page/ (§19).
2026-10-31: DeepSeek provider, length-limit recovery, memory auto-compact (§20).
2026-11-01: full code review, provider folders, agent-id refactor, new-session
detection, memory checkpoints (§21).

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
│   ├── main.js                # window, tab bar, Forge view, one view per agent, auto-dock, session probe
│   ├── preload.js             # Forge-side shim: FROM_COCKPIT/TO_COCKPIT <-> IPC
│   ├── transport.js           # AGENT REGISTRY: send/capture, dock state, session probe (tested)
│   ├── providers.js           # auto-loads providers/*/metadata.js (sorted, validated)
│   ├── ai-preload-shim.js     # fake chrome.runtime for AI pages
│   ├── build-ai-preload.js    # builds ai-preload.generated.js (gitignored, rebuilt every start)
│   ├── tabbar.html / tabbar-preload.js
│   └── ai-page/               # generic code injected into every AI view
│       ├── dom-utils.js       # visibility, Markdown conversion (incl. tables), code blocks, composer
│       ├── content-chat.js    # response-capture state machine, SESSION_PROBE handler
│       └── dock-manager.js    # generic project-sidebar sync driven by adapter.dock
├── providers/                 # ALL provider-specific knowledge
│   ├── qwen/      metadata.js, adapter.js, dom-hooks.js
│   ├── deepseek/  metadata.js, adapter.js, dom-hooks.js
│   └── chatgpt/, claude/      # EMPTY folders; delete (rmdir) or fill with metadata.js
├── forge/                     # web UI served by the bridge
│   ├── index.html, css/style.css, tests.html
│   └── js/ main.js, store.js, state.js, prompts.js, parser.js, bridge.js,
│         filesystem.js, loop.js, transport.js (seam), prometheus-md.js, dom.js
├── plugins/                   # example-tool, git-auto-commit, mcp-filesystem
├── tests/                     # bridge.test.js, transport.test.js, transport.golden.json
└── docs/                      # HANDOFF.md (this file), STRUCTURE.md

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
5. In the AI view, the generated preload (shim + provider adapters/hooks +
   dom-utils + content-chat + dock-manager) injects the prompt and runs the phase
   state machine.
6. On completion, content-chat sends RESPONSE_SCRAPED; transport pushes
   RECEIVE_RESPONSE (with tabId, requestId, and for length-limit also
   partialAnswer and thinkingTail) to Forge.
7. Forge parses (parser.js), executes files/patches/commands/tool_calls (loop.js),
   builds an agent_report prompt, and sends it via sendPromptGuarded (the ONE place
   prompts are sent: session check, dock guard, NEW CHAT notice, requestId).
8. On STATUS DONE with auto-compact on, the loop sends the `compact` template
   and writes PROMETHEUS.md. The AI also checkpoints memory during long work (§6).

Trust boundaries:
A. AI output is untrusted input. Validate before executing. Tool handlers must
   validate their arguments. Parser: a shell block announced as a file
   ("# FILE:" first line or a FILE: hint) is a file, never commands.
B. The bridge is not a shell sandbox. Allowlist + dangerous-pattern blocklist are
   guardrails. `node -e`, `python -c`, `git config` are whitelisted, so a
   determined command can still do harm. Bridge is token-protected, loopback-only,
   and AUTH IS DEFAULT-DENY (§21).
C. AI-page preloads run in an isolated JS world: no React internals, no page
   globals (so `window.monaco` is NOT visible from preloads). Real page access
   would need webFrame.executeJavaScript (async) and explicit approval.
D. Plugin dependency isolation: each plugin has its own package.json and
   node_modules (Node does not resolve sideways).
E. Anti-throttling (DONE): three Chromium switches before app ready +
   backgroundThrottling:false on every view. Verified, §17.4 K3.
F. Because the bridge runs inside the Electron main process, anything that blocks
   the bridge freezes the whole window. Use async fs and kill process trees.

===============================================================================
6. AGENT PROTOCOL AND CONTRACTS
===============================================================================

Headers (markdown or plain text): STATUS, SUMMARY, ASSUMPTIONS / UNVERIFIED,
PLAN STEP, FILES, FIND/REPLACE, COMMANDS, MANUAL ACTIONS, VERIFICATION,
MACHINE BLOCK, plus QUESTIONS, FILE AWARENESS, AUTOMATED TESTING.
Parser header matching is exact, or a known header followed by "(", "/", "-", a
digit, or " TO " (so prose like "PLAN B:" is not a header).

Command metadata: (expect <code>), (expect failure), (expect success),
(verify "substring"). Each command runs in a fresh stateless shell; no cd
persistence; chaining/redirection characters are blocked.

MACHINE BLOCK keys: status, next_action, files, commands, questions,
expected_verification, read_files, tool_calls, memory.

Item 13 (MEMORY CHECKPOINTS, added 2026-11): in the first reply AFTER a report
confirms a feature finished, a bug fixed, or a restructure done, the AI adds
`memory: {project, manifest, decisions, gotchas, state}`. Include only changed
fields; each included field is the COMPLETE new text and REPLACES the old.
`state` must say what is done, what is in progress, and the exact next step.
Never before the report confirms success, never after trivial steps.
Forge applies memory from ANY reply (deduplicated by content signature in
applyInterviewMemory) and writes PROMETHEUS.md.

Tool contract: if a registered tool exists, use `tool_calls` instead of a shell
command; paths in arguments are ABSOLUTE. Reading files uses `read_files`, not a tool.

A separate `### PROMETHEUS_PAYLOAD` envelope is deferred; do not add a second
envelope without formally migrating the MACHINE BLOCK.

===============================================================================
7. CURRENT IMPLEMENTATION STATUS
===============================================================================

A. Reactive store: COMPLETE. store.js binds each element to ONE key (listenKeys).
B. Persistence: COMPLETE. Large fields (aiResponse, sessionLog, currentCode) live
   in IndexedDB (idb-keyval default store, single transaction per project via
   setMany/getMany). localStorage holds the rest. pagehide flushes both.
   Migration saves large fields once per project before blanking. Export hydrates
   every project from IndexedDB; Import writes them back; Clear All and Delete
   Project remove the IndexedDB entries. switchProject/deleteProject set a
   `switching` flag so store writes cannot land in the wrong project.
C. Parser: COMPLETE (§6 header rules; FILE hints; narrative-section code blocks
   ignored; shell blocks announced as files are files).
D. Bridge: COMPLETE. Fastify; DEFAULT-DENY token hook (only /health, /events
   [own token check], OPTIONS, and static files [GET with extension or "/"] are
   open); /run uses detached process groups, 120 s kill of the whole tree,
   single-settle; /find is async; unknown routes return 404 (no SPA fallback);
   CORS limited to loopback origins; `find -exec/-delete` blocked.
E. Dock automation: COMPLETE for Qwen (adapter.dock + dock-manager.js). Per-agent.
   If the page document is replaced mid-dock, the new document's DOCK_HELLO makes
   the transport re-send DOCK_SETUP (max 3 retries). Verified by the user.
F. DOM extraction: COMPLETE. Monaco global read REMOVED (invisible from isolated
   world). Long Qwen code blocks may still truncate if Monaco virtualizes (§10).
G. Plugin architecture + tool registry + MCP: COMPLETE. UI plugins and tools load
   after Forge dispatches `bridge-authenticated` (they need the token).
H. Structural completion contract: COMPLETE (balanced fences, no trailing
   structural header, MACHINE BLOCK or VERIFICATION present).
I. Provider error auto-retry: COMPLETE, capped at 3 retries, 5 s apart, then fail.
J. Memory: auto-compact on DONE, checkpoints during work (§6), PROMETHEUS.md
   per project folder. Folder handle is stored PER WORKSPACE ("projectDir:<name>"
   in the cockpit-fs IndexedDB). Restored before the first PROMETHEUS.md load.
   If the folder is not linked, the save is skipped and Forge toasts a warning.
K. Length-limit recovery (DeepSeek): see §20.2; data travels as separate
   partialAnswer / thinkingTail fields.
L. New-session detection: see §20.5. UNVERIFIED end to end for Qwen (§17.4).

===============================================================================
8. CASE STUDY — QWEN DOCK PROJECT SELECTION
===============================================================================
Placeholder (full text in git history). Key lesson kept: an isolated-world
content script cannot see page JS, and synthetic events are isTrusted:false;
diagnose with evidence before inventing hacks (rule F).

===============================================================================
9. MASTER ROADMAP — CURRENT STATUS
===============================================================================

STAGE 1 Foundation: COMPLETE.
STAGE 2 Push infrastructure + extensibility: COMPLETE (2.1b WebSocket deferred).
STAGE 3 Ambient agent / gateway: NOT STARTED (deferred, after Stage 5).
STAGE 4 Reload-the-gun / account pooling: NOT STARTED (deferred; isolated, optional).
STAGE 5 Electron migration: IN PROGRESS, see §17 (authoritative).
STAGE 6 Post-migration: heartbeat scheduler, account pooling, Android viewer,
        more MCP servers (SQLite, GitHub, Puppeteer, Blender).

===============================================================================
9.5 PLUGIN DEVELOPMENT GUIDE
===============================================================================

Layout: plugins/<id>/ with plugin.json (required), package.json (if deps),
server.js (bridge env, optional), client.js (UI env, optional).

plugin.json: { id, name, version, description, dependencies: [],
  environments: { bridge: {entry}, ui: {entry} },
  capabilities: { provides: [...], requires: [...] } }

Bridge env: server.js exports init(app, registry, config) (may be async).
registry.registerTool(pluginId, {name, description, parameters}, async (args)=>...).
Validate args (AI output is untrusted). Routes added with app.get/post are
PROTECTED by the token hook unless they look like static files (GET with a file
extension). Do not rely on public plugin routes.

UI env: client.js runs via new Function('CockpitAPI', '$', code) in Forge.
CockpitAPI: on(event, cb) for fileWritten / patchApplied / promptBuilt /
responseParsed / commandExecuted / pluginLoaded / projectSwitched,
runCommand, getField/setField, readFile, log, registerTemplate,
getPluginSettings/setPluginSettings, toast, getState, getSettings (token redacted).
UI plugin source is served at /plugin/<id>/<entry>.js (token required;
node_modules paths refused).

Plugin dependencies: install INSIDE the plugin directory.
MCP pattern: spawn the server with StdioClientTransport, listTools(), register a
forwarding handler per tool. See plugins/mcp-filesystem/server.js.

===============================================================================
10. SPECIFIC CURRENT BUGS / RISKS TO KEEP VISIBLE
===============================================================================

P1 window throttling: RESOLVED (Qwen, KDE Wayland). Not tested: other OSes.

P2 synthetic events are isTrusted:false. If a provider rejects them, gather
   evidence first; MAIN-world / debugger input needs explicit user approval.
P2 SSE token in query string: acceptable on loopback; revisit at packaging.
P2 UI plugins use new Function in the Forge page and can post FROM_COCKPIT
   messages, so they can drive the AI tabs. Acceptable on loopback; only load
   plugins you trust.
P2 Monaco virtualization: Qwen long code blocks may truncate. Evidence needed:
   in the Qwen view's DevTools console run `typeof window.monaco`. If "object",
   the fix is webFrame.executeJavaScript from the preload (makes extractCodeBlock
   async). If "undefined", virtualization must be handled differently.
P2 NOISE_CLASS in dom-utils.js uses SUBSTRING matching ("rating" matches
   "operating", "action" matches "transaction"). Do not change without evidence.
   Evidence one-liner (run in a provider view on a real reply):
   [...document.querySelectorAll('.response-message-content *, .ds-markdown *')]
   .map(e=>String(e.className)).filter(c=>/(action|toolbar|feedback|operate|footer|
   thinking|thought|reasoning|rating|menu-trigger|dropdown|collapse)/i.test(c))
P3 MCP child process may be orphaned if the app is killed hard.
P3 DeepSeek class-hash fragility: bd74640a (send), _52c986b (stop), db183363
   (action row). First place to look if the DeepSeek adapter breaks.
P3 NEW-SESSION detection only runs after connect/dock. A manual "New chat" in the
   middle of a session is not noticed (§20.5).
P3 Memory checkpoints can replace a field with a worse one; the compact template
   has line limits, the checkpoint rule does not. Watch the first updates.
P3 Bridge command whitelist includes interpreters; still a guardrail only.
P3 localStorage inside the sandboxed Qwen preload is UNVERIFIED (§20.5).

===============================================================================
11. COMPATIBILITY IDENTIFIERS — DO NOT MASS-RENAME
===============================================================================

Legacy "qwen"/"cockpit" names are load-bearing for existing user data:
- localStorage: qwen-cockpit-settings, qwen-prompt-cockpit-v1,
  qwen-prompt-cockpit-global-v1, cockpit-plugin-<id>, and the per-workspace
  landing-url keys "prometheus:landing-url:<project>" (written by Qwen's hook
  inside the AI view's origin).
- IndexedDB: "cockpit-fs" (folder handles, keys "projectDir:<workspace>"),
  idb-keyval default store with keys "prometheus-idb-<project>-<field>".
- Bridge token file: ~/.config/qwen-cockpit/bridge-token. Env: QWEN_BRIDGE_PORT.
- Old systemd unit: qwen-bridge (must stay disabled).
- Message contract: FROM_COCKPIT / TO_COCKPIT, action names (PING, SEND_PROMPT,
  SELECT_TARGET, CANCEL_CAPTURE, NEW_CHAT, DOCK_ENSURE, DOCK_ENSURE_AND_SYNC,
  DOCK_STATE, DOCK_RESULT, SESSION_STATE_CHANGED, SESSION_INFO,
  RECEIVE_RESPONSE, TARGET_CHANGED ...), globals CockpitAPI, CockpitDOM,
  CockpitAdapters, window.loopState, window.workspaceStore.
- Agent id == "tabId" in every message to Forge.

===============================================================================
12. SETUP, TESTING, AND REGRESSION CHECKLIST
===============================================================================

A. Run (Electron starts the bridge in-process; port 4321 must be free)
   One time: systemctl --user disable --now qwen-bridge
   Every run: npm run electron:dev
   In the app: Forge tab loads; paste the bridge token (Execution Targets) and
   click Test Bridge; pick a site (top right) and click + Connect agent; Qwen
   auto-docks to Forge's current workspace.

B. Tests
   - node tests/bridge.test.js   NEEDS THE APP RUNNING (bridge exists only inside
     Electron). 22 tests. Last result: 22/22.
   - npm run test:transport      fake-Electron event replay. Only run with --update
     after reading `git diff tests/transport.golden.json` and confirming it is an
     intended change. Expected diffs from the 2026-11 work: isDock removed, `dock`
     -> `docks` in PING_RESULT, `removed: true` on close, partialAnswer/thinkingTail
     on RECEIVE_RESPONSE, SESSION_INFO events if the fake view answers
     SESSION_PROBE. STATUS: golden update after these changes is ASSUMED, verify
     that `npm run test:transport` passes on a clean checkout.
   - forge/tests.html            open in Forge's origin (http://127.0.0.1:4321/tests.html).
     Last result: 18/18.

C. After changing a provider folder: restart the app (the preload is rebuilt on
   start; a provider with a syntax error is skipped with a console message).
D. After changing parser.js: run forge/tests.html.
E. After changing plugins: restart, check the Plugins panel tool count.
F. Greps: always exclude electron/ai-preload.generated.js.

===============================================================================
13. DEBUGGING PROTOCOL FOR FUTURE SESSIONS
===============================================================================
Placeholder (11-step protocol + 6 provider-DOM facts are in git history).
Minimum: follow rule 2F; ask for real console/terminal output; one mechanism at a time.

===============================================================================
14. DEFINITION OF DONE FOR A CHANGE
===============================================================================
Placeholder (8-point list is in git history). Minimum: expected and failure
behavior defined; relevant regression tests pass; user verified in the app;
this handoff updated; no unrelated changes.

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

build-ai-preload.js discovers folders alphabetically, syntax-checks each
provider's adapter+hooks with vm.Script, and wraps each in its own function so
one broken provider (or a clashing top-level const) cannot break another.
Generic code (content-chat.js, dom-utils.js, dock-manager.js, transport.js,
main.js, Forge) must never contain a provider URL, class name, or behavior.
Provider facts still found in generic code are bugs; fix by moving them here.

===============================================================================
16. FINAL GUIDANCE TO THE NEXT AI
===============================================================================

Think like an engineer joining a project with real user data, real provider
drift, and a working but fragile automation surface. The user's central goal is a
dependable, extensible local tool that uses free chat interfaces for real
development work without API credits.

Current state: the Electron shell, multi-agent tab bar, Qwen and DeepSeek
providers, plugin/MCP system, loop, memory system and tests all work and were
verified by the user (docking, sending and receiving on Qwen and DeepSeek).
The foundation was reviewed and hardened in 2026-11 (§21).

Do not go in circles. Gather evidence, reason carefully, change one mechanism,
prove the result. Do not skip steps in the roadmap. Do not rewrite working parts.

===============================================================================
17. STAGE 5 PROGRESS LOG AND AUTHORITATIVE PLAN (Revision 15, 2026-11-01)
===============================================================================

17.1 WORKING AGREEMENT WITH THE USER
- The user is an absolute beginner. Plain language, one small step at a time,
  exact instructions. Code changes are given as "FIND [exact existing code] /
  REPLACE WITH [new code]" (and FIND / delete). New files are given in full.
- Follow §2F and §2G. Ask for real console/terminal output. Mark unverified claims.

17.2 ENVIRONMENT
Arch Linux, KDE Plasma, Wayland. Electron ^45.0.0. UNKNOWN whether native Wayland
or XWayland; test with --ozone-platform=wayland|x11 only if a display bug appears.
The old systemd service qwen-bridge must stay disabled.

17.3 WHAT IS DONE
5.1 Electron shell: bridge started via require() in main.js; Forge served over
    HTTP at 127.0.0.1:4321. Single-instance lock now actually stops a second
    instance. The bridge was deliberately NOT merged into IPC.
5.2 Anti-throttling: COMPLETE and verified.
5.3 Multi-tab workspace: one WebContentsView per agent (BrowserView is
    deprecated, do not use), views created lazily when connected, partition
    "persist:<providerId>", all views sandboxed, contextIsolation on, node off.
    Only http/https links are passed to shell.openExternal (openExternalSafe).
5.4 Hidden-view throttling test: DONE (PROMETHEUS_THROTTLE_TEST=1 diagnostic kept).
5.5 Transport replacement: COMPLETE (send, capture, session state, dock, cancel).
5.6 Google login freeze (K1): self-resolved, diagnostic log kept.
5.7 Merge bridge into main process / IPC: DEFERRED, not needed.
5.8 Packaging with electron-builder: NOT STARTED.
5.9 Regression + extension deprecation: file moves/deletions DONE; the 30-minute
    covered-window regression run remains.
Agent roadmap (§18.3): steps 1-4 DONE, plus the agent-id refactor (below).
Step 5 (several agents on one site) is next.

17.4 KNOWN ISSUES (carry forward)
K1 Google sign-in freeze: SELF-RESOLVED; if it returns, collect the terminal line
   "[Electron] AI view tried to open a window: <url>" first. No speculative fixes.
K2 "Transport: extension not attached": obsolete wording; may still appear if the
   preload fails to attach.
K3 Hidden view throttling VERIFIED OK for Qwen on KDE Wayland. Not tested: other
   providers' rendering while hidden, other OSes.
K4 Forge's index.html imports nanostores, idb-keyval and marked from esm.sh: the
   app needs internet at startup. Vendor locally before packaging (5.8).
K5 Packaging risks: bridge.js finds plugins/ and forge/ relative to __dirname
   (breaks inside asar; plugins need real files and their own node_modules);
   providers/ is outside electron/ and must be listed in electron-builder `files`
   (providers/**); the token lives at ~/.config/qwen-cockpit/bridge-token. The
   generated preload is written to PROMETHEUS_GEN_DIR (set to app.getPath('userData')
   when app.isPackaged), not into the app folder.
K6 RESOLVED: port 4321 held by the old systemd service; main.js shows a dialog.
K7 SSE token in query string: acceptable on loopback.
K8 RESOLVED: first prompt after docking (Qwen replaces the composer element on
   route change; content-chat re-finds the live composer).
K9 RESOLVED (2026-11): dock stuck at "loading" after first connect. Cause (strongly
   indicated by the fix working): Qwen replaced the document during the first
   dock, and the new document never received DOCK_SETUP. Fix: DOCK_HELLO now makes
   the transport re-send the in-progress dock request (max 3).
K10 UNVERIFIED: new-session detection on Qwen (localStorage in the preload;
   recorded landing URL; NEW CHAT notice on the first prompt) and on DeepSeek.
   First real run: read "[transport] session probe ..." lines in the terminal.
K11 UNVERIFIED: length-limit recovery end to end (needs a real DeepSeek limit hit).
K12 UNVERIFIED: memory checkpoint quality over a real multi-feature session.

17.5 REMAINING PLAN (finish and verify one step before the next)
a. 5.8 packaging (vendor esm.sh libs, asar paths, providers/**, icons).
b. 5.9 30-minute covered-window regression run, then update README.
c. Agent roadmap step 5 (§18.3).
d. Evidence-gated cleanups: NOISE_CLASS, Monaco (§10).
e. Housekeeping: rmdir providers/chatgpt providers/claude; README was rewritten
   2026-11-01 (replace the your-username placeholders, check the plugin-guide
   anchor); add a NEW_CHAT scenario to tests/transport.test.js; add a Qwen
   startNewChat hook. Review docs/STRUCTURE.md (not reviewed since the provider
   split; likely stale).

===============================================================================
18. TARGET ARCHITECTURE: AGENTS
===============================================================================

18.1 What the user wants
- Model picker + "+ Connect agent" (DONE). Docking depends on site capability:
  projects (Qwen) vs only "new chat" (DeepSeek).
- Two tab rows: row 1 active agents, row 2 what the selected agent operates on
  ("surfaces", e.g. controlled web pages).
- A MAIN agent can work alone or coordinate others (swarm-like).
- MODE 1 (default): same account; extra agents on the same site dock to the SAME
  project but each starts its OWN new chat; the main agent collects replies.
- MODE 2: account pooling plugin; each agent a different account; manual login
  first, automation later.

18.2 Design notes (proposals, UNVERIFIED until built)
- Same vs separate account = Electron session partitions ("persist:<name>").
  Today the partition is "persist:<providerId>"; multi-account needs a per-agent
  partition name.
- Orchestration through tool_calls (spawn_agent / send_to_agent / read_agent_reply).
  OPEN DECISION where they run: a bridge plugin cannot reach Electron views unless
  the bridge runs inside Electron (it does, but not under `npm start`). Proposal:
  loop.js handles agent.* calls by sending transport messages.
- Worker agents need their own prompt template and one requestId per agent so
  replies are not mixed. Forge's pendingRequestId / lastCaptureStatus are single
  values today; they must become per agent for step 5/6.
- Row 2 needs a SURFACE concept (extra views owned by an agent).

18.3 Build order
1. DONE: first-prompt bug (K8).
2. DONE: transport.js is an agent registry.
3. DONE: model picker + Connect agent (createAgent / attachView).
4. DONE: capabilities, auto-dock on connect, per-agent close.
4b. DONE (2026-11): KEY BY AGENT ID. transport.handleDockRequest takes an agent id;
    PING_RESULT carries `docks` (array, one per agent); DOCK_STATE carries tabId
    (and removed:true on close); DOCK_ENSURE accepts tabId (provider kept only as a
    fallback); createAgent(providerId, {allowDuplicate}); Forge keeps dockStates
    (Map by tabId) and freshSessionTabs (Set). Reason: with several agents on one
    site, "which agent is the Qwen one?" has no answer, a single dockState would be
    overwritten, and new-session detection is per agent.
5. NEXT: second agent on the same account/project, separate chat. Requires:
   remove the one-agent-per-site rule in main.js connectAgent() and in
   tabbar-preload.js (the "already connected" disable); give agents unique labels
   (e.g. "Qwen 2"); a Qwen startNewChat hook; per-agent pendingRequestId in Forge.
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

19.2 WORKFLOW DECISION (permanent): the user does not intend to watch AI tabs.
Do not design UI that assumes an AI tab is visible; no auto-scroll, focus
stealing or "look here" prompts aimed at an AI tab. The step-7 second row shows
what the agent operates on, not the AI tab.

19.3 Consequence: the dock guard only tracks dock state reported during a
DOCK_SETUP. If the user changes the project in Qwen's own sidebar, the transport
does not notice. Do not add MutationObserver/polling to close this without an
explicit user decision.

===============================================================================
20. PROVIDERS, LENGTH-LIMIT RECOVERY, MEMORY, NEW-SESSION DETECTION
===============================================================================

20.1 DeepSeek adapter (APPLIED, VERIFIED WORKING)
- metadata: capabilities.projects=false (auto-dock skipped).
- adapter.js selectors: send = div.ds-button--primary.ds-button--circle.bd74640a;
  stop = same classes :not(.bd74640a); assistantRoot =
  .ds-message:has(.ds-assistant-message-main-content); completion = Read aloud /
  .db183363; noise = code-block-banner; newChatButton candidates filtered by SVG
  path signature (newChatIconPath); lengthLimitText regex and toast selectors.
- dom-hooks.js: checkInterruptions (length-limit toast), handleChunking (Continue
  button, latch, retry every 3 s, give up after clicks/15 s), startNewChat,
  detectSession. Constants LL_PARTIAL_MAX and LL_THINK_MAX live here.
- dom-utils: toMarkdown skips role="button"; findCodeBody returns null for a <pre>
  with several content children (DeepSeek splits code into spans); tables convert
  to markdown tables.

20.2 Length-limit recovery (applied; end-to-end NOT yet verified, K11)
On the length-limit toast, content-chat finishes with captureStatus
'length-limit' and sends separate fields: partialAnswer (tail of the visible reply,
<= LL_PARTIAL_MAX) and thinkingTail (<= LL_THINK_MAX). transport passes both to
Forge. Forge (handleLengthLimitCapture) caps at 2 consecutive recoveries, posts
NEW_CHAT, then finishLengthLimitReload builds buildLengthLimitReloadPrompt (the
ORIGINAL prompt + INTERRUPTED SESSION RECOVERY block with partial answer and
thinking tail) and sends it through sendPromptGuarded({remember:false}). On
NEW_CHAT failure the resume prompt is left in the prompt box for a manual send.
The old RELOAD_AGENT action and the legacy minimal prompt were deleted.

20.3 Design decisions locked
- DeepSeek has no projects. Class hashes are the current differentiator for its
  identical icon buttons. Non-interactive chrome (role=button, NOISE_CLASS,
  adapter noise) is skipped by toMarkdown for all providers. innerText may be
  CSS-truncated; fallbacks use textContent with a length-ratio threshold.

20.4 Memory (COMPLETE, partly UNVERIFIED in real use)
Five fields: project, decisions, gotchas, manifest, philosophy (the "state" key in
memory objects maps to philosophy). Paths to update them:
1. Auto-compact on DONE (loop sends the `compact` template, 'compact' and
   'agent_intake' replies never trigger another compact; template is restored to
   agent_start afterwards; pendingCompact is cleared on stop or send failure).
2. Checkpoints during work (§6 item 13), applied from any reply.
3. Manual Load/Save buttons and project-switch / startup load of PROMETHEUS.md.
PROMETHEUS.md format is pure strings (prometheus-md.js); parsing only recognizes
the five known "## " headers, so "## " lines inside a section body are preserved.
The tools section is not appended to compact / agent_intake prompts.
Writing requires the project folder to be linked (per workspace); otherwise Forge
warns and keeps the memory only in Forge.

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
4. Forge: if newSession, add the tab to freshSessionTabs and reload PROMETHEUS.md
   from disk into the store (matters only if the file was edited elsewhere).
   sendPromptGuarded prepends newChatNotice() ("=== NEW CHAT === ... continue from
   the log") to the next prompt for that tab (not if the prompt already carries a
   NEW CHAT or RECOVERY block). The flag clears on SEND_RESULT ok.
5. Provider logic only in hooks: DeepSeek = URL equals the base URL
   (https://chat.deepseek.com/) and no assistant messages. Qwen = the URL equals
   the project's RECORDED landing URL (first probe of a project with no replies
   records it in localStorage "prometheus:landing-url:<project>").
Design choice: no separate priming message. Every prompt template already
contains the five memory fields, so the memory arrives in the first prompt. A
separate "here is PROMETHEUS.md" turn would cost a reply and give the loop an
unstructured response. If the user wants it, add it as an explicit template.
Known limits: detection only after connect/dock; a manual "New chat" mid-session
is not noticed (probing at send time would close this); if localStorage is not
usable in the sandboxed preload the probe detail says "could not store the
landing URL" and the fix is to store the URL from the main process in userData.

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
  templates. Duplicate `compact` template key to be deleted (the second wins) if
  not yet done; verify with grep -n "compact:" forge/js/prompts.js.
- filesystem.js: folder handle per workspace; ".git" paths blocked.
- parser.js: strict header matching; announced shell files are not commands.
- prometheus-md.js: only known headers split sections; CRLF safe.
- store.js: listenKeys per binding; setMany/getMany transactions; delete/clear helpers.
- state.js: single migration write; `switching` guard; deleteProject; async starter
  seeds IndexedDB; pagehide flushes large fields.
- bridge.js (forge): terminal output capped at 3000 nodes; dead SSE handlers removed.
- dom.js: toast timer fix; askUser handles native Esc.
- index.html: unclosed toolbar div closed.

Electron / transport
- main.js: single-instance lock honored; openExternalSafe; transport.removeAgent
  before closing the view; probeSession for non-dock sites; packaged generated dir.
- transport.js: keyed by agent id (§18.3 4b); askView timeout parameter;
  probeSession; DOCK_HELLO resumes an in-progress dock; partialAnswer/thinkingTail
  forwarded; RELOAD_AGENT and isDock removed.
- build-ai-preload.js: per-provider scope + syntax check; PROMETHEUS_GEN_DIR.
- providers.js: sorted, validated (id/url, reserved "forge", duplicates).
- ai-page: content-chat (error-retry cap, throttled comparison text scan,
  SESSION_PROBE, dead handlers WAKE_UP/PROBE_DOM/GET_PHASE removed; buildProbe is
  KEPT, used by the SETTLING auto-dump); dom-utils (checkVisibility fast path,
  markdown tables, Monaco global read removed, realClick KEPT because provider
  hooks call it); dock-manager (loaded flag set; project-item selector from the
  adapter).
- Dead adapter keys removed: dock.homeUrl, dock.window, createButton,
  confirmText, codeNoise.
- preload.js: contextBridge exposure removed (nothing used it).
- ai-preload-shim.js: lastError / getManifest removed.

Bridge server
- Default-deny auth hook (returns after 401); /run kills the process tree after
  120 s and settles once; /find async; CORS loopback only; /plugin/* refuses
  node_modules and checks the path boundary; no SPA fallback (unknown paths 404);
  `find -exec/-delete` blocked.
- tests/bridge.test.js: auth for /plugins, /api/tools, 404 and node_modules tests.

Tests last seen: bridge 22/22, forge/tests.html 18/18.

Items intentionally NOT done (with reasons): NOISE_CLASS token matching and the
Monaco real fix (need evidence, §10); NEW_CHAT scenario in the transport test.

===============================================================================
22. PLANNED: IN-APP CHAT UI OVERHAUL (NOT STARTED; design notes, UNVERIFIED)
===============================================================================

Goal (user): redesign Forge into a true "harness" where the AI conversation is
shown INSIDE the app, so a normal user never looks at the AI page. This extends
the §19.2 decision (the user does not watch AI tabs). AI views stay alive but
hidden; Forge becomes the only thing the user sees.

Working agreement still applies: absolute beginner, small verified steps,
FIND/REPLACE patches, rules §2A-§2G. Do NOT rewrite Forge in one go.

What the current code gives you (facts from the source):
- The transport reports only PHASES (SESSION_STATE_CHANGED) and the FINAL reply
  (RECEIVE_RESPONSE). It sends NO streaming text. A live chat view needs a new
  progress message, e.g. content-chat tick -> RESPONSE_PROGRESS {requestId, text}
  (throttled, markdown via D.toMarkdown) -> transport pass-through -> Forge.
  Adding a message changes the transport golden test: read the diff, then --update.
- Forge knows every prompt it sent (sendPromptGuarded) and every reply it got, but
  stores only the latest aiResponse. A chat view needs a per-agent/per-project
  message history (put it in IndexedDB with the other large fields; keep
  localStorage small; clean it up in deleteProject / Clear All).
- Prompts are huge (memory + log + tools + contract). The chat should show the
  user's TASK and the AI's reply, not the whole built prompt; keep the full
  prompt available behind a "show prompt" control.
- Forge JS addresses the DOM by element id everywhere (main.js, loop.js,
  bridge.js, store bindings via bindElement, filesystem.js reads projectSelect /
  projectPath). Moving or removing elements breaks them silently. Either keep the
  ids, or first introduce a thin view layer and migrate one panel at a time.
- Several agents are coming (§18.3 step 5). Per-agent state is needed:
  pendingRequestId, lastCaptureStatus and the loop state are single values today.

Hard requirements and traps:
1. SECURITY: AI output is untrusted. Forge holds the bridge token and can run
   commands. Rendering AI markdown into the Forge page MUST be sanitized (e.g.
   DOMPurify after marked) or rendered in a sandboxed iframe, with no scripts and
   no remote images/links auto-loaded. Never use innerHTML with raw AI text.
2. ESCAPE HATCH: some situations still need the real page: first login, captchas,
   Google sign-in, "choose a response" comparison screens (phase needs_input),
   provider error cards, cookie banners. Keep a "Show AI page" action (the
   views exist; showTab(agentId) already shows one) and surface needs_input /
   unavailable states clearly in the chat UI. §19.2 forbids auto-focus and
   "look here" nagging: show the state and let the user choose.
3. Hidden views must keep working: throttling was verified for Qwen hidden
   behind another tab (K3), not for rendering/DOM updates in other providers.
   Streaming capture while hidden is UNVERIFIED for DeepSeek.
4. Streaming cost: toMarkdown of a long reply every 400 ms tick is expensive;
   throttle progress messages (e.g. 1 per second) and send only the active reply.
5. Provider facts stay in providers/<name>/ (§2C); the chat UI must not know
   Qwen/DeepSeek details.
6. The loop (auto-parse/execute/approval gate) must keep working: the approval
   gate and the checklist panels need a place in the new layout.

Suggested order (verify each before the next):
 1. Add RESPONSE_PROGRESS end to end (content-chat -> transport -> Forge console
    log only). Verify on Qwen and DeepSeek with the AI tab hidden.
 2. Add the message history store (IndexedDB) and record sent/received messages;
    still no new UI. Verify export/import/delete keep it consistent.
 3. Add a minimal read-only chat panel (sanitized markdown) next to the existing UI.
 4. Make the chat the main surface; move prompt builder, memory, execution
    targets, plugins into secondary panels (keep element ids or migrate with a
    view layer).
 5. Escape-hatch controls and needs_input handling.
 6. Remove the old textarea-centric layout last.

Files the next session has NOT seen (ask the user to paste before touching them):
forge/css/style.css, docs/STRUCTURE.md, package.json, bridge-server/plugin-loader.js,
bridge-server/plugin-registry.js, tests/transport.test.js, plugins/*/ (except
example-tool), electron/tabbar.html as currently on disk.