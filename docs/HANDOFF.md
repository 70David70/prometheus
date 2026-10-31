PROMETHEUS — MASTER ENGINEERING HANDOFF
=======================================
Revision: 14
Updated: 2026-10-31
Status: Stage 5 largely complete. 5.1–5.5 complete; 5.8 (packaging) and 5.9 
(final regression run) remain. Section 18 agent roadmap steps 1–4 complete; 
step 5 (multi-agent same site) is next. DeepSeek provider and length-limit 
auto-recovery are applied. Memory auto-compact and PROMETHEUS.md integration 
are fully implemented and tested. See Section 17 for the authoritative Stage 5 state.

PURPOSE OF THIS FILE
--------------------
This is the continuity document for future AI sessions working on Prometheus. Read it before proposing or changing code. It records the project's origin, product goals, architectural history, decisions, current components, known defects, previous fixes, debugging lessons, testing status, and the intended roadmap.

The goal is for a new session to resume work with as little loss of context as possible. It is not a substitute for the current source code. Whenever a statement here disagrees with the actual current files, the source files and observed test results are authoritative. Update this handoff whenever an important finding is confirmed, a fix lands, a test changes status, or an architectural decision is made.

===============================================================================
1. PRODUCT IDEA AND ORIGINAL MOTIVATION
===============================================================================

Prometheus began as a practical workaround for a limitation: the user has access to free AI chat websites and wants to build real projects with agentic workflows, but cannot rely on paid model APIs or API credits.

The foundational idea is:

    agentic work = plan -> act -> observe -> correct -> repeat

When an AI chat service does not provide an agent API or automated tool loop, Prometheus provides local memory, structured requests/responses, bounded file access, command execution, verification, and a way to feed action results back into the chat. The AI supplies reasoning; Prometheus and the user supply the tools, environment, observation, and control loop.

The product evolved from a simple prompt helper into a general local development framework. It must remain a general tool, not something installed inside or tied to a single target project. Forge is the frontend/workbench; target projects are separate directories selected by the user.

===============================================================================
2. ENGINEERING PHILOSOPHY — NON-NEGOTIABLE GUIDELINES
===============================================================================

A. Reliability before new features
----------------------------------
Do not expand capabilities while the current loop has unverified failure modes. A feature is not complete because the happy path worked once. Define expected behavior, failure behavior, and regression tests.

B. Small, evidence-driven changes
---------------------------------
Inspect the actual current files before editing. Make one coherent change at a time. Preserve uncommitted work; never reset, overwrite, or clean the repository without explicit permission.

C. Extensibility through interfaces, not scattered special cases
-----------------------------------------------------------------
Provider-specific DOM selectors and state detection belong in provider adapters. Generic orchestration belongs in the core. Storage, parsing, execution, transport, and plugin features should communicate through explicit contracts. Do not hardcode plugin logic into the core application (e.g., `main.js` or `loop.js`).

D. Explicit state and explicit failure
--------------------------------------
Do not infer success from an empty error field, a visible composer, or an AI-provided DONE status. Represent outcomes explicitly. Unknown status must not silently be treated as success.

E. Safe defaults and safety invariants
--------------------------------------
Keep command/path checks restrictive. Do not weaken bridge validation merely to let the AI use shell syntax that is blocked. A plugin loader using `new Function` is not a sandbox. Keep the local bridge bound to loopback.

F. Deliberate diagnosis before code
-----------------------------------
This rule was added after the Qwen Dock debugging incident.

For hard UI, extension, or provider-DOM bugs:

1. Pause and identify the runtime environment before proposing a fix.
2. Separate observed evidence from interpretation.
3. State the competing hypotheses explicitly.
4. Request or design the smallest diagnostic that can distinguish them.
5. Change one mechanism at a time.
6. Do not add speculative fallbacks that can mask the original failure.
7. Do not emit a rapid sequence of increasingly complex patches without confirming why the previous one failed.
8. If a diagnostic script is large, it must have node limits, time limits, cycle guards, and yielding so it cannot freeze the page.

A slow, carefully reasoned answer is better than a fast circular one.

===============================================================================
3. PROJECT HISTORY — HOW THE APP EVOLVED
===============================================================================

Phase 0–7 — Foundation
----------------------
Evolved from a single-file prompt helper into a modular ES-module frontend, Manifest V3 extension transport, and local Node.js bridge.

Phase 8 — Agentic loop
----------------------
Automation grew to include auto-parse, auto-execute, auto-report, approval gates, command execution, retry counts, failure signatures/circuit breaker, explicit STOP, and status-driven behavior.

Phase 9 Steps 1–5a — Reliability Sprint
---------------------------------------
Completed:
- Expected command exit codes, output verification, and error diagnosis.
- Transport rewrite: explicit target selection, `requestId` correlation, and phase state machine.
- Context reload support: `agent_reload` template and `lastAgentState` persistence.
- Watcher stability improvements for LLM generation pauses.
- Structural completion checking so the watcher does not finish while markdown/code promises are incomplete.
- Full-loop regression with a multi-file frontend app.

Phase 10 — Modernization and Dock Automation
--------------------------------------------
Completed:
- Reactive workspace store using `nanostores`.
- AST-based response parsing using `marked.lexer()`.
- Server-Sent Events push spine in the bridge.
- Dedicated Qwen Dock popup workflow with one-button Dock & Sync.
- Guard to prevent sending prompts when the Dock is not verified to be on the correct project.

Phase 11 — Architecture, Testing, and Cleanup Sprint
----------------------------------------------------
Completed:
- True IndexedDB Offloading: Large fields (`sessionLog`, `aiResponse`, `currentCode`) are now completely stripped from `localStorage` payloads and hydrated exclusively from IDB on load, preventing quota exhaustion.
- Bridge Modernization: Migrated `bridge-server/bridge.js` from raw Node `http` to Fastify, adding `@fastify/static` and `@fastify/cors`. Implemented a centralized `preHandler` hook for token auth.
- Automated Regression Suites: Added `tests/bridge.test.js` (Node-based API tests) and `forge/tests.html` (Browser-based AST parser tests).
- Dead Code Cleanup: Removed `extractRawMarkdown` and `extractFullCodeFromFiber` from `dom-utils.js` and `content-chat.js`. These functions relied on React Fiber keys which are inaccessible from MV3 isolated content scripts.
- Adapterized Dock Selectors: Moved all hardcoded Qwen Dock DOM selectors out of `dock-manager.js` and into the pure-data `adapters.js` registry.

Phase 12 — Agentic Plugin Architecture & Tool Registry
-------------------------------------------------------
Completed:
- Plugin Manifest Loader: `plugin-loader.js` scans subdirectories for `plugin.json`, validates schemas, and resolves dependency graphs.
- Capability Registry: `plugin-registry.js` centralizes tool registration and execution routing.
- Bridge Environment Host: `bridge.js` dynamically loads Node.js plugin entry files (`server.js`), passing the Fastify app and Registry instance.
- UI Environment Host: The Bridge serves UI plugin entry files (`client.js`), which Forge evaluates via `new Function` with `CockpitAPI` injected.
- AI-Native Tool Execution: `prompts.js` fetches `/api/tools` and injects schemas into the prompt. The AI invokes tools via a `tool_calls` array in the `MACHINE BLOCK`. `loop.js` executes these tools via the Bridge API and feeds the results back into the next turn.

Phase 13 — MCP Integration & Single-Command Startup
----------------------------------------------------
Completed:
- MCP Client Plugin: Built `plugins/mcp-filesystem/` as a standalone Bridge plugin that spawns the official `@modelcontextprotocol/server-filesystem` via stdio.
- Dynamic Tool Discovery: The plugin connects to the MCP server, calls `listTools()`, and automatically registers all 14 discovered tools (`read_file`, `write_file`, `list_directory`, `search_files`, etc.) into the Prometheus Capability Registry.
- Async Plugin Initialization: Refactored `bridge.js` to fully await plugin `init()` functions before starting the Fastify listener, preventing race conditions with child process spawning.
- Plugin Dependency Isolation: Each plugin maintains its own `package.json` and `node_modules/` directory, solving the Node.js "sideways sibling" module resolution problem.
- Single-Command Startup: Discovered that Fastify already serves both the API and the Forge UI on port 4321 via `@fastify/static`. The separate `live-server` process is unnecessary. Added root-level npm scripts (`npm start`, `npm run dev`) for simplified operation.
- End-to-End Verification: Successfully tested the full agentic loop where the AI used `list_directory` and `read_text_file` MCP tools to discover and read a test file, completing the task autonomously.

Phase 14 — Electron Desktop Application Migration (IN PROGRESS)
--------------------------------------------------------------------------
**Problem Statement:**
The previous architecture used a Manifest V3 browser extension with popup windows for AI chat docks. When Forge was maximized, the dock popup became occluded and Chrome aggressively throttled it (timers clamped to 1/sec, renderer processes suspended). This caused instability, slow response capture, and unreliable agentic loops.

**Solution:**
Migrate to a standalone Electron application that:
1. Eliminates background throttling via Chromium command-line flags
2. Provides a unified multi-tab interface (single window, multiple AI agents)
3. Merges the Node.js Bridge into the Electron main process (no HTTP localhost) - *Currently deferred, running in-process via require().*
4. Maintains cross-platform support (Windows, macOS, Linux)
5. Supports low-end devices through lazy-loading and sandboxed renderers

===============================================================================
4. CURRENT REPOSITORY AND MODULE OWNERSHIP
===============================================================================

qwen-manual-Harness/
├── node_modules/              # Root-level dev dependencies (electron, electron-builder, nodemon)
├── package.json               # Root npm scripts (electron:dev, test:transport, start, dev)
├── package-lock.json
├── .gitignore                 # node_modules, electron/ai-preload.generated.js
├── bridge-server/             # Local HTTP backend (Fastify, 127.0.0.1:4321)
│   ├── node_modules/          # Fastify and related dependencies
│   ├── bridge.js              # Fastify server: auth, command validation, FS APIs, SSE push, static Forge
│   ├── plugin-loader.js       # Scans plugins/, validates manifests, resolves dependencies
│   ├── plugin-registry.js     # Central registry for AI tools and capabilities
│   ├── package.json
│   └── package-lock.json
├── electron/                  # Desktop shell (window, tab bar, agent transport)
│   ├── main.js                # Electron entry: window, tab bar, Forge view, per-agent WebContentsView
│   ├── preload.js             # Forge-side transport shim (replaces old content-cockpit.js)
│   ├── transport.js           # Agent registry, send/capture, dock state (tested by tests/transport.test.js)
│   ├── providers.js           # AI sites: { id, label, url, note?, capabilities.projects }
│   ├── ai-preload-shim.js     # chrome.runtime shim so ai-page/* runs unchanged
│   ├── build-ai-preload.js    # Bundles ai-page/* + shim into ai-preload.generated.js
│   ├── ai-preload.generated.js # AUTO-GENERATED on every start, gitignored, do not edit
│   ├── tabbar.html            # Tab bar markup + inline CSS
│   ├── tabbar-preload.js      # Tab bar script: renders tabs, site picker, connect button, close (×)
│   └── ai-page/               # Code injected into each AI chat view (as a preload)
│       ├── adapters.js        # PURE DATA: provider host regexes, DOM selectors, dock config
│       ├── dom-utils.js       # DOM primitives: visibility, Markdown, code blocks, composer interaction
│       ├── content-chat.js    # Response-capture state machine + session state reporting
│       └── dock-manager.js    # Provider-side project synchronization (Qwen only today)
├── forge/                     # Web UI (served by the bridge at 127.0.0.1:4321)
│   ├── index.html
│   ├── tests.html             # Browser-based parser regression suite
│   ├── css/style.css
│   └── js/
│       ├── main.js            # UI orchestration, workspace switching, dock guard, event wiring, PROMETHEUS.md sync
│       ├── store.js           # nanostores workspace store, DOM binding, IDB helpers
│       ├── state.js           # Global project persistence and project switching
│       ├── prompts.js         # Prompt templates, agent output contract, tool schema injection
│       ├── parser.js          # marked-based AST parser for AI responses (including tool_calls)
│       ├── bridge.js          # Bridge settings, health, command execution, SSE terminal
│       ├── filesystem.js      # File System Access API, safe writes, patch application
│       ├── loop.js            # Auto-loop execution, reporting, retries, circuit breaker, tool execution, auto-compact
│       ├── transport.js       # Tiny seam breaking circular dependency between loop.js and main.js
│       ├── prometheus-md.js   # Pure string formatting/parsing for PROMETHEUS.md
│       └── dom.js             # Small DOM helpers
├── plugins/                   # Self-contained capability plugins (own manifest + node_modules)
│   ├── example-tool/          # Example Bridge plugin exposing `get_system_time`
│   ├── git-auto-commit/       # Example UI plugin listening to `fileWritten` events
│   └── mcp-filesystem/        # MCP Client plugin connecting to official Filesystem MCP server
├── tests/                     # Node-based regression suites
│   ├── bridge.test.js         # Bridge API regression suite
│   ├── transport.test.js      # Transport event replay (fake Electron, no real Electron needed)
│   └── transport.golden.json  # Recorded events; only --update after intentional change
├── docs/
│   ├── HANDOFF.md             # This file
│   └── STRUCTURE.md           # One-page "what lives where" guide
├── README.md

===============================================================================
5. RUNTIME DATA FLOW AND TRUST BOUNDARIES
===============================================================================

Normal prompt/response path:

1. Forge builds a prompt from the reactive workspace store.
2. `prompts.js` fetches `/api/tools` from the Bridge and injects tool schemas into the prompt.
3. Forge posts a message via `window.postMessage({ type: 'FROM_COCKPIT', ... })`.
4. The Forge-side preload `electron/preload.js` relays it over IPC to the main
   process (`electron/transport.js`).
5. `electron/transport.js` routes it only to the selected agent's
   `WebContentsView`, tagging it with the agent id.
6. Inside the AI view, the preload bundle (`electron/ai-page/` — `adapters.js`,
   `dom-utils.js`, `content-chat.js`, `dock-manager.js`) receives the message.
   `content-chat.js` injects the prompt and runs the response phase state machine.
7. On completion, it converts the assistant message to markdown and sends it
   back over `chrome.runtime.sendMessage` (the shim in `ai-preload-shim.js`
   routes it to the main process).
8. Forge parses the response with `parser.js` (extracting sections, files,
   patches, commands, and `tool_calls`).
9. The loop executes files, patches, commands, and invokes registered tools via
   the Bridge API. (`loop.js` calls `sendPrompt()` via the `forge/js/transport.js`
   seam, which delegates to the real sender registered by `main.js` to handle
   dock guards and request IDs).
10. The loop builds an `agent_report` prompt and sends results back to the AI.
11. On `STATUS: DONE`, the loop automatically triggers a `compact` prompt to update memory and writes it to `PROMETHEUS.md` on disk.

Important trust/runtime boundaries:

A. AI output is untrusted input
-------------------------------
Parsed files, patches, commands, and JSON envelopes must be validated before execution. Tool arguments are passed to plugin handlers, which must validate them.

B. The bridge is not a full shell sandbox
-----------------------------------------
The command allowlist and dangerous-pattern blocklist are guardrails, not a security kernel. The bridge still spawns commands through a shell. Keep it bound to loopback and token-protected.

C. AI-page preloads live in an isolated JavaScript world
--------------------------------------------------------
(Formerly "extension content scripts". After the Stage 5 migration these files
live under `electron/ai-page/` and run as preloads in the AI `WebContentsView`.
They are still context-isolated from the page, so the rule below is unchanged.)

This is a first-class architectural rule.

An MV3 content script shares the DOM with the page but does not share the page's JavaScript heap. Therefore, from a standard content script:

- `__reactFiber$...` properties are not visible.
- `__reactInternalInstance$...` properties are not visible.
- React props, hooks, memoized state, and component instances are not directly visible.
- Page globals such as `window.monaco`, `window.__STORE__`, or framework internals are not directly visible.

Content scripts can dispatch DOM events, and page listeners will receive them, but those events have `isTrusted: false`. Some apps accept them; others may not.

To access page JavaScript internals, one must use a MAIN-world injection, `chrome.scripting.executeScript({ world: "MAIN" })`, or a debugger-based approach. (Note: `dom-utils.js` safely accesses `window.monaco` if exposed globally for virtualization bypass, but does not rely on deep React internals).

D. Plugin dependency isolation
------------------------------
Each plugin directory must contain its own `package.json` and `node_modules/`. Node.js module resolution walks UP the directory tree, not sideways into sibling directories. If a plugin needs an npm package (like `@modelcontextprotocol/sdk`), install it inside the plugin directory: `cd plugins/<name> && npm install <package>`.

E. Electron Anti-Throttling Strategy (FOR PHASE 14)
---------------------------------------------------
When migrating to Electron, the following mechanisms must be implemented to prevent background throttling:

1. **Command-line switches** (applied before `app.ready`):
   - `--disable-renderer-backgrounding`
   - `--disable-background-timer-throttling`
   - `--disable-backgrounding-occluded-windows`

2. **BrowserWindow configuration**:
   - Set `webPreferences.backgroundThrottling = false`

3. **Silent audio fallback** (if throttling persists):
   - Inject a silent audio loop into agent `WebContents` to force "active media" status

4. **Multi-tab architecture**:
   - Use `BrowserView` or `WebContentsView` to embed multiple AI agent pages in a single window
   - Implement tab management UI in Forge to switch between views
   - Each view maintains isolated session/cookies/storage

===============================================================================
6. AGENT PROTOCOL AND CONTRACTS
===============================================================================

The AI is instructed to produce exact section headers (markdown or plain text):

- STATUS
- SUMMARY
- ASSUMPTIONS / UNVERIFIED
- PLAN STEP
- FILES
- FIND/REPLACE
- COMMANDS
- MANUAL ACTIONS
- VERIFICATION
- MACHINE BLOCK

Command metadata:

- `(expect <code>)`
- `(expect failure)`
- `(expect success)`
- `(verify "substring")`

Bridge command limitations:

- Each command runs in a new stateless shell process.
- `cd` does not persist between commands.
- Shell chaining and redirection characters are blocked by the bridge validator.
- The AI must use separate commands and explicit paths.

Machine-readable state lives in a fenced `agent-state` or JSON block called MACHINE BLOCK. 

Tool Execution Contract
-----------------------
If a registered tool exists for a task, the AI must use the `tool_calls` array INSTEAD of a shell command.
Format:
```json
{
  "status": "READY",
  "tool_calls": [
    { "name": "tool_name", "arguments": { "key": "value" } }
  ]
}
```

The previously proposed separate `### PROMETHEUS_PAYLOAD` envelope is deferred. Do not introduce a second envelope unless the existing MACHINE BLOCK contract is formally migrated.

===============================================================================
7. CURRENT IMPLEMENTATION STATUS
===============================================================================

A. Reactive Event Store — Stage 1.1: COMPLETE
---------------------------------------------
`forge/js/store.js` provides `workspaceStore` (nanostores) and two-way DOM binding. `forge/js/state.js` synchronizes this with multi-project persistence. Active UI flow no longer depends on scraping the DOM.

B. Async Persistence — Stage 1.2: COMPLETE
------------------------------------------
Large fields (`aiResponse`, `sessionLog`, `currentCode`) are saved to IndexedDB via `idb-keyval`. `state.js` now strips these fields from the `localStorage` payload before serialization, preventing quota exhaustion, and hydrates them from IDB on startup.

C. AST-Based Parser — Stage 1.3: COMPLETE
-----------------------------------------
`forge/js/parser.js` uses `marked.lexer()`. Extracts sections, code blocks, patches, commands, and MACHINE BLOCK (including `tool_calls` and `memory`). Recognizes plain-text headers (e.g., `STATUS: READY`) when the AI omits markdown `###` prefixes. Iterates through every line of a paragraph token to correctly split consecutive plain-text headers. Validated by `forge/tests.html`.

D. Bridge Modernization — Stage 1.4: COMPLETE
---------------------------------------------
`bridge-server/bridge.js` uses Fastify. Routing is declarative, CORS and static file serving are handled by official plugins, and token authentication is centralized in a `preHandler` hook. Validated by `tests/bridge.test.js`.

E. Dock Automation & Adapterization — COMPLETE
----------------------------------------------
The synthetic pointer-event sync sequence in `electron/ai-page/dock-manager.js`
reliably navigates Qwen's sidebar to a named project. All Qwen-specific DOM
selectors live in the pure-data `electron/ai-page/adapters.js` registry.
Auto-dock on connect: `electron/main.js` triggers `transport.dockEnsure()`
after a dock-capable agent's page loads, so the user does not need to press
Dock & Sync manually for a fresh agent.

F. DOM Extraction & Monaco Bypass — COMPLETE
----------------------------
Dead React Fiber extraction code has been removed from `electron/ai-page/dom-utils.js`
and `electron/ai-page/content-chat.js`. Code block extraction now relies purely
on robust DOM walking and visual sorting, respecting the isolated-world boundary.
Crucially, `dom-utils.js` includes a Monaco virtualization bypass: before falling
back to DOM walking (which truncates virtualized lines), it attempts to read the
full code directly from `window.monaco.editor.getModel(uri).getValue()`.

G. Agentic Plugin Architecture — Stage 2.2: COMPLETE
----------------------------------------------------
Multi-environment plugin system is live. `plugin-loader.js` resolves dependencies. Bridge plugins run in Node.js (Fastify context). UI plugins run in the browser (CockpitAPI context). Core application code (`main.js`, `loop.js`) remains completely decoupled from specific plugin logic.

H. AI-Native Tool Execution — Stage 2.3: COMPLETE
-------------------------------------------------
Tool schemas are dynamically injected into the AI prompt. The loop runner intercepts `tool_calls` from the MACHINE BLOCK, executes them via the Bridge API (`/api/tools/:name/execute`), and feeds the results back into the AI's context for the next turn.

I. MCP Integration — Stage 2.4: COMPLETE
----------------------------------------
The `mcp-filesystem` plugin successfully demonstrates external MCP server integration. It spawns the official `@modelcontextprotocol/server-filesystem` via stdio, dynamically discovers 14 tools, registers them into the Capability Registry, and routes AI invocations through the Bridge to the MCP server. End-to-end verification passed: the AI autonomously used `list_directory` and `read_text_file` to complete a file discovery task.

J. Single-Command Startup — COMPLETE
------------------------------------
Fastify serves both the API and Forge UI on port 4321. The separate `live-server` process is unnecessary. Root-level npm scripts provide `npm start` (production) and `npm run dev` (auto-restart with nodemon).

K. Structural Completion Contract — COMPLETE
--------------------------------------------
`content-chat.js` no longer relies solely on time-based settling or DOM markers.
`isStructurallyComplete()` verifies that the captured text has balanced markdown
fences, does not end on a structural header (like `FILES:`), and contains either
a `MACHINE BLOCK` or `VERIFICATION` section. This prevents the watcher from
finalizing on "Thinking..." status cards.

L. Provider Error Auto-Retry — COMPLETE
---------------------------------------
`content-chat.js` actively monitors for provider-side error cards (e.g., Qwen's
network/rate-limit alerts) using the adapter's `errorCard` and `retryButton`
selectors, and automatically clicks retry while resetting the capture baseline.

M. Memory Auto-Compact & PROMETHEUS.md — COMPLETE
-------------------------------------------------
When the agent reports `STATUS: DONE`, the loop automatically triggers a 
`compact` prompt template (in `prompts.js`), asking the AI to summarize the session 
and update the project's long-term memory (Project, Manifest, Decisions, Gotchas, Philosophy).
The memory is applied via `applyInterviewMemory` using the reactive `workspaceStore` 
(fixing a critical bug where direct DOM assignment bypassed the store).
Additionally, the memory fields are automatically synced to a real `PROMETHEUS.md` 
file in the target project directory via the pure `forge/js/prometheus-md.js` module, 
making the memory visible, human-editable, and version-controllable (like Claude Code's `CLAUDE.md`).

===============================================================================
8. CASE STUDY — QWEN DOCK PROJECT SELECTION
===============================================================================

(This section remains unchanged. It documents the critical lesson regarding MV3 isolated worlds, synthetic event lifecycles, and evidence-based debugging.)

===============================================================================
9. MASTER ROADMAP — CURRENT STATUS
===============================================================================

STAGE 1: Foundation Overhaul
----------------------------
Status: 100% COMPLETE
- 1.1 Reactive Event Store (nanostores)
- 1.2 Async Persistence (True IDB offloading)
- 1.3 AST-Based Parser (marked)
- 1.4 Bridge Modernization (Fastify)
- 1.5 Automated Regression Suites (Bridge API + Parser)

STAGE 2: Push Infrastructure and Agentic Extensibility
------------------------------------------------------
Status: 100% COMPLETE
- 2.1a SSE Push Spine: COMPLETE
- 2.1b WebSocket / Bidirectional Push Spine: NOT STARTED (deferred, not required for current features)
- 2.2 Agentic Plugin Architecture: COMPLETE (manifest schema, dependency resolver, Bridge/UI Environment Hosts, Capability Registry)
- 2.3 Capability-Based Tool Registry: COMPLETE (AI-native tool invocation via `tool_calls` contract)
- 2.4 MCP Integration: COMPLETE (proven with `mcp-filesystem` plugin, 14 tools dynamically registered)

STAGE 3: Ambient Agent and Omnichannel Gateway
----------------------------------------------
Status: NOT STARTED (DEFERRED - See Stage 5)
- Heartbeat scheduler.
- Pluggable collectors.
- Local pre-filtering.
- AI triage.
- Telegram/Discord gateway.

STAGE 4: Reload-the-Gun Extension
---------------------------------
Status: NOT STARTED (DEFERRED - See Stage 5)
- Provider limit detection.
- Account pooling.
- Cooldown persistence.
- Auto-switching via `agent_reload`.
- Must remain isolated and optional.

STAGE 5: Electron Desktop Application Migration (IN PROGRESS — see §17)
-----------------------------------------------------------------------
Status: In progress. The list below is the ORIGINAL plan and its step
numbering does not match the working plan in §17. Treat §17.5 as the
authoritative remaining plan; treat the block below as historical context.

Original plan (superseded):
- 5.1 Scaffold Electron app (note: the bridge was NOT merged into main
      process; it still runs as a require()d Fastify server on :4321)
- 5.2 Anti-throttling (done — command-line switches + backgroundThrottling)
- 5.3 Multi-tab interface (done, extended further in §18.3 steps 3-4)
- 5.4 Migrate extension content scripts to Electron preload scripts (done —
      files now live in electron/ai-page/)
- 5.5 Optimize for low-end devices (not started)
- 5.6 Package for Windows, macOS, Linux using electron-builder (not started)
- 5.7 End-to-end regression testing (partial — transport test is green)
- 5.8 Deprecate browser extension model (done in practice; docs cleanup done
      as part of the Section 19 reorganization)

STAGE 6: Advanced Features (POST-MIGRATION)
-------------------------------------------
Status: NOT STARTED
- Revisit Stage 3 (Heartbeat Scheduler) in Electron context
- Revisit Stage 4 (Account Pooling) in Electron context
- Android companion app (WebView-based viewer)
- Additional MCP server integrations (SQLite, GitHub, Puppeteer, Blender)

===============================================================================
9.5 PLUGIN DEVELOPMENT GUIDE (FOR FUTURE AI SESSIONS)
===============================================================================

Plugins are the primary mechanism for extending Prometheus. They allow the AI to interact with external systems (MCP servers, browsers, APIs) without modifying the core application code.

1. Plugin Structure
-------------------
Every plugin must live in `plugins/<plugin-id>/` and contain:
- `plugin.json` (REQUIRED manifest)
- `package.json` (if the plugin has npm dependencies)
- `server.js` (Bridge environment entry, optional)
- `client.js` (UI environment entry, optional)

Example `plugin.json`:
```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "1.0.0",
  "description": "Does something useful.",
  "dependencies": [],
  "environments": {
    "bridge": { "entry": "server.js" },
    "ui": { "entry": "client.js" }
  },
  "capabilities": {
    "provides": ["tools.my_plugin.action"],
    "requires": ["bridge.spawn"]
  }
}
```

2. Bridge Environment (Node.js)
-------------------------------
Entry file (e.g., `server.js`) must export an `init(app, registry, config)` function (can be async).
- `app`: The Fastify instance (can register custom routes).
- `registry`: The CapabilityRegistry instance (use to register tools).
- `config`: Plugin-specific configuration from the manifest.

Example `server.js` (Registering a Tool):
```javascript
module.exports = {
  init: async (app, registry, config) => {
    registry.registerTool('my-plugin', {
      name: 'do_something',
      description: 'Performs a specific action.',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: 'The target to act on.' }
        },
        required: ['target']
      }
    }, async (args) => {
      // Validate args.target
      // Perform action
      return { success: true, data: 'result' };
    });
  }
};
```

Once registered, the AI will see `do_something` in its prompt and can invoke it via `tool_calls` in the MACHINE BLOCK.

**IMPORTANT: Plugin Dependencies**
If your plugin needs npm packages (like `@modelcontextprotocol/sdk`), install them INSIDE the plugin directory:
```bash
cd plugins/my-plugin
npm init -y
npm install <package>
```
This creates an isolated `node_modules/` for that plugin only. Node.js module resolution does NOT look sideways into sibling directories like `bridge-server/node_modules/`.

3. UI Environment (Browser)
---------------------------
Entry file (e.g., `client.js`) is evaluated in the browser via `new Function('CockpitAPI', '$', code)`.
It has access to the `CockpitAPI` global object, which provides:

- `api.on(event, cb)`: Listen to core events (`'fileWritten'`, `'patchApplied'`, `'promptBuilt'`, `'responseParsed'`).
- `api.runCommand(cmd, opts)`: Execute shell commands via the Bridge.
- `api.getField(id)`: Read UI state (e.g., `'projectPath'`, `'task'`).
- `api.log(id, msg)`: Write to the Plugin Console.
- `api.registerTemplate(id, label, buildFn)`: Add custom prompt templates.

Example `client.js` (Reacting to Events):
```javascript
(function() {
  CockpitAPI.registerPlugin({
    id: 'my-ui-plugin',
    name: 'My UI Plugin',
    version: '1.0.0',
    onLoad: (api) => {
      api.on('fileWritten', (data) => {
        api.log('my-ui-plugin', `File written: ${data.path}`);
        // Trigger auto-formatting, linting, etc.
      });
    }
  });
})();
```

4. How the AI Invokes Tools
---------------------------
When `buildPrompt()` is called, Forge fetches `/api/tools` and appends a `### REGISTERED TOOLS` section to the prompt. The AI reads this and, if appropriate, outputs a `tool_calls` array in its MACHINE BLOCK. `loop.js` intercepts this, sends a POST to `/api/tools/:name/execute`, and appends the result to the SESSION LOG for the next turn.

5. MCP Server Integration Pattern
---------------------------------
To connect Prometheus to an external MCP server:
1. Install `@modelcontextprotocol/sdk` in your plugin directory.
2. Spawn the MCP server via `StdioClientTransport` (e.g., `npx -y @modelcontextprotocol/server-filesystem <dir>`).
3. Call `client.connect(transport)` to establish the connection.
4. Call `client.listTools()` to discover available tools.
5. For each tool, call `registry.registerTool()` with a handler that forwards the request to `client.callTool()`.
6. The AI will now see all MCP tools in its prompt and can invoke them natively.

See `plugins/mcp-filesystem/server.js` for a complete working example.

===============================================================================
10. SPECIFIC CURRENT BUGS / RISKS TO KEEP VISIBLE
===============================================================================

P1 — Window Throttling (RESOLVED)
---------------------------------
Verified resolved after the Stage 5 migration. The three anti-throttling
command-line switches in `electron/main.js` plus `backgroundThrottling: false`
on every `WebContentsView` prevent the old MV3 clamp. Confirmed on KDE Wayland
with Qwen — see §17.4 K3 for the tests that observed empty timer-gap tables
after 40–85 s of full occlusion.

P2 — Synthetic events are not trusted events
--------------------------------------------
The current Qwen Dock click sequence works, but another provider or a future Qwen update may reject `isTrusted: false` events. If that happens, do not immediately invent complex hacks. Re-run evidence-based diagnostics and consider MAIN-world injection or debugger-based input only with explicit user approval.

P2 — Bridge SSE token appears in query string
---------------------------------------------
This is acceptable for a local loopback tool but should be revisited during the WebSocket upgrade (2.1b) or Electron migration (Stage 5).

P2 — MV3 Offscreen Document Lifecycle
-------------------------------------
When implementing Extension Environment plugins (2.2), remember that MV3 offscreen documents have strict creation rules and lifecycle limits. They cannot be kept alive indefinitely like MV2 background pages. (Note: This becomes moot after Electron migration.)

P3 — MCP Server Process Management
----------------------------------
The `mcp-filesystem` plugin spawns a child process that runs for the lifetime of the Bridge. If the Bridge crashes or is killed, the MCP server process may become orphaned. Consider adding process cleanup handlers or using a process manager for production deployments. (Note: Electron migration will simplify this by merging Bridge into main process.)

P3 — DeepSeek Class-Hash Fragility
----------------------------------
DeepSeek's UI relies on auto-generated CSS module hashes (e.g., `.bd74640a` for send, `_52c986b` for stop, `.db183363` for action row) to distinguish visually identical icon buttons. If DeepSeek rebuilds their frontend, these hashes will change and the adapter will break. Descriptive class names (`.ds-think-content`) are preferred where available, but the hash selectors are currently necessary. Monitor for adapter failures.

===============================================================================
11. COMPATIBILITY IDENTIFIERS — DO NOT MASS-RENAME
===============================================================================

(This section remains unchanged. Legacy keys, runtime identifiers, bridge identifiers, and message contracts are preserved.)

===============================================================================
12. SETUP, TESTING, AND REGRESSION CHECKLIST
===============================================================================

A. Running the Application (CURRENT — ELECTRON)
-----------------------------------------------
Electron starts the bridge in-process (via `require()` in `electron/main.js`)
and opens a single window containing the tab bar, the Forge view, and one
view per connected AI agent. Do NOT start a separate bridge; port 4321 must
be free.

**One-time:** disable the old systemd service if it is still enabled:
```bash
systemctl --user disable --now qwen-bridge
```
(Electron now shows a native error dialog at startup if anything is already
listening on 4321, so a leftover bridge fails loudly instead of silently.)

**Every run:**
```bash
npm run electron:dev
```

**In the app:**
1. Forge tab loads automatically.
2. Pick a site from the top-right model picker (Qwen today; DeepSeek is
   shown but labelled "no adapter yet").
3. Click **+ Connect agent**. If the site has a project system (Qwen), it
   auto-docks to Forge's current workspace once the page finishes loading.
4. To disconnect, click the × on the agent's tab. Login is preserved; the
   next connect loads already signed in.

B. Bridge changes
-----------------
After changing `bridge-server/bridge.js` or plugin loaders:

```bash
# If using systemd
systemctl --user restart qwen-bridge

# If running in foreground, just restart the process
# Ctrl+C, then:
node bridge-server/bridge.js

# Run tests
node tests/bridge.test.js
node tests/transport.test.js
```

C. Extension changes
--------------------
After changing any file under `extension/`:

1. Reload the extension in `chrome://extensions`.
2. Refresh the Forge page (`http://127.0.0.1:4321/`).
3. Close any existing Dock popup.
4. Reopen the Dock popup through Forge.

D. Parser changes
-----------------
After changing `forge/js/parser.js`, open `http://127.0.0.1:4321/tests.html` and verify all tests pass.

E. Dock regression checklist
----------------------------
(12-point manual checklist remains unchanged).

F. Plugin changes
-----------------
After modifying a plugin:
1. Restart the Bridge (`npm start` or `systemctl --user restart qwen-bridge`).
2. Watch the terminal output for plugin initialization logs.
3. Refresh Forge and check the **🧩 Plugins** section to verify tool counts.
4. If the plugin failed to load, check for stack traces in the Bridge terminal output.

G. Electron Application Testing (FOR PHASE 14)
----------------------------------------------
After Electron migration is complete:
1. Run `npm run electron:dev` to start the Electron app in development mode
2. Verify anti-throttling: Minimize the window and confirm SSE streams remain active
3. Test multi-tab: Open multiple AI agent tabs and verify isolated sessions
4. Run full regression suite: `npm test` (Bridge API) + `npm run test:forge` (Parser)
5. Test file operations: Write files, apply patches, execute commands
6. Test MCP integration: Verify MCP tools work in Electron context
7. Package for distribution: `npm run electron:build`

===============================================================================
13. DEBUGGING PROTOCOL FOR FUTURE SESSIONS
===============================================================================

(This section remains unchanged. 11-step debugging protocol and 6 provider DOM automation facts.)

===============================================================================
14. DEFINITION OF DONE FOR A CHANGE
===============================================================================

(This section remains unchanged. 8-point definition of done.)

===============================================================================
15. IMMEDIATE NEXT SESSION INSTRUCTIONS
===============================================================================

**PRIORITY: STAGE 5 — ELECTRON DESKTOP APPLICATION MIGRATION**

The current browser extension model has reached its architectural limits. Window throttling causes unreliable agentic loops when Forge is maximized. The solution is to migrate to a standalone Electron application.

STEP A — Phase 5.1: Scaffold Electron App
-----------------------------------------
Create the Electron project structure:
1. Initialize `electron/` directory at repository root
2. Create `electron/main.js` (Electron main process)
3. Create `electron/preload.js` (secure bridge between main and renderer)
4. Install Electron: `npm install --save-dev electron electron-builder`
5. Add npm scripts to root `package.json`:
   - `"electron:dev": "electron ."`
   - `"electron:build": "electron-builder"`
6. Configure `package.json` with `"main": "electron/main.js"`

STEP B — Phase 5.2: Merge Bridge into Electron Main Process
-----------------------------------------------------------
Move `bridge-server/bridge.js` logic into `electron/main.js`:
1. Import Fastify and plugin loader directly in main process
2. Start Fastify server on startup (can use random port or keep 4321)
3. Expose Bridge APIs to renderer via `contextBridge` in preload script
4. Eliminate HTTP localhost calls - use IPC instead for better performance
5. Migrate plugin system to work in Electron main process context

STEP C — Phase 5.3: Implement Anti-Throttling
----------------------------------------------
Add Chromium command-line flags before `app.whenReady()`:
```javascript
app.commandLine.appendSwitch('disable-renderer-backgrounding');
app.commandLine.appendSwitch('disable-background-timer-throttling');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');
```

Configure BrowserWindow:
```javascript
const mainWindow = new BrowserWindow({
  webPreferences: {
    backgroundThrottling: false,
    preload: path.join(__dirname, 'preload.js')
  }
});
```

STEP D — Phase 5.4: Build Multi-Tab Interface
-----------------------------------------------
Replace dock popup with embedded BrowserView:
1. Create tab management UI in Forge (HTML/CSS/JS)
2. For each AI agent tab, create a `BrowserView` instance
3. Load AI chat URLs (Qwen, Claude, etc.) in BrowserView
4. Implement tab switching logic (show/hide BrowserViews)
5. Inject content scripts (from `extension/content-chat.js`) into each BrowserView
6. Maintain isolated session/cookies per BrowserView

STEP E — Phase 5.5: Migrate Extension Logic
-------------------------------------------
Convert extension code to Electron preload scripts:
1. Move `content-chat.js` logic into preload script for agent BrowserViews
2. Move `content-cockpit.js` logic into preload script for Forge renderer
3. Replace `chrome.runtime.sendMessage` with `ipcRenderer.invoke`
4. Replace `chrome.tabs.sendMessage` with direct BrowserView webContents execution
5. Update `adapters.js` to work in Electron context (no changes needed - pure data)

STEP F — Phase 5.6: Optimize for Low-End Devices
------------------------------------------------
Reduce memory footprint:
1. Enable sandboxing for renderer processes
2. Lazy-load BrowserViews (create on tab switch, destroy unused)
3. Disable Node integration in renderers (only main process has Node)
4. Use `webPreferences.nodeIntegration = false` for all BrowserViews
5. Implement view recycling (reuse BrowserView instances when possible)

STEP G — Phase 5.7: Package and Distribute
------------------------------------------
Configure electron-builder:
1. Add `build` configuration to `package.json`
2. Configure icons for Windows/macOS/Linux
3. Test packaged app on all three platforms
4. Create installer scripts (`.exe`, `.dmg`, `.AppImage`)
5. Document installation process in README

STEP H — Phase 5.8: Regression Testing and Deprecation
------------------------------------------------------
Verify full functionality:
1. Run `tests/bridge.test.js` against Electron-embedded Bridge
2. Run `forge/tests.html` in Electron renderer
3. Test full agentic loop: prompt → AI response → parse → execute → report
4. Test MCP plugins in Electron context
5. Test file operations, command execution, project switching
6. Once verified, deprecate browser extension model
7. Update README to reflect Electron-only installation
8. Archive `extension/` directory (keep for reference)

**POST-MIGRATION PRIORITIES (Stage 6):**
- Revisit Stage 3 (Heartbeat Scheduler) - now easier with Electron's persistent main process
- Revisit Stage 4 (Account Pooling) - implement as Electron plugin
- Add more MCP server integrations (SQLite, GitHub, Puppeteer)
- Consider Android companion app (separate mobile stack)

===============================================================================
16. FINAL GUIDANCE TO THE NEXT AI
===============================================================================

Think like an engineer joining a project with real user data, real provider drift, and a working but fragile automation surface.

The user's central goal is a dependable, extensible local tool that can use free chat interfaces for real development work without API credits.

**Current State:**
The foundation is rock solid: Fastify handles the backend, nanostores handle the frontend state, IDB handles large data, and automated tests guard the critical paths. The Agentic Plugin Architecture is fully realized, meaning the AI can now natively invoke tools and external APIs via the `tool_calls` contract. MCP integration has been proven end-to-end. The AI can now automatically maintain its own context via `PROMETHEUS.md`.

**The Problem:**
The browser extension model has hit an architectural wall. Chrome's aggressive background throttling makes the dock popup unreliable when Forge is maximized. This causes slow response capture, unstable loops, and requires manual intervention.

**The Solution:**
Migrate to Electron. This is not a rewrite - it's an evolution. The Forge UI, Bridge logic, plugin system, and agentic loop remain largely unchanged. Only the transport layer changes from "browser extension + popup windows" to "Electron main process + embedded BrowserViews."

**Why Electron?**
- Programmatic control over Chromium's throttling behavior
- Native multi-tab interface in a single window
- Merges Bridge into main process (eliminates HTTP localhost overhead)
- Cross-platform (Windows, macOS, Linux) with single codebase
- Leverages existing Node.js expertise and plugin system

**What About Android?**
Android support is deferred. Electron doesn't support Android, and building a mobile agentic framework requires a completely different stack (React Native + WebView + mobile-optimized Bridge). Desktop is the primary use case. Android can be added later as a companion viewer if needed.

**Your Mission:**
Execute Stage 5 (Electron migration) following the 8-step implementation plan in Section 15. Each step is a discrete, testable milestone. Do not skip steps. Do not attempt to build everything at once. Follow the evidence-driven philosophy: implement one phase, test it thoroughly, then proceed to the next.

**Success Criteria:**
When Stage 5 is complete, the user should be able to:
1. Run `npm run electron:dev` to launch a standalone desktop app
2. Open multiple AI agent tabs within the app (no OS windows)
3. Maximize the app without experiencing throttling
4. Run full agentic loops with reliable response capture
5. Use all existing plugins (MCP, git-auto-commit, etc.) without modification
6. Package the app for Windows, macOS, and Linux

Do not go in circles. Gather evidence, reason carefully, change one mechanism, and prove the result.

===============================================================================
17. STAGE 5 PROGRESS LOG AND AUTHORITATIVE PLAN (Revision 14, 2026-10-31)
===============================================================================

This section SUPERSEDES the step order in Section 15 and the 5.x list in
Section 9. Where they disagree, follow this section. Always read the current
source files first; they win over this document.

17.1 WORKING AGREEMENT WITH THE USER
------------------------------------
- The user is an absolute beginner. Use plain language, one small step at a
  time, and exact instructions. Do not dump several mechanisms at once.
- Code changes must be given as "Find [exact existing code] / Replace with
  [new code]". Brand-new files are given in full.
- Follow Section 2F: separate evidence from guesses, test one mechanism at a
  time, ask for real console/terminal output, never chain speculative patches.
- Mark anything unverified as unverified.

17.2 ENVIRONMENT
----------------
- Arch Linux, KDE Plasma, Wayland. Electron version in package.json: ^45.0.0.
- UNKNOWN: whether Electron runs native Wayland or XWayland on this machine.
  Test with `npx electron . --ozone-platform=wayland` and `=x11` only if a
  display-related bug appears.
- The systemd service `qwen-bridge` must be STOPPED before `npm run electron:dev`,
  because Electron starts the bridge itself on port 4321.

17.3 WHAT IS DONE (all confirmed by the user unless marked otherwise)
---------------------------------------------------------------------
5.1 Electron shell: COMPLETE
- Root package.json: "main": "electron/main.js"; script "electron:dev": "electron .".
  electron and electron-builder are in devDependencies. There is NO
  "electron:build" script and NO "build" config block yet (deferred to 5.8).
- electron/main.js starts the EXISTING bridge-server/bridge.js unchanged via
  require() (bridge.js starts itself and calls process.exit(1) on failure),
  waits for GET /health, then opens the window. Forge is still served over
  HTTP from http://127.0.0.1:4321/. The bridge was deliberately NOT merged into
  the main process or converted to IPC in this step (smaller change, easier to
  verify). Do not redo this.
- Verified: plugin logs and 14 MCP tools appear, Test Bridge shows
  "Connected (authenticated)", Plugins panel shows the same tool count, same
  token file works.

5.2 Anti-throttling for the Forge window: COMPLETE for the Forge view only
- main.js sets before ready: disable-renderer-backgrounding,
  disable-background-timer-throttling, disable-backgrounding-occluded-windows.
  Every view is created with webPreferences.backgroundThrottling = false.
- Test method: a 100 ms setInterval timer logger in DevTools that records any
  gap above 300 ms with document.visibilityState (window.__gaps).
- Results: first ad-hoc test showed 9345 ms worst drift. UNEXPLAINED; the test
  conditions were not recorded. The clean rerun (visible 30 s, window fully
  covered by a maximized program for 30 s, then minimized for 30 s) produced
  EMPTY gap tables in all cases. Conclusion: the Forge view is not throttled
  here. The 9345 ms reading is not reproduced; revisit only if it returns.

5.3 Multi-tab workspace: BUILT, BASIC BEHAVIOR VERIFIED
New files (do not recreate):
- electron/providers.js: array of { id, label, url }. This is the ONLY place AI
  sites are defined. Qwen and DeepSeek are listed. "id" must be unique and must
  not be "forge". Each site's login lives in partition "persist:<id>".
- electron/tabbar.html: static page for the tab strip (inline CSS, strict CSP).
- electron/tabbar-preload.js: listens for IPC 'tabs:state', renders buttons,
  sends IPC 'tabs:select' with the tab id.
- electron/preload.js: minimal; exposes window.prometheusElectron = { isElectron: true }
  to Forge. Used by the Forge view only.
electron/main.js architecture (createWindow):
- BrowserWindow has no content of its own. Everything is a WebContentsView
  (BrowserView is deprecated; do not use it): a tab bar view (40 px high, top),
  a Forge view (loads FORGE_URL), and one view per provider.
- Provider views are created LAZILY on first click, then kept alive. Only the
  active view is visible (view.setVisible). layout() runs on resize.
- 'tabs:select' is accepted only if event.sender is the tab bar's webContents,
  and the id must be 'forge' or a known provider id.
- window.open / popups in AI views are denied and sent to the system browser
  via shell.openExternal. Forge view also blocks navigation away from Forge.
- All views: contextIsolation true, nodeIntegration false, sandbox true,
  backgroundThrottling false.
Verified by the user: tab bar shows Forge/Qwen/DeepSeek; Forge is not covered;
Qwen and DeepSeek load; logins persist after restart; Forge state is intact
after switching tabs.

17.4 KNOWN ISSUES (carry forward)
---------------------------------
K1. "Sign in with Google" inside an AI tab FREEZES the app. SELF-RESOLVED
    (2026-10-28): confirmed working by the user on a subsequent attempt
    without any code change. Root cause was never diagnosed. The
    diagnostic hook remains in place (`setWindowOpenHandler` logs the
    blocked URL to the terminal as `[Electron] AI view tried to open a
    window: <url>`), so if this recurs, that line is the first evidence to
    collect. Do not add speculative fixes. Workaround if it comes back:
    email/password login (logins persist).
    Planned diagnostic (not yet applied): add a console.log of the blocked URL
    inside the AI view's setWindowOpenHandler, and ask the user (1) does the
    system browser open, (2) can they still click the Forge tab or does the
    whole window hang, (3) what the terminal prints. Do not change popup
    handling before this evidence exists.
K2. Forge shows "Transport: extension not attached". EXPECTED. The old
    extension transport does not exist in Electron yet (step 5.5).
K3. Hidden AI view throttling: VERIFIED OK for Qwen on KDE Wayland. Timers
    (step 5.4) and a full send/capture/parse round trip with the Qwen tab
    hidden (step 5.5c) both worked, faster than the old browser version.
    Not tested: other providers, other OSes.
K4. Forge's index.html imports nanostores, idb-keyval and marked from esm.sh,
    so the app needs internet at startup. Vendor locally before packaging (5.8).
K5. Packaging risks to handle in 5.8: bridge.js locates plugins/ and forge/
    relative to __dirname (breaks inside an asar archive; plugins also need
    their own node_modules and must be real files); the bridge token lives at
    ~/.config/qwen-cockpit/bridge-token.
K6. RESOLVED (cause confirmed): the old systemd user service "qwen-bridge"
    auto-started at boot and held port 4321, so Electron's bridge.js exited with
    EADDRINUSE and the app closed. Fix: `systemctl --user disable --now qwen-bridge`
    (reversible with `enable --now`). main.js shows an error dialog if a bridge
    is already answering on the port. Any other process using 4321 (npm start,
    nodemon) causes the same crash.
K7. SSE token in query string remains acceptable on loopback (revisit in 5.7).

K8. RESOLVED (verified by the user): first prompt after docking to a Qwen
    project. The route changes in-page (/p/<project> -> /c/new-chat ->
    /c/<id>, confirmed with [nav-test] logs; NO page reload). injectPrompt in
    extension/content-chat.js kept the old input element, which Qwen replaced,
    so the "composer did not clear" check failed and capture never started.
    Fix: re-find the live composer before the check. Rejected: sessionStorage
    resume and main-process resume (both assumed a reload).

17.5 AUTHORITATIVE REMAINING PLAN
---------------------------------
Rule: finish and verify one step before starting the next.

STATUS AS OF REVISION 14 (2026-10-31):
- 5.4: DONE
- 5.5: DONE (a–f)
- 5.6 (Google login, K1): SELF-RESOLVED, no code change (see §17.4 K1)
- 5.7 (merge bridge into main process): DEFERRED — not required, and the
  bridge still serves Forge statically
- 5.8 (packaging): NOT STARTED
- 5.9 (regression + deprecate extension): PRACTICALLY DONE — the file moves
  and dead-file deletions were performed as part of the Section 19 cleanup.
  The remaining 5.9 work is the 30-minute regression run.
- §18.3 agent roadmap: steps 1-4 DONE; step 5 (multi-agent same site) is the
  next planned feature work.
- ORTHOGONAL (see §20): DeepSeek provider fully landed; length-limit
  auto-recovery in progress; memory-field / auto-compact design COMPLETE.

5.4 Hidden-view throttling test: DONE (timers only)
- Result: with Qwen hidden behind the Forge tab (about 85 s) and with the whole
  app covered by another window (40 s), the in-page timer logger reported no
  gaps above 300 ms and the page always replied within 3 s. No throttling.
- Kept in electron/main.js as a dev diagnostic: attachThrottleTest(), enabled
  only with env PROMETHEUS_THROTTLE_TEST=1 (prints [throttle-test] lines).
- Not proven: rendering/DOM updates while hidden, other providers (DeepSeek),
  other desktops/OSes.
- (Original plan text follows for reference.)
- Goal: prove an AI view that is hidden behind the Forge tab keeps normal timer
  speed, and learn whether setVisible(false) hurts it.
- Method: open an AI tab, run the same gap logger inside THAT view (DevTools for
  that view, opened from main.js with webContents.openDevTools({mode:'detach'})
  temporarily), switch to the Forge tab for 30 s, switch back, read gaps.
  Compare with the AI tab left visible.
- If gaps appear: change one mechanism only (keep the view visible but 0-size or
  offscreen instead of setVisible(false); then the silent-audio fallback from
  Section 5E). Do not add fallbacks before there is evidence.
- Also confirm what the Wayland backend is if display issues show up.

5.5 Replace the extension transport: COMPLETE (a–f done)
- DONE and verified: (a) target list/selection, (b) send prompt, (c) capture
  reply (also with the Qwen tab hidden), (d) session state reporting,
  (e) dock/project sync inside the Qwen view + accurate dock state reporting,
  (f) UI wording cleanup (later withdrawn — user chose not to rename Dock→Sync).
- Built files: electron/transport.js (main-process replacement for
  background.js, IPC channels transport:request / transport:to-forge /
  transport:from-view / transport:to-view / transport:view-reply),
  electron/preload.js (Forge-side shim replacing content-cockpit.js, keeps the
  FROM_COCKPIT / TO_COCKPIT window.postMessage contract unchanged),
  electron/ai-preload-shim.js (fake chrome.runtime for AI pages),
  electron/build-ai-preload.js (glues the shim + extension/adapters.js +
  extension/dom-utils.js + extension/content-chat.js into
  electron/ai-preload.generated.js on every start; the generated file is
  gitignored, never edit it).
- DEPENDENCY: build-ai-preload.js reads files from extension/. Do NOT delete or
  move extension/ until step 5.9 moves those files and updates the paths.
- Tab ids are numeric AGENT ids, handed out in the order agents are connected
  (the first connected agent is 1). They are no longer positions in providers.js.
- Known gaps: (1) [fixed in 5.5e] the dock/project guard works again: transport
  reports dock.tabId for dock-capable agents; (2) DeepSeek has no entry
  in extension/adapters.js, so it reports "Unsupported provider host";
  (3) Forge still shows leftover "Dock" and "extension" wording; (4) a test
  prompt whose last line is a section header (e.g. "VERIFICATION: ok") never
  completes, because content-chat.js requires a structurally complete reply.
  That is intended, not a bug.
- FIXED (parser): marked groups consecutive plain-text header lines into one
  paragraph, and parser.js only checked the first line of each paragraph, so
  SUMMARY/PLAN/VERIFICATION etc. were swallowed into STATUS or MANUAL ACTIONS.
  parseAgentResponse now checks every line of a paragraph. Added known headers
  FIND/REPLACE, FILE AWARENESS and AUTOMATED TESTING so they stop swallowing
  text. Regression test: forge/tests.html "Splits headers written on
  consecutive lines (real Qwen reply)".
- Remaining sub-steps: (e) port dock-manager.js (project select inside Qwen)
  and report dock state so Forge's guard works again; (f) tidy leftover UI.
- (Original plan text follows for reference.)
- Proposed design (not yet implemented): keep Forge's existing message contract
  so forge/js/main.js changes as little as possible. The Forge preload exposes
  a small contextBridge API and re-emits window.postMessage events of type
  'TO_COCKPIT' (TRANSPORT_READY, PING_RESULT, SEND_RESULT, RECEIVE_RESPONSE,
  SESSION_STATE_CHANGED, SELECT_RESULT, TARGET_CHANGED, CANCEL_RESULT,
  DOCK_STATE) and accepts 'FROM_COCKPIT' actions (PING, SEND_PROMPT,
  SELECT_TARGET, CANCEL_CAPTURE, DOCK_*). requestId correlation must be kept.
  This is a compatibility shim replacing extension/content-cockpit.js.
- Main process gets a transport module (new file, e.g. electron/transport.js)
  replacing extension/background.js: it knows which provider views exist, which
  is the target, and routes SEND_PROMPT to that view's webContents.
- AI-page logic (extension/content-chat.js, dom-utils.js, adapters.js) must be
  ported to a per-view preload. OPEN DECISION: a sandboxed preload cannot
  require() local files. Options: (1) bundle content-chat.js + dom-utils.js +
  adapters.js into one preload with esbuild; (2) set sandbox:false on AI views
  (less safe, not preferred). Decide with the user; prefer (1).
- Content scripts used an isolated world, and a preload with contextIsolation
  true is also isolated, so DOM-only extraction (no React Fiber) still applies
  (Section 5C). Reuse adapters.js as is (pure data).
- Do NOT delete extension/ yet. Keep it as the working reference until 5.9.
- dock-manager.js logic (selecting the project inside Qwen's sidebar with a
  full synthetic pointer-event sequence) is still needed; port it after basic
  send/receive works. The separate dock popup is no longer needed.
- Sub-steps: (a) PING/target list from the provider views; (b) SEND_PROMPT
  injects text and submits; (c) response capture with the phase state machine;
  (d) session state reporting; (e) dock/project sync port; (f) cancel capture.
  Test each against Qwen with the existing regression checklist (Section 12E).

5.6 Fix Google login (K1), using the diagnostic in K1 first.

5.7 Optional: merge the bridge into the main process / IPC
- Handoff Step B proposed this. Defer it until the transport is stable.
  Reasons: the Forge UI, plugin UI loading, SSE and tests/bridge.test.js all use
  HTTP today; changing it breaks several things at once. If done, do it as its
  own step with tests/bridge.test.js still passing.
- Also consider destroying idle provider views to save memory on low-end PCs.

5.8 Packaging with electron-builder
- Add "electron:build" script and a "build" block (appId, files, icons).
- Vendor esm.sh dependencies locally (K4); solve asar/plugin paths (K5).
- Test on Linux first; Windows/macOS only if the user can test them.

5.9 End-to-end regression and deprecation of the extension
- File plan: create a git tag first. Move extension/adapters.js, dom-utils.js,
  content-chat.js and dock-manager.js to electron/ai-page/ and update
  build-ai-preload.js. Delete extension/background.js, content-cockpit.js and
  manifest.json (git history is the archive). Merge providers.js and
  adapters.js into one provider list.
- Run tests/bridge.test.js, forge/tests.html in Electron, a full agentic loop
  with a multi-file app, MCP tools, project switching, 30-minute run with the
  window covered. Then update README, archive extension/.

STAGE 6 (unchanged): heartbeat scheduler, account pooling, Android viewer,
more MCP servers.

17.6 SECTION 10 UPDATE
----------------------
P1 (window throttling): RESOLVED for Qwen on KDE Wayland (see K3). Re-check
with the PROMETHEUS_THROTTLE_TEST diagnostic in step 5.9 and on other
providers/OSes.

===============================================================================
18. TARGET ARCHITECTURE: AGENTS (user-defined design, NOT yet built)
===============================================================================

18.1 What the user wants (his words, summarised)
- Replace the static per-site tabs with a MODEL PICKER + "Connect agent"
  buttons. Connecting opens a tab for that agent and docks it automatically.
- Docking depends on the site: some have a project system (Qwen), some only
  have a "new chat" button (DeepSeek).
- Two tab rows. Row 1 = active agents. Row 2 = what the selected agent is
  operating on (e.g. the web pages it controls).
- A MAIN AGENT can work alone or coordinate other agents coherently.
- MODE 1 (default): same account. Connect agent opens the main agent; spawning
  more opens agent 2, 3... on the same site. If the site has projects, all
  agents dock to the SAME project but each starts its OWN new chat, so each
  chat gets its own prompts and replies. The main agent collects the replies
  and continues (like the agent-swarm features in Claude Code).
- MODE 2: a plugin with ACCOUNT POOLING. Each agent uses a different account.
  Manual login first; login automation can come later.
- Same-account mode: agent tabs share the login. Multi-account mode: agent
  tabs are separated.

18.2 Design notes (proposals, UNVERIFIED until built)
- Same vs separate account = Electron session partitions. Views using the same
  "persist:<name>" partition share cookies/logins; different names are isolated.
  Today the partition is "persist:<provider.id>". Multi-account mode needs a
  per-agent/per-account partition name.
- CENTRAL REFACTOR (do first, no visible change): electron/transport.js is
  keyed by PROVIDER id (viewContents, senderToProvider, dockStates, one
  selectedTabId, numeric tab id = position in providers.js). Change it to key
  by AGENT INSTANCE: { agentId, providerId, partition/account, role:
  main|worker, label, projectDocked }. Use a monotonic agent id, not an array
  position.
- Provider capabilities: describe each site as data (has projects? new-chat
  control? selectors). Merge electron/providers.js and extension/adapters.js
  into one list (also planned in 5.9). DeepSeek has NO adapter yet; its
  selectors must come from the real page, with evidence.
- Docking: with projects, select the project, then start a NEW chat inside it.
  Without projects, just start a new chat. Every agent's first prompt in a new
  chat changes the route, so the first-prompt fix (K8) is a prerequisite.
- Orchestration: use the existing tool_calls contract with new calls such as
  spawn_agent / send_to_agent / read_agent_reply. OPEN DECISION: where they
  run. A bridge plugin cannot reach Electron views unless the bridge runs
  inside Electron (it does today, but not under `npm start`). Safer proposal:
  loop.js handles agent.* calls by sending transport messages, keeping the
  core generic.
- Worker agents need their own prompt template (task + required reply format),
  and Forge's loop needs one request id per agent so replies are not mixed.
- Row 2 ("what the agent operates on") needs a SURFACE concept: extra views
  owned by an agent (e.g. a controlled web page), shown in the second row.
  Relates to the Stage 6 Puppeteer MCP idea.

18.3 Suggested build order (one verified step at a time)
  1. DONE: first-prompt bug (K8) fixed and verified.
  2. DONE: transport.js refactored to an agent registry.
    Verified by tests/transport.test.js (currently 176 events). The scenario
    was extended in steps 3 and 4 below; use `npm run test:transport` and
    only --update after an intentional behaviour change. main.js no longer
    passes `hasView`; the transport does not accept it.
  3. DONE: model picker + "+ Connect agent" replaces the static tabs.
    transport.js API: createAgent(providerId) -> agent id (idempotent per
    site; first agent becomes the target) and attachView(agentId,
    webContents). registerView / hasView were removed.
  4. DONE: provider capabilities + auto-dock on connect + per-agent close.
    electron/providers.js entries carry capabilities.projects; transport
    derives DOCK_PROVIDERS from it. transport.js also exposes
    removeAgent(agentId) and dockEnsure(agentId, projectName). main.js
    auto-docks a new dock-capable agent after its page finishes loading
    (reads Forge's projectSelect via executeJavaScript). New IPC channel
    agents:close removes the view, agent record, and tab; login is preserved.
  5. Second agent on the same account/project, separate chat (swarm mode 1).
  6. Orchestration tool calls and worker prompt template.
  7. Second tab row (surfaces).
  8. Multi-account mode (per-agent partitions); manual login first.
  9. Account-pooling plugin and login automation (last, highest risk).


===============================================================================
19. PROJECT TREE REORGANIZATION (2026-10-30) AND STEP-4 WORKFLOW DECISION
===============================================================================

19.1 WHAT MOVED AND WHY
-----------------------
The "extension/" folder was named for the MV3 browser extension that used to
drive the app. After the Stage 5 migration only 4 of its 7 files still did
work, and those 4 are now consumed as Electron preload sources. The folder
name was lying to future readers. Reorganized as:

MOVED:
- extension/adapters.js     -> electron/ai-page/adapters.js
- extension/dom-utils.js    -> electron/ai-page/dom-utils.js
- extension/content-chat.js -> electron/ai-page/content-chat.js
- extension/dock-manager.js -> electron/ai-page/dock-manager.js
- masterHandOff.txt         -> docs/HANDOFF.md (this file)

DELETED (confirmed dead):
- extension/background.js       (replaced by electron/transport.js)
- extension/content-cockpit.js  (replaced by electron/preload.js)
- extension/manifest.json       (MV3 manifest has no meaning in Electron)
- electron/transport.js.bak     (leftover from step 2)

UNCHANGED (folder names and contents):
- bridge-server/ — still the local HTTP backend (Fastify). NOT dead. Serves
  Forge, runs commands, reads files, hosts plugins + MCP.
- forge/ — still the Web UI. Served by the bridge at :4321.
- plugins/ — plugin format unchanged.
- tests/ — same three files, all still active.

CODE CHANGES ACCOMPANYING THE MOVE:
- electron/build-ai-preload.js: `extDir` was renamed to `aiPageDir` and now
  points at `path.join(__dirname, 'ai-page')` instead of `../extension`.
  The four `read(extDir, ...)` calls became `read(aiPageDir, ...)`. The
  generated bundle still concatenates the same files in the same order
  (shim -> adapters -> dom-utils -> content-chat -> dock-manager).
- docs/STRUCTURE.md was added: a one-page "what lives where" guide.
- README.md was rewritten (badges, quick start, architecture, repo layout,
  roadmap). Its Repository Layout tree now matches the filesystem.
- package.json description was updated to say "Electron desktop shell"
  instead of "Manifest V3 browser extension".

19.2 WORKFLOW DECISION (permanent, constrains later steps)
----------------------------------------------------------
The user does not intend to view AI agent tabs in the visible area. This is
an explicit design decision, not a temporary state. Consequences:

- The step-7 "second tab row" (surfaces) will show what the agent is
  operating on (e.g. a controlled web page via Puppeteer MCP), not the AI
  tab itself.
- Do not design UI features that assume the user is watching an AI tab.
- Do not add automatic scrolling, focus stealing, or "look here" prompts
  pointing at an AI tab.

19.3 KNOWN LIMITATION RESULTING FROM 19.2
-----------------------------------------
The Forge dock guard (`ensureDockReady()` in forge/js/main.js) only tracks
dock state reported by dock-manager during a `DOCK_SETUP`. If the user
manually changes the project inside Qwen's own sidebar, transport does not
detect it, so the next Send goes to whatever project Qwen currently has
open. This is acceptable under 19.2 because the user does not interact with
Qwen's sidebar directly; every project change from Forge fires
`requestDock(false)` -> auto-dock -> guard sees the correct project.

Do NOT add a MutationObserver or polling watchers on Qwen's sidebar to close
this gap without an explicit decision from the user — it contradicts §2F
and is not needed for the current workflow.

19.4 CONSEQUENCES FOR FUTURE SESSIONS
-------------------------------------
- "extension/" no longer exists. Any handoff, README, or prior note that
  references it should be read as electron/ai-page/ for the four live
  files, and as deleted for the other three.
- "masterHandOff.txt" no longer exists. This file is docs/HANDOFF.md.
- Node module resolution still does not look sideways between sibling
  folders (see §5D). Plugins must still install their own deps inside their
  own directory.
- tests/transport.test.js does NOT depend on where ai-page/* live; it only
  loads electron/transport.js. If you move transport.js, update the
  TRANSPORT_PATH fallback at the top of the test.


===============================================================================
20. DEEPSEEK PROVIDER, LENGTH-LIMIT RECOVERY, AND MEMORY DESIGN (2026-10-31)
===============================================================================

20.1 DEEPSEEK ADAPTER (APPLIED, VERIFIED WORKING)
-------------------------------------------------
DeepSeek is now a first-class provider with full send/receive/capture support.
Files touched:

electron/providers.js
- Added { id: 'deepseek', label: 'DeepSeek', url: 'https://chat.deepseek.com/',
  capabilities: { projects: false } }.
- capabilities.projects=false keeps DeepSeek out of DOCK_PROVIDERS, so
  auto-dock is correctly skipped on connect.

electron/ai-page/adapters.js
- New deepseek entry. Notable selectors:
  - sendButton: 'div.ds-button--primary.ds-button--circle.bd74640a' — the
    'bd74640a' class hash distinguishes send from stop (both share base classes).
  - stopControl: 'div.ds-button--primary.ds-button--circle:not(.bd74640a)'.
  - assistantRoot: '.ds-message:has(.ds-assistant-message-main-content)'.
  - assistantContent: '.ds-assistant-message-main-content', '.ds-markdown'.
  - completion: '[aria-label="Read aloud"]', '.ds-button.db183363'.
  - continueButton: discovered via role=button with exact text "Continue".
  - noise: ['code-block-banner']. Handled cleanly by dom-utils.js compiling
    the adapter's noise array into an extraNoise regex during Markdown conversion.

electron/ai-page/content-chat.js
- findContinueButton(): filters button candidates by visible text ('continue')
  so unrelated neutral-outlined buttons never get clicked.
- tick() handles the Continue button for chunked responses:
  - latch flag awaitingContinue prevents double-clicks;
  - clears the latch when subsequent text growth arrives;
  - retries every 3 s if button persists after a click;
  - abandons after 15 s of unresponsive button so completion detection can
    proceed normally.

electron/ai-page/dom-utils.js
- toMarkdown() skips any element with role="button"; banner buttons are chrome,
  never content. Provider-agnostic; safe for Qwen.
- findCodeBody() returns null when <pre> has multiple content children.
  DeepSeek splits code blocks into sibling <span>s during syntax
  highlighting; picking only the last span truncated the block. Returning
  null falls through to source.innerText/textContent which captures all
  spans. Qwen is unaffected (its multi-child pre is Monaco, handled earlier).

20.2 LENGTH-LIMIT RECOVERY (APPLIED 2026-10-30; END-TO-END VERIFICATION
     PENDING A REAL LENGTH-LIMIT HIT)
---------------------------------------------------------------------
When DeepSeek's context-length limit is hit mid-response, it shows a
"Length limit reached" error toast and stops generating. The thinking panel
(.ds-think-content) may still contain the tail of the AI's reasoning; the
full thinking is often 100+ KB of iteration and would blow any context
budget if replayed.

Chosen strategy (user decisions 2026-10-30):
- Discard the full thinking; keep only the last ~2500 characters.
- Auto-reload without confirmation; hard-cap at 2 consecutive recoveries to
  avoid infinite loops when a task exceeds DeepSeek's window.

All four files below carry the implemented code:

electron/ai-page/adapters.js
- DeepSeek adapter carries:
  - lengthLimitToast: ['.ds-toast--error', '.ds-toast']
  - thinkingContent: ['.ds-think-content .ds-markdown', '.ds-think-content']

electron/ai-page/content-chat.js
- Phase.LENGTH_LIMIT exists; PHASE_TO_STATE maps it to 'unavailable'.
- scrapeThinkingTail(): reads .ds-think-content .ds-markdown, returns the
  last ~2500 chars trimmed to a line boundary, empty string if the panel is
  not present.
- tick() checks the length-limit toast on every poll, before any other
  completion logic. If /length limit/i matches the toast text, captures the
  thinking tail, calls finish() with captureStatus='length-limit'.
- finish() passes 'length-limit' through as a first-class status even when
  the scraped tail is empty.
- NEW_CHAT implementation: startNewChat() locates the native "New Chat" button
  (using SVG path signature matching for DeepSeek's icon-only button) and
  clicks it. This is vastly superior to a hard URL reload, as it preserves
  the session partition and login state while clearing the conversation.

electron/transport.js
- ipcMain transport:request has case 'NEW_CHAT' inside the switch.
  Forwards the request to the AI view's content-chat.js.
  Resolves NEW_CHAT_RESULT with { ok: true, tabId } on success, or
  { ok: false, error } on failure / 20 s timeout.
- Test file tests/transport.test.js does NOT yet exercise NEW_CHAT
  (would need fake did-finish-load emission). Add a scenario when there is
  time; behaviour is currently covered only by manual verification.

forge/js/main.js
- handleLengthLimitCapture(d): called from RECEIVE_RESPONSE with
  captureStatus='length-limit'. Increments lengthLimitConsecutive (cap = 2,
  LENGTH_LIMIT_MAX_CONSECUTIVE constant), stashes thinking tail, posts
  NEW_CHAT. On the third attempt in a row, stops and warns that the
  task is probably too large for DeepSeek's context.
- finishLengthLimitReload(): runs on NEW_CHAT_RESULT ok, sleeps 2 s, builds a
  "resume after interruption" prompt that embeds the thinking tail +
  task + constraints + manifest, sends it via SEND_PROMPT.
- lengthLimitConsecutive is reset on every clean RECEIVE_RESPONSE.
- Forge's RECEIVE_RESPONSE handler accepts captureStatus 'length-limit'
  (added to allowedStatuses array) and dispatches to
  handleLengthLimitCapture BEFORE the "requires review" toast logic, so
  the user doesn't see a false "capture failed" message.

NOT YET VERIFIED
- No real length-limit event has occurred since the patches landed. First
  occurrence: confirm the auto-reload fires, the thinking tail is non-empty,
  and the resume prompt produces a usable response. If the toast selector
  misses (DeepSeek may change the toast wrapper class), that is the first
  thing to re-probe.
- If the thinking panel is empty when the toast fires (i.e. DeepSeek only
  renders it when the user clicks "thinking"), the recovery proceeds with an
  empty tail and the resume prompt falls back to "proceed from the task
  description". That is acceptable but less useful; note it if observed.

20.3 DESIGN DECISIONS LOCKED
----------------------------
- DeepSeek has no projects; auto-dock is correctly skipped for it.
- Class-hash selectors (bd74640a, db183363, _52c986b) are the current
  differentiator for DeepSeek's visually-identical icon buttons. They may
  change on DeepSeek rebuilds. Descriptive class names (.ds-think-content,
  .ds-assistant-message-main-content) are more durable and are preferred
  wherever they exist.
- Non-interactive elements (role="button", NOISE_CLASS matches) are chrome;
  toMarkdown skips them provider-agnostically.
- innerText may be truncated by CSS overflow. findCodeBody and related paths
  fall back to textContent with a 5x length-difference threshold to avoid
  trimming legitimate whitespace.

20.4 MEMORY FIELDS, AUTO-COMPACT, AND PROMETHEUS.MD (COMPLETED 2026-10-31)
--------------------------------------------------------------------------
The current project memory lives in five Forge fields: project, decisions, 
gotchas, manifest, philosophy. They are manually editable but previously had 
NO automatic fill path after the one-shot bootstrap. 

Chosen fix: auto-compact on DONE.
- When agentState.status === 'DONE', before stopping the loop, the loop
  switches the template to 'compact' (in `prompts.js`) and asks the AI to emit
  a memory object { project, decisions, gotchas, manifest, state }.
- The memory is applied via `applyInterviewMemory` using `workspaceStore.setKey`
  (fixing a critical bug where direct DOM assignment bypassed the reactive store).
- After updating the store, `savePrometheusMd()` is called to silently write the
  memory to a `PROMETHEUS.md` file in the target project directory.

PROMETHEUS.md integration:
- `forge/js/prometheus-md.js` contains pure string manipulation functions 
  (`formatPrometheusMd` and `parsePrometheusMd`) to serialize and deserialize 
  the Markdown file without DOM or store dependencies.
- `main.js` hooks `loadPrometheusMd` into the startup and project-switch flow, 
  making the disk file the source of truth when switching workspaces.
- Manual Load/Save buttons are added to the UI for user control.
- Regression tests added to `forge/tests.html` guarantee the memory extraction 
  from the MACHINE BLOCK and the Markdown format/parse round-trip never break.
```