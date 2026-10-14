# Qwen Prompt Cockpit

A zero-dependency **manual agentic framework** that turns free-tier AI chat websites into a near-agentic engine for real work — reverse engineering, full-stack dev, game dev, 3D scripting, and any loopable task.

## Philosophy
Web chat interfaces (Qwen, Claude, etc.) give generous free access to flagship models, but no agentic abilities. This project treats the chat box as a raw text-in/text-out pipe and wraps it with a context manager, an execution dashboard, a local bridge, a browser transport, and a plugin system — so the AI can write code, write files to disk, run commands, read the project, and see the results, while **you stay the approval gate**.

## Architecture
Five components work together:

- **Cockpit (`index.html`)** — single-file HTML/JS. Stores memory, builds prompts, parses AI responses into an actionable checklist, writes files via the File System Access API, reports results back, and hosts the plugin runtime. Exposes `window.CockpitAPI` (v2).
- **Bridge (`bridge-server/bridge.js`, v3)** — local Node.js server running as a systemd user service. Executes whitelisted terminal commands, exposes project discovery endpoints (`/tree`, `/read`, `/find`), and serves plugins from the `plugins/` directory.
- **Transport (`extension/`)** — Manifest V3 browser extension that injects prompts into the AI chat tab and scrapes responses back into the Cockpit automatically.
- **Plugins (`plugins/`)** — single-file JS modules loaded at startup via the bridge. They hook into Cockpit events and can drive the loop (run commands, read/write files, register templates, add UI).
- **Docs** — `README.md`, `masterHandOff.txt` (fresh-session context), and `DOCUMENTATION.md` (file-by-file).

```
qwen-manual-Harness/
├── index.html              # the Cockpit (frontend + plugin runtime)
├── bridge-server/
│   └── bridge.js           # the Local Bridge (v3, serves plugins)
├── plugins/
│   └── git-auto-commit.js  # first plugin (auto-commits AI changes)
├── extension/
│   ├── manifest.json       # Manifest V3 definition
│   ├── background.js       # service worker / message router
│   ├── adapters.js         # per-site selector profiles
│   ├── content-chat.js     # injects prompts + scrapes responses
│   └── content-cockpit.js  # bridges the Cockpit <-> extension
├── README.md
├── masterHandOff.txt       # paste this into a fresh AI session
└── DOCUMENTATION.md        # file-by-file explanations
```

## Setup

### 1. Bridge (auto-start)
```bash
cd bridge-server
systemctl --user enable --now qwen-bridge
cat ~/.config/qwen-cockpit/bridge-token     # copy this token
```
To restart after editing `bridge.js`: `systemctl --user restart qwen-bridge`

### 2. Cockpit
- Open `index.html` in Chrome/Edge.
- `chrome://extensions` → enable **"Allow access to file URLs"** for the Transport extension.
- Paste the token into **Bridge token** → **Test Bridge** (top border turns green).
- Set **Project path** and **Select Project Folder** (point them at the same folder).

### 3. Transport extension
- `chrome://extensions` → Developer mode → **Load unpacked** → select the `extension/` folder.
- Keep one Cockpit tab and one AI-chat tab open. Status line should read **"Transport: ready (1 AI tab)"**.
- **🚀 Send to Chat** auto-types the prompt; **Build & Load Report Prompt** auto-sends the report.

### 4. Plugins
- Drop a `.js` file into `plugins/`. It's auto-loaded on next Cockpit start.
- Watch the **🧩 Plugins** panel (top of the page) for load status and the plugin console.
- The bundled **Git Auto-Commit** plugin initializes a repo if needed and commits every file write/patch the agent makes.

## Security model (bridge)
1. **Localhost only** (`127.0.0.1`).
2. **Token auth** — every request except `/health` must send the 32-char token.
3. **Whitelist** — only approved command prefixes run.
4. **Dangerous-pattern filter** — rejects `sudo`, `rm -rf /`, `mkfs`, `dd`, fork bombs, etc. even if they pass the whitelist.
5. **Forbidden chars** — blocks `; & ` < >` and `$()`, so commands can't chain, redirect, or substitute.
6. **`./` guard** — can run compiled binaries in the project folder, but not path-traversal (`./..`).
7. `/read` and `/tree` are confined to the project folder and block dotfiles.
8. **Plugin token redaction** — `CockpitAPI.getSettings()` hides the bridge token from plugins.

To allow a new tool, add its prefix to `ALLOWED_PREFIXES` in `bridge.js`, then restart the service.

## Plugin system
`window.CockpitAPI` (v2) gives plugins both observation and action:
- **Observe:** `on('fileWritten' | 'patchApplied' | 'commandExecuted' | 'responseParsed' | 'promptBuilt' | ...)`
- **Act:** `runCommand(cmd, {silent})`, `readFile(path)`, `getField(id)`, `setField(id, val)`, `toast(msg)`
- **Extend:** `registerPlugin({...})`, `registerTemplate(id, label, buildFn)`
- **Persist:** `getPluginSettings(id)`, `setPluginSettings(id, obj)`
- **Debug:** `log(pluginId, msg)` → shown in the Plugins console

## Roadmap
- [x] Phase 1–6 — Core UI, parser, report builder, workspaces, file/patch applier, local bridge.
- [x] Phase 7 — Browser Extension Transport (auto inject/scrape + report auto-send).
- [x] Phase 7.5 — Project Awareness (project tree + AI-requested files auto-fill CURRENT CODE).
- [x] Phase 7.6 — Plugin System & API v2 (bridge-served plugins + Git Auto-Commit demo).
- [ ] **Phase 8 — Full Loop Automation** (approval gates, auto-retries).
- [ ] Phase 9 — Account pool & cooldowns.
- [ ] Phase 10 — Cross-platform context reloading.

See `DOCUMENTATION.md` for a file-by-file explanation.