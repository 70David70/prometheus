# Project Structure

Prometheus is organized into five top-level folders. Each has one job.
If you are unsure where a new file belongs, look at the "Rule of thumb" at
the bottom.

---

## `bridge-server/` — local HTTP backend

A Fastify server bound to `127.0.0.1:4321`. It serves:

- **The Forge UI** as static files from `forge/`
- **Command execution** (`POST /run`) with an allowlist and dangerous-pattern
  blocklist
- **File reading** (`POST /read`, `GET /tree`) with path-traversal protection
- **Plugin hosting** — bridge-side plugins and MCP server connections
- **Server-Sent Events** (`GET /events`) for live command output

Every protected route requires `X-Bridge-Token`. The token lives at
`~/.config/qwen-cockpit/bridge-token`.

This folder is **not** the AI transport. It is the local tool backend. It
would still be useful even if Electron disappeared tomorrow.

---

## `electron/` — desktop shell

The Electron app that presents the Forge UI and the connected AI agent tabs
in one window. It does not re-implement any AI-page logic; instead it loads
`ai-page/*` into each agent view as a preload script and drives them over IPC.

- `main.js` — Electron entry. Creates the window, tab bar, Forge view, and one
  `WebContentsView` per connected agent. Reads the current project name from
  Forge and triggers auto-dock on connect.
- `preload.js` — Forge-side preload. Replaces the old `content-cockpit.js`;
  relays `window.postMessage` from Forge to the main process and back.
- `transport.js` — agent registry, prompt send, response capture, dock state.
  Tested by `tests/transport.test.js`.
- `providers.js` — the supported AI sites (`id`, `url`, `capabilities`).
  This is the ONLY place AI sites are listed.
- `ai-preload-shim.js` — a `chrome.runtime` shim so the scripts in `ai-page/`
  keep working unchanged.
- `build-ai-preload.js` — bundles `ai-page/*` + the shim into a single
  `ai-preload.generated.js` on every start. The generated file is gitignored.
- `tabbar.html`, `tabbar-preload.js` — the top tab bar (Forge + connected
  agents + site picker + Connect agent button).

### `electron/ai-page/` — code injected into AI chat tabs

These files run *inside* each AI chat page (Qwen, DeepSeek, ...) as a preload
script. They only touch the DOM; they do not have direct Node.js access.

- `adapters.js` — **pure data**. Provider host regexes, DOM selectors, dock
  configuration. Add a provider here to support a new AI site.
- `dom-utils.js` — DOM primitives: visibility, Markdown conversion, code-block
  extraction, composer interaction.
- `content-chat.js` — response-capture state machine and session state
  reporting.
- `dock-manager.js` — project-aware sidebar navigation (Qwen only today).

---

## `forge/` — the Forge web UI

Served by the bridge at `http://127.0.0.1:4321/`. Standard ES modules, no build
step. `forge/js/` has one file per concern: prompts, parser, loop, state, etc.

`forge/tests.html` is the browser-based parser test suite. It lives here (not
in `tests/`) because it has to be served by the bridge to import `marked` from
`esm.sh`. Moving it would require a new Fastify route.

---

## `plugins/` — self-contained capability plugins

Each plugin has its own directory, its own `plugin.json` manifest, and its own
`node_modules/`. Bridge-side plugins register tools the AI can call; UI-side
plugins listen to Forge events. See `docs/HANDOFF.md` §9.5 for the plugin
development guide.

The separate `node_modules/` per plugin is intentional: Node.js module
resolution walks up the directory tree, not sideways, so a plugin that needs
`@modelcontextprotocol/sdk` must install it inside its own folder.

---

## `tests/` — automated regression suites (Node)

- `tests/bridge.test.js` — exercises the Fastify routes against a running
  bridge.
- `tests/transport.test.js` — replays a fixed scenario through
  `electron/transport.js` and compares to `tests/transport.golden.json`. Runs
  without Electron (fake `ipcMain`).
- `tests/transport.golden.json` — the recorded event log the transport test
  compares against. Only regenerate with `--update` after an intentional
  behaviour change.

The browser-based parser test lives in `forge/tests.html` (see above).

---

## `docs/` — documentation

- `HANDOFF.md` — the master engineering handoff. Read this before making any
  change; update it whenever a fix lands or an architectural decision is made.
- `STRUCTURE.md` — this file.

---

## Rule of thumb

- Only loaded by Electron's main process or a preload script? → `electron/`
- Injected into an AI chat page's DOM? → `electron/ai-page/`
- Served to a browser page (Forge)? → `forge/`
- Extends tool capability? → `plugins/`
- Node-only regression test? → `tests/`