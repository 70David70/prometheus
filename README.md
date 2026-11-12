<div align="center">

# ⚡ Prometheus

### Local-First Agentic AI Framework

**Turn the AI chat websites you already use into a full agentic development partner — no API keys, no credits, no lock-in.**

[![Stage 5 In Progress](https://img.shields.io/badge/Stage%205-In%20Progress-f59e0b?style=for-the-badge)](./docs/HANDOFF.md)
[![Windows](https://img.shields.io/badge/Windows-Installer-0078d6?style=for-the-badge)](#-installation)
[![Linux](https://img.shields.io/badge/Linux-Source%20%2B%20AppImage-fcc624?style=for-the-badge)](#-installation)
[![MCP Compatible](https://img.shields.io/badge/MCP-Model%20Context%20Protocol-blueviolet?style=for-the-badge)](#-plugins--mcp)
[![License: PolyForm](https://img.shields.io/badge/License-PolyForm%20Noncommercial%20%7C%20Small%20Business-blue?style=for-the-badge)](./LICENSE)

[Install](#-installation) •
[Features](#-features) •
[Using Prometheus](#-using-prometheus) •
[Architecture](#-architecture) •
[Plugins](#-plugins--mcp) •
[License](#-license)

</div>

---

## 🌟 What is Prometheus?

Prometheus is a **local-first agentic framework** that turns AI chat websites into development partners. **Qwen** is fully supported today; every site is a self-contained folder, so more can be added without touching the core.

Instead of paid API keys, Prometheus runs a control loop between three parts:

- **Forge** — a clean, Codex-style workbench for prompts, project memory, and the agent loop.
- **Electron shell** — one window that hosts Forge and opens each AI chat as an embedded agent view.
- **Local Node.js bridge** — controlled access to a real terminal, file reads/writes, plugins, and MCP servers.

**The AI reasons. You control the tools. Your files, commands, and project state stay on your machine.**

```text
┌─────────────┐         ┌──────────────┐         ┌─────────────┐
│   Forge UI  │◄───────►│   Electron   │◄───────►│   AI Chat   │
│             │   IPC   │  (transport) │   DOM   │ (Qwen/etc.) │
└──────┬──────┘         └──────────────┘         └─────────────┘
       │ HTTP/SSE
       ▼
┌─────────────────────────────────────────────────────────┐
│                Node.js Bridge (Fastify)                 │
│  ┌──────────┐  ┌──────────┐  ┌─────────────────────┐    │
│  │ Terminal │  │ Plugins  │  │ MCP Servers (stdio) │    │
│  │ (PTY)    │  │          │  │                     │    │
│  └──────────┘  └──────────┘  └─────────────────────┘    │
└─────────────────────────────────────────────────────────┘
```

---

## ✨ Features

### 🧠 Agentic control loop
- **Auto-parse → auto-execute → auto-report**, behind an approval gate.
- Expected exit codes and output verification; retry limits, repeated-error detection, and an emergency **Stop**.
- Parses files, exact-text patches, commands, and `tool_calls` from every reply.

### 🧠 Context & code intelligence
- **Smart context pipeline:** sends only what changed each turn, with a token budget, so long sessions stay cheap and coherent.
- **`code-intel` plugin:** `repo_map`, `search_code`, `find_symbol`, `read_code` (line ranges / single symbols), and `check_syntax` — the AI reads your repo precisely instead of guessing.
- A live **context meter** shows what the next prompt will contain.

### 🧩 Project memory that survives interruptions
- **`PROMETHEUS.md`** in your project: brief, architecture, decisions, gotchas, and current state — plain Markdown you can edit and commit.
- Memory **checkpoints** after each finished step, **auto-compact** on `DONE`, **new-chat detection**, and **length-limit recovery**.

### 🖥️ A real terminal
- Commands run in a **pseudo-terminal** (`node-pty`), so interactive programs work; clean pipe fallback if unavailable.
- **Git Bash on Windows** (just like VS Code), your shell on Linux/macOS.
- Live output in the drawer, ANSI cleanup, Ctrl+C, and a 120s runaway-kill of the whole process tree.

### 🎨 Modern workbench
- Codex-style layout: file explorer, chat, and a **bottom drawer** (Reply / Activity / Terminal).
- **7 themes**, command palette (`Ctrl+K`), chat search (`Ctrl+F`), slash commands, prompt history, and per-project drafts.

### 🛠️ Universal tools & MCP
- AI-native `tool_calls`, a dynamic capability registry, and **Model Context Protocol** support (filesystem, and the same pattern for SQLite, GitHub, and more).
- Bridge-side and UI-side plugins, each with isolated dependencies.

### 🔒 Local-first security
- Loopback-only bridge, **deny-by-default** token auth, command allowlist + blocklist, path/symlink/dot-file protection, sandboxed AI views. **No paid API dependency.**

---

## 📦 Installation

### 🪟 Windows (the easy way)

**1. Install these first**

| Tool | Why you want it | Get it |
|---|---|---|
| **Git for Windows** | Prometheus runs commands in **Git Bash** (like VS Code). Without it, commands fall back to `cmd.exe`. Also powers the git plugin. | [gitforwindows.org](https://gitforwindows.org) |
| **Node.js (LTS)** | Needed for the **MCP filesystem** tools and for building from source. | [nodejs.org](https://nodejs.org) |

> The app itself launches without these, but install both for the full toolset. Use the default options in each installer.

**2. Install Prometheus**
- Download `Prometheus Setup *.exe` from the [**Releases**](https://github.com/70David70/qwen-manual-Harness/releases) page and run it.
- Windows SmartScreen may warn (the app is unsigned): click **More info → Run anyway**.

**3. First launch**
1. Open **Prometheus**. On the start screen, create or pick a project.
2. Open **Settings** (left sidebar) → **Connection**, paste your bridge token, click **Test**.
   - Find the token: press `Win + R`, run `notepad %USERPROFILE%\.config\qwen-cockpit\bridge-token`, and copy its contents.
3. In the left sidebar, set your **project path** (e.g. `C:\Users\you\projects\my-app`) and click **Link folder**.
4. In the chat box, click the **provider pill** → **Qwen**, and log in once (the login is remembered).
5. Type a task and press **Send**. Flip on the **Auto-loop** chip to let it parse, execute (with approval), and report automatically.

> Prefer to build the installer yourself? See [Building](#-building-installers).

### 🐧 Linux (from source)

```bash
git clone https://github.com/70David70/qwen-manual-Harness.git
cd qwen-manual-Harness

npm install                              # app + bridge dependencies
cd plugins/mcp-filesystem && npm install && cd ../..   # MCP filesystem tools

npm run electron:dev
```

Then follow **First launch** above. Your token is at `~/.config/qwen-cockpit/bridge-token` (`cat` it). Port `4321` must be free.

### 🍎 macOS (from source, untested)

The same steps as Linux should work, but macOS is not a tested target yet. Issues and PRs welcome.

> **Note:** Forge loads a few libraries from the internet at startup, so an internet connection is required.

### 🔨 Building installers

```bash
npm run pack        # unpacked build for your current OS (release/)
npm run dist:win    # Windows installer (works cross-platform; no native build tools needed)
npm run dist:linux  # Linux AppImage
```

Output lands in `release/`. The Windows build ships prebuilt `node-pty` binaries, so it cross-compiles cleanly from Linux.

---

## 🚀 Using Prometheus

- **Chat box** — type a task, press `Enter` to send (`Shift+Enter` for a newline). The **provider pill** connects/switches agents; the **Auto-loop** chip arms the loop.
- **Bottom drawer** (`Ctrl+J`) — **Reply** (parsed files/patches/commands with Run/Write/Apply), **Activity** (what ran), **Terminal** (live output).
- **Command palette** (`Ctrl+K`) and **slash commands** (`/help`, `/fresh`, `/preview`, `/loop`, `/stop`, …).
- **Settings** — connection, project folder, auto-loop options, memory, and **Appearance** (themes, text size, notifications).
- **Tools & plugins** — browse and run registered tools, grouped by plugin.

```text
1. Build prompt ──► 2. Send to AI ──► 3. Parse response
       ▲                                     │
       │                                     ▼
5. Report results ◄── 4. Execute actions ◄───┘
```

The loop continues until the AI reports `DONE`, `BLOCKED`, or `NEED_INFO`, or a safety limit stops it. Every executable step can require your approval.

---

## 🏗️ Architecture

Three layers — Forge (UI), Electron (shell + transport), and the Node.js bridge. All site-specific knowledge lives in `providers/`.

```text
┌──────────────────────────────────────────────────────────────┐
│                          FORGE UI                            │
│   core/ (state · parser · prompts · filesystem)              │
│   agent/ (loop · transport · bridge)                         │
│   context/ (pipeline · budget · retrieval · templates)       │
│   ui/ (composer · drawer · palette · themes · settings)      │
└──────────────────────────────────────────────────────────────┘
                 window.postMessage: FROM_COCKPIT / TO_COCKPIT
                              ▼
┌──────────────────────────────────────────────────────────────┐
│                    ELECTRON (main process)                   │
│   transport.js (agent registry) · providers.js · tab bar     │
│   AI preload: dom-utils · content-chat · dock-manager        │
│              + providers/<name>/adapter.js + dom-hooks.js    │
└──────────────────────────────────────────────────────────────┘
                    HTTP/SSE on 127.0.0.1:4321
                              ▼
┌──────────────────────────────────────────────────────────────┐
│                    NODE.JS BRIDGE (Fastify)                  │
│   /run (PTY terminal) · /read · /tree · /api/tools · SSE     │
│   capability registry + plugin loader → MCP servers (stdio)  │
└──────────────────────────────────────────────────────────────┘
```

| Component | Responsibility |
|---|---|
| **Forge UI** | Prompts, workspace state, parsing, the loop, execution controls, themes. |
| **Electron shell** | Hosts Forge + one view per agent; routes prompts/replies over IPC; tracks session & dock state. |
| **AI preload** | Prompt injection, response capture, session reporting, project navigation. Site details come from `providers/<name>/`. |
| **`providers/`** | One folder per AI site: metadata, selectors, site-specific behavior. |
| **Node.js bridge** | Authenticated terminal/file access, tool dispatch, plugins, SSE. |
| **MCP servers** | Extra tools via the Model Context Protocol. |

---

## 🔌 Plugins & MCP

Plugins run in the bridge, in the Forge UI, or both. Each installs its own dependencies in its own folder.

```text
plugins/my-plugin/
├── plugin.json      # required manifest
├── package.json     # isolated dependencies (if any)
├── server.js        # bridge environment
└── client.js        # UI environment
```

**Bridge tool example**

```javascript
// plugins/my-plugin/server.js
module.exports = {
  init: async (app, registry, config) => {
    registry.registerTool('my-plugin', {
      name: 'my_tool',
      description: 'Does something cool',
      parameters: {
        type: 'object',
        properties: { target: { type: 'string', description: 'What to act on' } },
        required: ['target']
      }
    }, async (args) => {
      // Validate args: AI output is untrusted input.
      return { success: true, result: '...' };
    });
  }
};
```

The AI calls it from its `MACHINE BLOCK`:

```json
{ "status": "READY", "tool_calls": [ { "name": "my_tool", "arguments": { "target": "hello" } } ] }
```

**Shipped plugins:** `code-intel` (repo map / search / symbols / range reads / syntax checks), `mcp-filesystem` (16 filesystem tools via MCP), `example-tool`, and `git-auto-commit` (UI).

The `mcp-filesystem` plugin launches the official [Model Context Protocol](https://modelcontextprotocol.io) filesystem server over stdio and registers its tools. The same pattern works for SQLite, GitHub, browser automation, and more. See the [Plugin Guide](./docs/HANDOFF.md#95-plugin-development-guide).

---

## ➕ Adding an AI site

Create `providers/<name>/`:

| File | Purpose |
|---|---|
| `metadata.js` | `{ id, label, url, capabilities: { projects } }` — lists the site in the picker. |
| `adapter.js` | Pure data: host test, DOM selectors, optional project-sidebar (dock) config. |
| `dom-hooks.js` | Optional behavior: interruptions, chunked replies, "new chat", session detection. |

No core edits needed. A broken provider is skipped without affecting the others. See the [Provider Guide](./docs/HANDOFF.md#15-provider-guide-how-to-add-a-site).

---

## 📁 Repository layout

```text
qwen-manual-Harness/
├── bridge-server/          # Fastify backend (:4321): bridge.js, plugin-loader, plugin-registry
├── electron/               # Desktop shell: main, transport, providers, trusted-input, tab bar
│   └── ai-page/            # Generic AI-view code: dom-utils, content-chat, dock-manager
├── providers/              # One folder per AI site
│   ├── qwen/               # metadata.js, adapter.js, dom-hooks.js
│   └── deepseek/           # adapter included (currently disabled)
├── forge/                  # Web UI served by the bridge
│   ├── css/                # style.css · codex.css · panels.css
│   ├── themes/             # midnight · light · terminal · aurora · ember · nord · sakura
│   └── js/
│       ├── core/           # state, store, parser, prompts, filesystem, prometheus-md
│       ├── agent/          # loop, transport, bridge
│       ├── context/        # prompt pipeline, budget, retrieval, templates, settings
│       └── ui/             # composer, drawer, palette, settings, tools-modal, themes…
├── plugins/                # code-intel · mcp-filesystem · example-tool · git-auto-commit
├── scripts/                # check-forge-imports.js
├── tests/                  # bridge.test.js · transport.test.js · transport.golden.json
├── docs/                   # HANDOFF.md (master) · STRUCTURE.md
├── release/                # Build output (installers, unpacked)
├── LICENSE · package.json · README.md
```

---

## 🧪 Tests

```bash
node tests/bridge.test.js     # bridge API (app must be running) — 23 tests
npm run test:transport        # transport event replay
```

Then open `http://127.0.0.1:4321/tests.html` in the running app — **25** parser / memory / context tests.

---

## 🗺️ Roadmap

- ✅ **Foundation** — reactive store, IndexedDB, AST parser, Fastify bridge, regression suites.
- ✅ **Agentic extensibility** — SSE, plugins, capability registry, `tool_calls`, MCP.
- 🚧 **Stage 5 — Desktop** — single-window workspace, anti-throttling, auto-dock, provider folders, memory checkpoints, context pipeline, PTY terminal. **Windows installer built; Linux AppImage; macOS next.**
- 🔜 **Several agents on one site**, each in its own chat.
- 🔜 **Browser migration** — a real-Chrome + extension driver for broader compatibility.
- 💤 **Ambient agent & resilience** — heartbeat scheduler, rate-limit handling, account pooling.

---

## 🛡️ Security & trust boundaries

Prometheus is a **development convenience, not a security sandbox.**

- **Loopback only** (`127.0.0.1`) — never expose the bridge to a network.
- **Token required** on every API route; unknown routes return 404.
- **Allowlist is a guardrail** — interpreters like `node` and `python` are permitted, so keep the approval gate on.
- **Path limits** — reads stay in the project folder; dot-files and symlink escapes are refused; `.git` writes are blocked.
- **Sandboxed AI views** — the AI page cannot read local files or run commands itself.
- **Plugin trust** — UI plugins run inside Forge and can drive the AI tabs. Only load plugins you trust.

> **AI output is untrusted input.** Review proposed changes before approving them.

---

## ⚠️ Third-party sites

Prometheus automates the web pages of AI chat services. Each service has its own terms of use; **you are responsible for complying with the terms of any site you connect.** Provider pages change without notice, so a site's adapter may need updating.

---

## 🤝 Contributing

1. **Inspect first** — read the current source before editing.
2. **One change at a time** — small, focused, evidence-driven.
3. **Test** — run the suites above.
4. **Document** — update `docs/HANDOFF.md`.

Open an issue before a large change. By submitting a contribution you confirm you have the right to do so and agree that the author may distribute it under this project's license and any license the author grants for the project in the future.

See [`docs/HANDOFF.md`](./docs/HANDOFF.md) for the engineering protocol.

---

## 📄 License

Prometheus is **source-available** under either of two [PolyForm](./LICENSE) licenses, whichever you qualify for:

- **PolyForm Noncommercial 1.0.0** — personal, hobby, educational, and research use.
- **PolyForm Small Business 1.0.0** — individual developers, sole proprietors, and small companies, including building and selling your own work.

Everything you build *with* Prometheus belongs to you, with no restrictions from this license. For any other use, contact the author through the repository.

---

<div align="center">

**Built for the local-first future of AI development.**

*If Prometheus helped you build something cool, consider starring the repository ⭐*

</div>