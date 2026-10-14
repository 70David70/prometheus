# Qwen Prompt Cockpit — File-by-File Documentation

## How the pieces talk to each other

```
┌──────────────┐  postMessage   ┌────────────────────┐  chrome.runtime  ┌─────────────────┐
│  index.html  │ ◀────────────▶ │ content-cockpit.js │ ◀──────────────▶ │  background.js  │
│  (Cockpit)   │                │  (in Cockpit tab)  │                  │ (service worker)│
└──────────────┘                └────────────────────┘                  └─────────────────┘
       │                                                                        │
       │ fetch (token)                                            chrome.runtime │
       ▼                                                                        ▼
┌──────────────┐                                                   ┌────────────────────┐
│  bridge.js   │  serves /plugins + /plugin/*.js                   │  content-chat.js   │
│  :4321       │ ────────────────────────────────────────────────▶ │  (in AI chat tab)  │
│  /run /tree  │                                                   │  + adapters.js     │
│  /read /find │                                                   └────────────────────┘
└──────────────┘
       │
       │ reads
       ▼
┌──────────────┐
│   plugins/   │   git-auto-commit.js, (future: blender.js, telegram.js, ...)
└──────────────┘
```

- `index.html` never talks to the AI site directly — the extension is the wormhole.
- `index.html` talks to `bridge.js` over HTTP with a token, and also fetches plugin code from it.
- The extension's `background.js` routes messages between the Cockpit tab and the AI tab.
- Plugins run inside the Cockpit page, sandboxed by the bridge-served loader, and use `CockpitAPI` to act.

---

## index.html  (the Cockpit)
The entire frontend in one file. Sections:
- **Context & Memory** — long-term (PROJECT/DECISIONS/GOTCHAS/MANIFEST) and short-term (TASK/CONSTRAINTS/CURRENT CODE/SESSION LOG/ERROR) fields, saved to `localStorage` per workspace.
- **Prompt Builder** — `templates{}` assemble fields into a strict prompt; `buildPrompt()` renders it. **🚀 Send to Chat** hands it to the transport. Plugin-registered templates also appear here.
- **Response Parser** — `parseAgentResponse()` splits the AI's markdown into STATUS/SUMMARY/FILES/COMMANDS/PATCHES/read_files. `renderChecklist()` turns that into buttons.
- **Project Awareness (Phase 7.5)** — 🌲 Load Project Tree pulls `/tree` into FILE MANIFEST; when the AI lists `read_files`, Parse auto-loads them via `/read` into CURRENT CODE and pre-fills the report box.
- **Action Dashboard** — Write-to-Disk / Apply-Patch use the File System Access API; Run uses the bridge.
- **Report Builder** — packs command output into `errorLog`/`sessionLog`, switches to `agent_report`, and auto-sends.
- **Plugins panel** — 🧩 shows loaded plugins and a live console.
- **`window.CockpitAPI` (v2)** — the plugin runtime (see below).

## window.CockpitAPI (v2)
The bridge between the Cockpit and any plugin.
- **Observe:** `on(event, cb)` for `promptBuilt`, `commandExecuted`, `responseParsed`, `fileWritten`, `patchApplied`, `pluginLoaded`, `projectSwitched`.
- **Act:** `runCommand(cmd, {silent, cwd})`, `readFile(path, cwd)`, `getField(id)`, `setField(id, val)`, `toast(msg)`.
- **Extend:** `registerPlugin({id, name, version, onLoad})`, `registerTemplate(id, label, buildFn)`.
- **Persist:** `getPluginSettings(id)`, `setPluginSettings(id, obj)`.
- **Debug:** `log(pluginId, msg)` → Plugins console.
- **Security:** `getSettings()` redacts the bridge token.

## bridge-server/bridge.js  (the Local Bridge, v3)
A tiny HTTP server the browser can't live without (browsers can't run shell commands or load `file://` scripts).
- **`/health`** — open (no token) so the UI can show online/offline. Returns version + cwd.
- **`/info`** — cwd, home, platform, port.
- **`/find?name=`** — searches the home folder for a directory (the "Find" button).
- **`/run`** — executes a command. Pipeline: `checkDangerous()` → forbidden-char check → `$()` check → per-pipe-segment whitelist check → `validateCwd()` → `spawn`. Returns stdout/stderr/exit code.
- **`/tree?cwd=&depth=`** — returns the project's directory tree (Project Awareness). Confined to the project folder, skips junk dirs.
- **`/read`** — safely reads one file inside the project folder (no traversal, no dotfiles, 500KB cap).
- **`/plugins`** — lists `.js` files in `plugins/`.
- **`/plugin/:name`** — serves one plugin's source as `application/javascript`.
- **Security**: token auth, `ALLOWED_PREFIXES` whitelist, `DANGEROUS_PATTERNS` blocklist, `FORBIDDEN_CHARS`, and the `./` guard.
- Runs as a **systemd user service** (`qwen-bridge`) so it starts at boot.

## extension/manifest.json
Declares the extension (Manifest V3). Grants `tabs`, host permissions for the AI sites and for `file://`/`localhost` (the Cockpit). Registers the background service worker and two content scripts.

## extension/background.js  (service worker)
The router. Receives messages and forwards them:
- `PING` → reports how many AI tabs are open.
- `PROMPT_READY` → finds the most-recent AI tab and tells it to inject the prompt.
- `RESPONSE_SCRAPED` → delivers the scraped text back to every Cockpit tab.
Returns clear error strings so the Cockpit can show *why* something failed.

## extension/adapters.js
Site-specific selector profiles (Qwen, Claude, ChatGPT). Each adapter lists CSS selectors for the input box, send button, stop button, and message containers. Adding a new AI site = adding one object here.

## extension/content-chat.js  (runs on the AI site)
- **Injector** — finds the visible input, sets the prompt using the React-safe native value setter, clicks Send (or presses Enter).
- **Scraper** — polls until the assistant message stops changing, then converts the rendered DOM back into markdown **with real code fences** (so the parser still detects FILES/COMMANDS) and sends it to the background.

## extension/content-cockpit.js  (runs on index.html)
Translates between `window.postMessage` (page) and `chrome.runtime` (extension). Announces itself (`TRANSPORT_READY`) so the Cockpit can show the green "attached" status.

## plugins/git-auto-commit.js  (the first plugin)
Demonstrates the full plugin loop:
- Registers via `CockpitAPI.registerPlugin`.
- Watches `fileWritten` and `patchApplied` events.
- On first trigger, checks `git status`; if not a repo, runs `git init` + sets user identity.
- Runs `git add -A` and `git commit -m "agent: <reason> - <task>"` (debounced to 3s).
- Logs every step to the Plugins console.
This makes every AI change a revertable snapshot automatically.

## README.md
User-facing overview, setup, security model, plugin system, roadmap.

## masterHandOff.txt
The prompt you paste into a fresh AI session to resume the project with full context.

## DOCUMENTATION.md
This file.