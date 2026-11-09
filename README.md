<div align="center">

# ⚡ Prometheus

### Local-First Agentic AI Framework

**Turn AI chat websites into a full agentic development partner — no API keys, no credits, no lock-in.**

[![Stage 5 In Progress](https://img.shields.io/badge/Stage%205-In%20Progress-f59e0b?style=for-the-badge)](./docs/HANDOFF.md)
[![MCP Compatible](https://img.shields.io/badge/MCP-Model%20Context%20Protocol-blueviolet?style=for-the-badge)](#-plugin-system--mcp-integration)
[![Local First](https://img.shields.io/badge/Tools-Run%20Locally-orange?style=for-the-badge)](#-philosophy)
[![License: PolyForm](https://img.shields.io/badge/License-PolyForm%20Noncommercial%20%7C%20Small%20Business-blue?style=for-the-badge)](./LICENSE)

[Features](#-features) •
[Architecture](#-architecture) •
[Quick Start](#-quick-start) •
[Plugin Development](#-plugin-system--mcp-integration) •
[Philosophy](#-philosophy) •
[License](#-license)

</div>

---

## 🌟 What Is Prometheus?

Prometheus is a **local-first agentic framework** that turns the AI chat websites you already use into development partners. Qwen and DeepSeek work today. Every site is a self-contained folder, so more can be added without touching the core.

Instead of paid API keys, Prometheus runs a control loop between three components:

- **Forge:** A web-based interface for building prompts, managing project memory, and controlling agentic workflows.
- **Electron Desktop Shell:** A native application that hosts Forge, opens AI chat sites as embedded agent tabs, and routes prompts and responses between Forge and the AI.
- **Local Node.js Bridge:** A backend that provides controlled access to shell commands, file reads, plugins, and external MCP servers.

The AI supplies the reasoning. Prometheus supplies memory, tools, execution, verification, and a way to feed results back, with every action under your approval.

### High-Level Overview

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
│  │ Commands │  │ Plugins  │  │ MCP Servers (stdio) │    │
│  └──────────┘  └──────────┘  └─────────────────────┘    │
└─────────────────────────────────────────────────────────┘
```

**The AI reasons. You control the tools. Your files, commands and project state stay on your machine.**

---

## ✨ Features

### 🧠 Agentic Control Loop

- **Auto-parse:** Convert AI responses into files, patches, commands, and tool calls.
- **Auto-execute:** Run actions behind an approval gate, with expected exit codes and output verification.
- **Auto-report:** Send results back to the AI so it can diagnose and continue.
- **Safety nets:** Retry limits, repeated-error detection, and an emergency stop.

### 🧩 Project Memory That Survives Interruptions

- **`PROMETHEUS.md`:** Project brief, architecture, decisions, gotchas, and current state live in a plain Markdown file inside your project. Readable, editable, and version-controllable.
- **Checkpoints during work:** The AI is instructed to update the memory after each finished feature, bug fix, or restructure, including what is done, what is in progress, and the exact next step. A cut-off chat does not lose the work.
- **Auto-compact:** When a task reports `DONE`, memory is compacted automatically.
- **New-chat detection:** When an agent's chat is brand new, Prometheus reloads the memory from disk and tells the AI that it is starting fresh and must continue from the session log.
- **Length-limit recovery:** If a provider's chat hits its length limit, Prometheus starts a new chat and resumes with the interrupted answer and the tail of the AI's reasoning.

### 🛠️ Universal Tool System

- **AI-native tool execution:** The AI invokes tools through `tool_calls` in a structured JSON block.
- **MCP support:** Connect Model Context Protocol servers for filesystem access and more.
- **Capability registry:** Tools are registered dynamically; the core never hardcodes them.
- **Bridge and UI plugins:** Extend Node.js and browser sides.

### 🖥️ Provider Agnosticism

- **One folder per site:** `providers/<name>/` holds `metadata.js`, `adapter.js` (selectors as data), and optional `dom-hooks.js` (behavior). Drop in a folder and the site appears in the picker. A provider with a bug is skipped without affecting the others.
- **Auto-dock on connect:** For sites with projects (Qwen), a new agent selects the current Forge workspace automatically.
- **Response-capture state machine:** Streaming, pauses, "Continue" buttons, error cards, and structural-completeness checks.
- **Per-agent state:** Dock and session state are tracked per agent, which is the base for running several agents on one site.

### 🔒 Local-First Security

- **Loopback-only bridge, deny by default:** Every API route needs the bridge token; only static Forge files and the health check are open.
- **Command allowlist and blocklist:** Approved commands run; dangerous patterns are refused; runaway processes are killed with their whole process tree.
- **Path protection:** File reads cannot escape the project folder, follow symlinks out of it, or touch dot-files. Writes into `.git` are blocked.
- **Sandboxed AI views:** Each AI chat runs in its own Electron `WebContentsView` with `contextIsolation` and `sandbox` on and Node.js off.
- **No paid API dependency.**

### 💾 Smart Persistence

- **Multi-project workspaces**, each with its own state and its own linked project folder.
- **IndexedDB offloading** for large fields, with correct export/import and cleanup.
- **Reactive state** with `nanostores` and two-way DOM binding.
- **Context reload** with the `agent_reload` template.

---

## 🏗️ Architecture

Three layers: Forge (UI), Electron (shell and transport), and the Node.js bridge (backend). Provider-specific knowledge lives in `providers/`, not in any of them.

```text
┌──────────────────────────────────────────────────────────────────┐
│                          FORGE UI                                │
│                    (a WebContentsView in Electron)               │
│                                                                  │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐            │
│  │ prompts  │ │  parser  │ │   loop   │ │  bridge  │            │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘            │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐            │
│  │  store   │ │  state   │ │filesystem│ │   dom    │            │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘            │
└──────────────────────────────────────────────────────────────────┘
                              │
                window.postMessage: FROM_COCKPIT / TO_COCKPIT
                              ▼
┌──────────────────────────────────────────────────────────────────┐
│                  ELECTRON (Main Process)                         │
│                                                                  │
│  ┌──────────────┐ ┌────────────────┐ ┌──────────────────┐       │
│  │ transport.js │ │  providers.js  │ │  tabbar.html +   │       │
│  │ (agent       │ │ (loads         │ │  tabbar-preload  │       │
│  │  registry)   │ │  providers/*)  │ │                  │       │
│  └──────────────┘ └────────────────┘ └──────────────────┘       │
│                                                                  │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │  AI Page Preload (one per connected agent view)            │ │
│  │  generic: dom-utils · content-chat · dock-manager          │ │
│  │  per site: providers/<name>/adapter.js + dom-hooks.js      │ │
│  └────────────────────────────────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────────┘
                              │
                    HTTP/SSE on 127.0.0.1:4321
                              ▼
┌──────────────────────────────────────────────────────────────────┐
│                    NODE.JS BRIDGE (Fastify)                      │
│                                                                  │
│  ┌────────────┐ ┌──────────────┐ ┌──────────────────────┐       │
│  │   /run     │ │  /api/tools  │ │    SSE Push Spine   │       │
│  │ (commands) │ │ (tool exec)  │ │  (command_output)   │       │
│  └────────────┘ └──────────────┘ └──────────────────────┘       │
│  ┌──────────────────────────────────────────────────────────┐    │
│  │           CAPABILITY REGISTRY + PLUGIN LOADER            │    │
│  │  plugins/<name>/plugin.json → server.js | client.js       │    │
│  └──────────────────────────────────────────────────────────┘    │
└──────────────────────────────────────────────────────────────────┘
                              │
                       stdio transport
                              ▼
               ┌─────────────────────────────┐
               │      External MCP Servers   │
               │  Filesystem · SQLite · ...  │
               └─────────────────────────────┘
```

### Component Responsibilities

| Component | Responsibility |
|---|---|
| **Forge UI** | Prompt construction, workspace state, response parsing, loop management, execution controls. |
| **Electron shell** | Hosts Forge, the tab bar, and one view per agent. Tracks every agent (page, session state, dock state) and routes prompts and replies over IPC. |
| **AI page preload** | Injected into each AI view: prompt injection, response capture, session reporting, project navigation. Site details come from `providers/<name>/`. |
| **`providers/`** | One folder per AI site: metadata, selectors, and site-specific behavior. |
| **Node.js bridge** | Authenticated command execution, file access, tool dispatch, plugins, server-sent events. |
| **MCP servers** | Additional tools through the Model Context Protocol. |

---

## 🚀 Quick Start

### Prerequisites

- **Node.js 18 or later**.
- **An account with a supported AI chat site** (Qwen or DeepSeek).

### 1. Clone and Install

```bash
git clone https://github.com/your-username/qwen-manual-Harness.git
cd qwen-manual-Harness

# Root dependencies (Electron, nodemon).
npm install

# Bridge dependencies.
cd bridge-server && npm install && cd ..

# MCP filesystem plugin dependencies.
cd plugins/mcp-filesystem && npm install && cd ../..
```

### 2. Start the App

```bash
npm run electron:dev
```

Electron starts the bridge on port `4321` (the port must be free) and opens one window with the Forge tab visible. Forge loads some libraries from the internet at startup.

### 3. Authenticate the Bridge

```bash
cat ~/.config/qwen-cockpit/bridge-token
```

Paste the token into **Bridge token** in Forge's **Execution Targets** section and click **Test Bridge**. Tools and plugins load once the token is accepted.

### 4. Set Up Your Project

1. In **Execution Targets**, enter the project's absolute path (or use **Find by name**), then click **Select Project Folder** and pick the same folder. Each workspace remembers its own folder.
2. Optionally click **Load Project Tree** so the AI can see your files.

### 5. Connect an Agent

1. Choose **Qwen** (or **DeepSeek**) in the picker at the top right.
2. Click **+ Connect agent** and log in once; the login is remembered.
3. For Qwen, the agent docks to your current Forge workspace automatically. Watch the **Dock:** indicator.

### 6. Start Building

1. Choose a template such as `🤖 Agent: Start / Continue`, write your task, and click **Build prompt**.
2. Click **🚀 Send to Chat**.
3. Optionally enable the **Auto-Loop** to parse, execute (with approval), and report automatically.

---

## 🎮 How It Works

```text
1. Build Prompt ──► 2. Send to AI ──► 3. Parse Response
       ▲                                      │
       │                                      ▼
5. Report Results ◄── 4. Execute Actions ◄────┘
```

1. **Build:** Forge combines project memory with the task, session log, and registered tool schemas.
2. **Send:** The transport injects the prompt into the selected agent's chat. If that chat is new, a short notice tells the AI to continue from the log.
3. **Parse:** `parser.js` extracts files, patches, commands, `tool_calls`, memory updates, and status.
4. **Execute:** Files are written to your folder, patches applied, commands run through the bridge, tools invoked.
5. **Report:** Results go back to the AI, and the loop continues until `DONE`, `BLOCKED`, or `NEED_INFO`, or until a retry limit stops it.

---

## 🔌 Plugin System & MCP Integration

Plugins can run in the Node.js bridge, in the Forge UI, or both.

### Plugin Structure

```text
plugins/
└── my-plugin/
    ├── plugin.json      # Required manifest
    ├── package.json     # Isolated dependencies (if any)
    ├── server.js        # Bridge environment
    └── client.js        # UI environment
```

Bridge plugin routes are protected by the bridge token. Each plugin installs its own dependencies in its own folder.

### Example: Bridge Plugin

```javascript
// plugins/my-plugin/server.js
module.exports = {
  init: async (app, registry, config) => {
    registry.registerTool('my-plugin', {
      name: 'my_tool',
      description: 'Does something cool',
      parameters: {
        type: 'object',
        properties: {
          target: { type: 'string', description: 'What to act on' }
        },
        required: ['target']
      }
    }, async (args) => {
      // Validate args: AI output is untrusted input.
      return { success: true, result: '...' };
    });
  }
};
```

The AI then calls it from its `MACHINE BLOCK`:

```json
{
  "status": "READY",
  "tool_calls": [
    { "name": "my_tool", "arguments": { "target": "hello" } }
  ]
}
```

### Example: UI Plugin

```javascript
// plugins/my-plugin/client.js
(function () {
  CockpitAPI.registerPlugin({
    id: 'my-ui-plugin',
    name: 'My UI Plugin',
    version: '1.0.0',
    onLoad: (api) => {
      api.on('fileWritten', (data) => {
        api.log('my-ui-plugin', `File written: ${data.path}`);
      });
    }
  });
})();
```

### MCP Integration

The `mcp-filesystem` plugin launches the official filesystem MCP server over stdio, discovers its tools, and registers them so the AI can call them like any other tool. The same pattern applies to other MCP servers (SQLite, GitHub, browser automation, and more).

See the [Plugin Development Guide](./docs/HANDOFF.md#95-plugin-development-guide) in `docs/HANDOFF.md`.

---

## ➕ Adding an AI Site

Create `providers/<name>/` with:

| File | Purpose |
|---|---|
| `metadata.js` | `{ id, label, url, capabilities: { projects } }`. Lists the site in the picker. |
| `adapter.js` | Pure data: host test, DOM selectors, optional project-sidebar (dock) config. |
| `dom-hooks.js` | Optional behavior: interruptions, chunked replies, "new chat", new-session detection. |

Nothing in the core needs editing. See the provider guide in [`docs/HANDOFF.md`](./docs/HANDOFF.md).

---

## 🎯 Philosophy

### 1. 🔒 Local-First

Project files, memory, and execution stay on your machine. The AI site you use still receives the prompts and context you send it.

### 2. 🎯 Explicit State Over Inference

Unknown status is never treated as success. The AI must declare `DONE`, `BLOCKED`, or `NEED_INFO`. Exit codes and output verification beat heuristics.

### 3. 🧪 Evidence-Driven Development

A feature is not done because the happy path worked once. Regression suites protect critical paths, and hard bugs are diagnosed with evidence before code is changed.

### 4. 🧩 Extensibility Through Interfaces

Site-specific logic lives only in `providers/<name>/`. Tools arrive through plugins and the `tool_calls` contract, not through core changes.

---

## 📁 Repository Layout

```text
qwen-manual-Harness/
│
├── bridge-server/              # Local HTTP backend (Fastify, :4321)
│   ├── bridge.js               # Server, auth, command/file routes, SSE
│   ├── plugin-loader.js        # Plugin manifest scanner
│   └── plugin-registry.js      # Capability / tool registry
│
├── electron/                   # Electron desktop shell
│   ├── main.js                 # Window, tab bar, agent views, auto-dock
│   ├── preload.js              # Forge-side transport shim
│   ├── transport.js            # Agent registry, send/capture, dock + session state
│   ├── providers.js            # Loads providers/*/metadata.js
│   ├── ai-preload-shim.js      # chrome.runtime shim for AI pages
│   ├── build-ai-preload.js     # Builds the AI-page preload (generated file)
│   ├── tabbar.html             # Tab bar
│   ├── tabbar-preload.js       # Tab bar script
│   └── ai-page/                # Generic code injected into AI chat views
│       ├── dom-utils.js        # DOM helpers (Markdown, code blocks)
│       ├── content-chat.js     # Response-capture state machine
│       └── dock-manager.js     # Project sidebar synchronization
│
├── providers/                  # One folder per AI site
│   ├── qwen/                   # metadata.js, adapter.js, dom-hooks.js
│   └── deepseek/               # metadata.js, adapter.js, dom-hooks.js
│
├── forge/                      # Web UI (served by the bridge)
│   ├── index.html
│   ├── tests.html              # Browser-based parser/memory tests
│   ├── css/style.css
│   └── js/
│       ├── main.js             # UI orchestration, sending, recovery
│       ├── prompts.js          # Templates, output contract, tool injection
│       ├── parser.js           # AST-based response parser
│       ├── loop.js             # Auto-loop, execution, retries
│       ├── bridge.js           # API client and SSE terminal
│       ├── filesystem.js       # File System Access API
│       ├── prometheus-md.js    # PROMETHEUS.md format/parse
│       ├── transport.js        # Seam between loop and sender
│       ├── dom.js              # DOM helpers
│       ├── store.js            # nanostores workspace state
│       └── state.js            # Persistence and projects
│
├── plugins/                    # Self-contained capability plugins
│   ├── example-tool/           # Example bridge plugin
│   ├── git-auto-commit/        # Example UI plugin
│   └── mcp-filesystem/         # MCP integration
│
├── tests/                      # Node-based regression suites
│   ├── bridge.test.js          # Bridge API tests (app must be running)
│   ├── transport.test.js       # Transport event replay
│   └── transport.golden.json   # Recorded transport events
│
├── docs/
│   ├── HANDOFF.md              # Master engineering handoff
│   └── STRUCTURE.md            # What lives where
│
├── LICENSE
├── package.json
└── README.md
```

---

## 🗺️ Roadmap

### ✅ Stage 1 — Foundation

Reactive store, IndexedDB offloading, AST parser, Fastify bridge, regression suites.

### ✅ Stage 2 — Agentic Extensibility

SSE push spine, plugin architecture, capability registry, `tool_calls`, MCP integration.

### 🚧 Stage 5 — Electron Desktop Migration

- ✅ Single-window workspace with agent tabs and a model picker.
- ✅ Anti-throttling for background views.
- ✅ Auto-dock, per-agent close, persistent logins.
- ✅ Qwen and DeepSeek providers (capture, Continue handling, length-limit recovery).
- ✅ Provider folders; per-agent dock and session state.
- ✅ Memory checkpoints and new-chat detection.
- 🚧 Several agents on one site, each in its own chat.
- 🚧 Packaging for Windows, macOS, and Linux.

### 💤 Stage 3 — Ambient Agent (after Stage 5)

Heartbeat scheduler, event collectors, local pre-filtering, chat-app gateway.

### 💤 Stage 4 — Resilience (after Stage 5)

Rate-limit detection, account pooling, cooldown persistence, loop continuation across sessions.

---

## 🛡️ Security & Trust Boundaries

Prometheus is a **development convenience, not a security sandbox**.

- **Loopback only:** The bridge binds to `127.0.0.1`. Never expose it to a network.
- **Token required:** Every API route needs `X-Bridge-Token`; unknown routes return 404.
- **Allowlist is a guardrail:** Interpreters such as `node` and `python` are allowed commands, so a determined command can still do harm. Keep the approval gate on.
- **Path limits:** Reads stay inside the project folder; dot-files and symlink escapes are refused; writes into `.git` are blocked.
- **Sandboxed AI views:** The AI page cannot read local files or run commands itself.
- **Plugin trust:** UI plugins run through `new Function` inside Forge and can control the AI tabs. Only load plugins you trust.

> **Remember:** AI output is untrusted input. Review proposed changes before approving them.

---

## ⚠️ Third-Party Sites

Prometheus automates the web pages of AI chat services. Each service has its own terms of use; you are responsible for complying with the terms of any site you connect. Provider pages change without notice, so a site's adapter may need updating.

---

## 🤝 Contributing

1. **Inspect first:** Read the current source before editing.
2. **One change at a time:** One coherent, focused change per iteration.
3. **Test:** Start the app, then run `node tests/bridge.test.js`; run `npm run test:transport`; open `forge/tests.html` through the running app.
4. **Document:** Update `docs/HANDOFF.md`.

Please open an issue before sending a large change. By submitting a contribution you confirm you have the right to do so and agree that the author may distribute it under this project's license and any license the author grants for the project in the future.

See [`docs/HANDOFF.md`](./docs/HANDOFF.md) for the engineering protocol and [`docs/STRUCTURE.md`](./docs/STRUCTURE.md) for a one-page map.

---

## 📄 License

Prometheus is **source-available**. You may use it under either of two [PolyForm](./LICENSE) licenses, whichever you qualify for:

- **PolyForm Noncommercial 1.0.0:** personal, hobby, educational, and research use by anyone.
- **PolyForm Small Business 1.0.0:** use for individual developers, sole proprietors, and small companies, including building and selling your own work.

Everything you build *with* Prometheus (projects, files, tools, products) belongs to you, with no restrictions from this license.

For any other use, please contact the author through the repository.

---

<div align="center">

**Built for the local-first future of AI development.**

*If Prometheus helped you build something cool, consider starring the repository ⭐*

</div>