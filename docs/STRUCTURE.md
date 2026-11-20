# Prometheus — repository structure

One command runs everything:

    node scripts/launch-chrome.js

It builds the extension bundle, starts the local server, then launches real Chrome
with anti-throttle flags and opens Forge. Quit every Chrome window first, or the
flags will not apply (the launcher warns if this happens).

## Top level

| Folder | Responsibility |
|---|---|
| `server/` | Local Node backend. Serves Forge, runs validated commands, reads project files, hosts plugins, and routes agent traffic over a WebSocket hub. Loopback only, token protected. |
| `extension/` | The Chrome extension. Opens and drives AI chat tabs, provides trusted input via CDP, and keeps hidden tabs unthrottled. |
| `agent-page/` | Generic scripts injected into every AI page: the capture state machine, DOM helpers, and project docking. Contains no provider-specific facts. |
| `providers/` | One folder per AI site. All site-specific knowledge lives here and nowhere else. |
| `forge/` | The web UI. Chat, projects, prompt building, parsing, the auto-loop, and the workspace drawer. |
| `plugins/` | Tools the AI can call. Each plugin is self-contained with its own manifest and dependencies. |
| `scripts/` | Build and run entry points. |
| `tests/` | Regression tests. |
| `docs/` | HANDOFF.md (continuity) and this file. |

## server/

- `server.js` — Fastify app: auth hook, `/run`, `/read`, `/tree`, `/find`, SSE,
  static Forge, plugin host, and the `/agent-ws` WebSocket hub.
- `chrome-driver.js` — agent registry and request contract. Same message shapes
  Forge already speaks; routes commands to the extension and events back.
- `providers.js` — loads `providers/*/metadata.js` (Node side).
- `plugin-loader.js`, `plugin-registry.js` — manifest scanning and the tool registry.

## extension/

- `manifest.json` — MV3 manifest.
- `background.js` — service worker: WebSocket relay, tab management, CDP trusted
  input, capture ticks, tab hardening, diagnostics relay.
- `ai-bundle.js` — **generated**, do not edit. Built from `agent-page/` + `providers/`.
- `offscreen/` — offscreen document that writes the clipboard without stealing focus.
- `diagnostics/` — the throttle dashboard (`diagnostics.*`), the in-page measurement
  probe (`diag-probe.js`) and its unthrottled worker clock (`diag-worker.js`).

Path rule: `chrome.runtime.getURL()` resolves from the extension root, so moved
assets need their full folder prefix. HTML `src`/`href` resolve from the HTML file,
so files that move together keep their relative references.

## agent-page/

- `content-chat.js` — prompt injection and the response-capture state machine.
  Exposes `__prometheusTick()` so an unthrottled clock can drive it.
- `dom-utils.js` — visibility, selector resolution, markdown conversion,
  code-block extraction, trusted/synthetic input.
- `dock-manager.js` — project selection automation for sites that have projects.

## providers/

Each site folder holds:

- `metadata.js` — Node side: `{ id, label, url, capabilities: { projects } }`.
- `adapter.js` — pure data: selectors, host test, text signals, dock config.
- `dom-hooks.js` — optional behaviour: interruptions, chunking, new chat, session probe.

Rule: a provider URL, class name or quirk must never appear in `server/`,
`agent-page/` or `forge/`. If you find one, move it here.

## forge/

- `js/core/` — state, store, prompt facade, parser, memory file, filesystem.
- `js/agent/` — the loop, the transport seam, the bridge client, and the
  WebSocket transport used outside Electron.
- `js/context/` — what the AI actually sees: sections, templates, budget, chat state.
- `js/ui/` — composer, drawer, palette, settings, tools, chat search, meters.
- `themes/` — one folder per theme.

## Build rule

Anything under `agent-page/` or `providers/` is compiled into
`extension/ai-bundle.js`. After changing those, rebuild and reload the extension:

    node scripts/build-extension.js

`launch-chrome.js` does this automatically on every start.

## Checks

    node scripts/check-forge-imports.js   # every Forge import resolves
    node tests/bridge.test.js             # needs the server running
    node scripts/ws-probe.js              # end-to-end prompt over the WebSocket