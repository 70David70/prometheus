# Prometheus — repository structure

This file explains what every directory and file is for. For status, decisions,
known bugs and the roadmap, read `docs/HANDOFF.md` instead.

One command runs everything:

    node scripts/launch-chrome.js        (alias: npm start)

It builds the extension bundle, starts the local server, waits for it to be
healthy, then launches real Chrome with anti-throttle flags and opens Forge.
Quit every Chrome window first, or the flags will not apply (the launcher warns
if Chrome hands off to an existing instance).

## How the pieces fit

Forge (the web UI) builds a prompt and sends it over a WebSocket to the local
server. The server's chrome-driver hands it to the Chrome extension, which opens
an AI chat tab and injects the prompt with trusted input. The AI's reply is
captured and sent back to Forge, which parses it and (with the loop armed) writes
files, runs commands and calls tools, then reports results back to the AI.
Plugins add tools; the web-dev plugin can also open and drive localhost dev pages.

## Top level

| Path | What it is |
|---|---|
| `package.json` | Root scripts: `start`, `server`, `dev` (nodemon), `build:extension`, `check:imports`, `test:bridge`. |
| `README.md` | Public intro. Dual PolyForm license; no money wording. |
| `LICENSE` | PolyForm Noncommercial 1.0.0 OR PolyForm Small Business 1.0.0 (both official texts). |
| `ideas.txt` | Scratch ideas, not load-bearing. |
| `Funding.yml` | STRAY copy at the root. GitHub only reads `.github/FUNDING.yml`; this one can be removed. |
| `.github/FUNDING.yml` | The real sponsor button config (exact, case-sensitive path). |
| `server/` | Local Node backend. |
| `extension/` | The Chrome MV3 extension that drives AI tabs. |
| `agent-page/` | Generic scripts injected into every AI page. |
| `providers/` | One folder per AI site; all site-specific knowledge. |
| `forge/` | The web UI. |
| `plugins/` | Self-contained tools the AI can call. |
| `scripts/` | Build, run and probe entry points. |
| `tests/` | Regression tests. |
| `docs/` | HANDOFF.md (continuity) and this file. |

## server/ — the local backend (127.0.0.1:4321)

Loopback only, token protected, default-deny auth. Not a shell sandbox: the
command allowlist/blocklist are guardrails, not a security boundary.

- `server.js` — the Fastify app. Auth hook; routes `/run`, `/read`, `/write`,
  `/tree`, `/find`, `/info`; SSE `/events`; serves Forge statically; hosts
  plugins; and runs the `/agent-ws` WebSocket hub (extension + Forge sockets).
  `/run` kills the whole process tree after 120 s and stops screen-redrawing
  (TUI) programs early. `/write` is rooted at the project path and refuses
  escapes, `.git` and symlinks.
- `chrome-driver.js` — the agent registry and the request contract. Tracks every
  command by requestId + kind with timeouts, routes commands to the extension
  and events back to Forge, and runs the new-session probe.
- `providers.js` — loads `providers/*/metadata.js` on the Node side.
- `plugin-loader.js` — scans `plugins/`, validates manifests, resolves
  dependencies, skips plugins whose deps are missing.
- `plugin-registry.js` — the tool registry and the service registry
  (`registerService` / `getService`). Plugins resolve services lazily.
- `browser-control.js` — the GENERIC CDP surface plane for plugins. Enforces the
  loopback allowlist, bridge-port block, CDP method allowlist, per-call timeouts
  and cleanup. Knows no plugin by name.
- `package.json` — the server's own dependencies (fastify, ws, @fastify/*).

## extension/ — the Chrome MV3 extension

- `manifest.json` — permissions, host_permissions, content_scripts, commands.
- `background.js` — the service worker. WebSocket relay; tab management; CDP
  trusted input; capture ticks and capture-loss detection; tab hardening
  (anti-throttle); diagnostics relay; and the generic CDP proxy for dev surfaces
  (including the phase-3 pause watchdog that auto-resumes any paused dev tab).
- `ai-bundle.js` — GENERATED, do not edit. Built from `agent-page/` + `providers/`.
- `offscreen/` — `offscreen.html` / `.js`. Writes/reads the clipboard without
  stealing focus from the AI tab.
- `diagnostics/` — the throttle dashboard (`diagnostics.html/.css/.js`, opened by
  the toolbar icon), the in-page measurement probe (`diag-probe.js`) and its
  unthrottled worker clock (`diag-worker.js`).

Path rule: `chrome.runtime.getURL()` resolves from the EXTENSION ROOT, so moved
assets need their full folder prefix. HTML `src`/`href` resolve from the HTML
file, so files that move together keep their relative references.

## agent-page/ — generic AI-page scripts (no provider facts)

- `content-chat.js` — prompt injection and the response-capture state machine
  (IDLE → SENDING → AWAITING → STREAMING → SETTLING → COMPLETE/FAILED). Exposes
  `__prometheusTick()` so an unthrottled clock can drive it. Recovers tall
  virtualized code blocks via their Copy button.
- `dom-utils.js` — visibility checks, selector resolution, markdown conversion,
  code-block extraction, and trusted/synthetic input helpers.
- `dock-manager.js` — project-selection automation for sites that have projects
  (Qwen). Driven by the adapter's dock config.

## providers/ — one folder per AI site

Each site folder holds three files. A provider URL, class name or quirk must
NEVER appear in `server/`, `agent-page/` or `forge/`; if you find one, move it here.

- `metadata.js` — Node side: `{ id, label, url, note?, capabilities: { projects } }`.
- `adapter.js` — pure data pushed onto `globalThis.CockpitAdapters`: selectors,
  host test, text signals, dock config, paste config.
- `dom-hooks.js` — optional behavior: interruptions, chunking/length-limit,
  new chat, session probe.

Current sites: `qwen/`, `deepseek/`.

## forge/ — the web UI

- `index.html` — the app shell; holds the import map for vendored libraries.
- `tests.html` — in-browser parser/state tests (open `/tests.html`).
- `css/` — load order matters (later wins): `style.css` (base) then `codex.css`
  (layout/composer) then `panels.css` (modals/drawer). Colors are CSS variables.
- `vendor/` — offline libraries: nanostores, idb-keyval, marked, dompurify.
- `themes/` — one FOLDER per theme. `index.js` (registry), `_kit.js` (helpers),
  `_template/` (copy to add a theme), and the shipped themes: midnight, light,
  terminal, aurora, ember, nord, sakura.
- `js/main.js` — entry point and glue (still large).

### forge/js/core/ — state, parsing, files
- `state.js` — project state, persistence migration, the `switching` guard,
  deleteProject.
- `store.js` — the nanostores reactive store; binds each element to one key.
- `prompts.js` — a THIN FACADE over the context pipeline (buildPrompt,
  populateTemplateSelect, newChatNotice).
- `parser.js` — parses AI replies: headers, FILES, FIND/REPLACE, COMMANDS,
  MACHINE BLOCK, tool_calls, read_files, memory. Strips FILE hints, repairs a
  missing closing fence. Parsing executes nothing.
- `prometheus-md.js` — the PROMETHEUS.md memory file format (five fields, known
  `## ` headers, strips the generated tree).
- `filesystem.js` — reads/writes project files through the bridge (`/read`,
  `/write`), with the browser folder handle as fallback; applyPatch.

### forge/js/agent/ — the loop and transport
- `bridge.js` — HTTP client to the server; connection check; terminal output.
- `loop.js` — the agentic auto-loop: parse → execute → report, approval gate,
  retries, failure signatures, STOP, and the terminal memory-compact turn.
- `transport.js` — the transport seam (abstract interface).
- `ws-transport.js` — the live WebSocket transport to `/agent-ws`; exactly one
  socket, with teardown and retry.

### forge/js/context/ — what the AI actually sees
- `index.js` — assembles sections → hash → fit-to-budget → prompt text.
- `sections.js` — the registered sections (role, rules, output, memory, repo map,
  session log, tools) and the native-vs-MCP write guidance.
- `templates.js` — prompt templates (agent_start, agent_report, compact, etc.).
- `budget.js` — token estimation and clipping/trimming to fit the budget.
- `log.js` — session-log delta helpers.
- `chat-state.js` — per-agent record of what the chat already has (for deltas).
- `retrieval.js` — talks to code-intel: repo map, tool cache, prepareToolArgs,
  file reads, diagnostics.
- `settings.js` — context limits and hiddenTools (localStorage `prometheus-context`).

### forge/js/ui/ — the visible interface
- `dom.js` — toasts, the askUser dialog, DOM helpers.
- `palette.js` — the command palette (Ctrl+K).
- `composer.js` — the chat input: provider pill, slash commands, send/stop.
- `chat-search.js` — chat search (Ctrl+F).
- `context-meter.js` — the "next prompt / chat so far" context chip.
- `prefs.js` — text size, chat width, notifications, sound.
- `settings.js` — the Settings modal.
- `tools-modal.js` — the Tools & plugins modal (grouped tools, run forms).
- `drawer.js` — the bottom drawer: Reply / Activity / Terminal tabs.
- `folder-panel.js` — UNUSED (still imported by main.js; remove both together).
- `registries/` — `panels.js`, `tabs.js`, `components.js`. NOT wired yet; decide
  when the in-Forge viewer (web-dev phase 4) is built.

## plugins/ — tools the AI can call

Each plugin is self-contained: `plugin.json` (manifest), optional `package.json`
+ `node_modules` (deps install INSIDE the plugin), optional `server.js` (bridge
env) and `client.js` (UI env).

- `code-intel/` — code intelligence (read-only). `lib/languages.js` (add a
  language here), `walk.js`, `symbols.js`, `project.js`, `checkers.js`,
  `tools.js`. Tools: repo_map, search_code, find_symbol, read_code, check_syntax.
- `mcp-filesystem/` — MCP client for `@modelcontextprotocol/server-filesystem`.
  `server.js` spawns it and forwards its tools. `plugin.json` `config.allowedDirs`
  must cover every project root the AI should reach.
- `git-auto-commit/` — UI-env plugin (`client.js`) that commits after AI writes.
- `example-tool/` — a minimal example plugin (get_system_time).
- `web-dev/` — open, inspect, test and debug localhost web apps (§31). See below.

### plugins/web-dev/
- `server.js` — plugin init: serves the fixture on its own port, registers
  `web_cdp_probe` (a permanent self-test), then registers the tools, serve and
  auto-reload.
- `fixture.html` / `fixture.js` — the built-in test page (and its external script)
  used by the self-test and the regression suite.
- `lib/state.js` — per-page console/network buffers with cursors (capped).
- `lib/layout.js` — in-page outline and snapshot expressions (sent as text).
- `lib/shots.js` — saves screenshots OUTSIDE the repo (never served over GET).
- `lib/overlay.js` — the visual layer: change highlights, action cursor, ripple.
- `lib/tools.js` — the observe/act tools: web_open, web_console, web_network,
  web_layout, web_eval, web_screenshot, web_present, web_close, web_reload,
  web_overlay, web_act, web_wait_for, web_viewport, web_debug, web_debug_wait.
- `lib/serve.js` — `web_serve`: static server per folder on its own loopback port.
- `lib/auto-reload.js` — reloads served surfaces after a successful `/write`.
- `lib/debug.js` — phase 3: auto-trap, auto-capture a "crime-scene report" on any
  pause, auto-resume, dedupe + flood guard, and push reports into tool results.
- `test/run.js` — the 40-test regression (needs the app + extension running).

## scripts/

- `launch-chrome.js` — the one-command launcher (build → server → Chrome).
- `build-extension.js` — builds `ai-bundle.js`; syntax-checks each provider so one
  broken provider cannot break another.
- `check-forge-imports.js` — verifies every Forge import resolves.
- `ws-probe.js` — end-to-end prompt over the WebSocket hub.
- `present-focus-probe.js` — verifies Wayland window-focus behavior for auto-present.

## tests/

- `bridge.test.js` — HTTP/auth tests (needs the server running).

## docs/

- `HANDOFF.md` — the continuity document: status, decisions, bugs, roadmap.
- `STRUCTURE.md` — this file.

## Build rule

Anything under `agent-page/` or `providers/` is compiled into
`extension/ai-bundle.js`. After changing those, rebuild and reload the extension:

    node scripts/build-extension.js

`launch-chrome.js` does this automatically on every start.

What needs a reload/restart:
- `forge/**` → Ctrl+R in Forge.
- `agent-page/**` or `providers/**` → rebuild + reload the extension.
- `extension/background.js`, `manifest.json`, `offscreen/`, `diagnostics/` →
  reload the extension (no bundle rebuild).
- `server/**` or plugin server code → restart the launcher.
- `plugins/*/client.js` (UI plugins) → Ctrl+R in Forge.

## Checks

    node scripts/check-forge-imports.js   # every Forge import resolves
    node tests/bridge.test.js             # needs the server running
    node plugins/web-dev/test/run.js      # 40 tests; needs app + extension running
    node scripts/ws-probe.js              # end-to-end prompt over the WebSocket