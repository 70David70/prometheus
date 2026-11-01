<div align="center">

# ⚡ Prometheus

### Local-First Agentic AI Framework

**Turn any AI chat interface into a full agentic development partner — no API keys, no credits, no lock-in.**

[![Stage 5 In Progress](https://img.shields.io/badge/Stage%205-In%20Progress-f59e0b?style=for-the-badge)](./docs/HANDOFF.md)
[![MCP Compatible](https://img.shields.io/badge/MCP-Model%20Context%20Protocol-blueviolet?style=for-the-badge)](#-plugin-system--mcp-integration)
[![Local First](https://img.shields.io/badge/Privacy-100%25%20Local-orange?style=for-the-badge)](#-philosophy)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue?style=for-the-badge)](./LICENSE)

[Features](#-features) •
[Architecture](#-architecture) •
[Quick Start](#-quick-start) •
[Plugin Development](#-plugin-system--mcp-integration) •
[Philosophy](#-philosophy)

</div>

---

## 🌟 What Is Prometheus?

Prometheus is a **local-first agentic framework** that transforms free AI chat websites (Qwen, DeepSeek, Claude, ChatGPT, etc.) into powerful development partners.

Instead of relying on paid API keys, Prometheus orchestrates a sophisticated control loop between three core components:

- **Forge:** A web-based interface for building prompts, managing project context, and controlling agentic workflows.
- **Electron Desktop Shell:** A native application that hosts the Forge UI, opens AI chat sites as embedded tabs, and routes prompts and responses between Forge and the AI.
- **Local Node.js Bridge:** A backend that provides controlled access to file operations, shell commands, plugins, and external MCP servers.

Together, these components give AI models access to real development tools while keeping execution and approvals under your control.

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

**The AI reasons. You control the tools. Your development tools and state run locally.**

---

## ✨ Features

### 🧠 Agentic Control Loop

- **Auto-parse:** Convert AI responses into files, patches, commands, and tool calls.
- **Auto-execute:** Execute actions with approval gates and circuit breakers.
- **Auto-report:** Send execution results back to the AI for iterative problem-solving.
- **Retry logic:** Detect recurring error signatures to help prevent infinite loops.

### 🛠️ Universal Tool System

- **AI-native tool execution:** AI invokes tools through `tool_calls` in structured JSON envelopes.
- **MCP protocol support:** Connect to Model Context Protocol servers for filesystem access, SQLite, GitHub, Puppeteer, and more.
- **Capability registry:** Discover and register tools dynamically without modifying core code.
- **Bridge and UI plugins:** Extend functionality in both Node.js and browser environments.

### 🖥️ Provider Agnosticism

- **Multi-provider support:** Qwen and DeepSeek are supported. Each site is a folder in `providers/<name>/` (`metadata.js`, `adapter.js`, optional `dom-hooks.js`); adding such a folder adds a site to the picker.
- **Auto-dock on connect:** Connecting a Qwen agent automatically syncs it to the current Forge project, so the first prompt always goes to the right place.
- **Response-capture state machine:** Handles streaming responses, pauses, and completion detection with structural-completeness checks.
- **Project-aware navigation:** Docks navigate the AI's own project sidebar before a prompt is sent.

### 🔒 Local-First Security

- **Loopback-only bridge:** Restrict the local bridge to the loopback interface and authenticate requests with a token.
- **Command allowlist:** Permit approved commands while blocking known-dangerous patterns.
- **Path traversal protection:** Restrict file operations to permitted project paths.
- **Sandboxed AI views:** Every embedded AI chat runs in its own Electron `WebContentsView` with `contextIsolation`, `sandbox`, and no Node.js integration.
- **No paid API dependency:** Use supported browser-based AI chat interfaces without requiring paid API tokens.

### 💾 Smart Persistence

- **Multi-project workspaces:** Maintain separate state for different projects.
- **IndexedDB offloading:** Store large fields without exhausting local storage quotas.
- **Reactive state management:** Use `nanostores` with two-way DOM binding.
- **Context reload:** Resume work in new AI sessions using the `agent_reload` template.

---

## 🏗️ Architecture

Prometheus is organized into three layers: Forge (the UI), Electron (the desktop shell), and the Node.js bridge (the backend).

```text
┌──────────────────────────────────────────────────────────────────┐
│                          FORGE UI                                │
│                    (a WebContentsView in Electron)               │
│                                                                  │
│  ┌──────────┐ ┌──────────┐ ┌──────────┐ ┌──────────┐            │
│  │ prompts  │ │  parser  │ │   loop   │ │  bridge  │            │
│  └──────────┘ └──────────┘ └──────────┘ └──────────┘            │
│                                                                  │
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
│  │ (agent       │ │ (supported     │ │  tabbar-preload  │       │
│  │  registry)   │ │  AI sites)     │ │                  │       │
│  └──────────────┘ └────────────────┘ └──────────────────┘       │
│                                                                  │
│  ┌────────────────────────────────────────────────────────────┐ │
│  │  AI Page Preloads (one per connected agent view)           │ │
│  │  ai-page/adapters.js · dom-utils.js · content-chat.js ·    │ │
│  │  dock-manager.js                                           │ │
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
│                                                                  │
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
               │                             │
               │  • Filesystem               │
               │  • SQLite                   │
               │  • GitHub                   │
               │  • Puppeteer                │
               │  • Any MCP-compatible API   │
               └─────────────────────────────┘
```

### Component Responsibilities

| Component | Responsibility |
|---|---|
| **Forge UI** | Prompt construction, workspace state, response parsing, loop management, and execution controls. |
| **Electron shell** | Hosts the Forge view, the tab bar, and one view per connected AI agent. Routes prompts and responses between Forge and the AI pages over IPC. Manages project auto-dock on connect. |
| **AI page preloads** | Injected into each AI chat view. Provider-specific selectors, prompt injection, response capture, session state, and project navigation live here. |
| **Node.js bridge** | Authenticated command execution, file access, tool dispatch, plugins, and server-sent events. |
| **MCP servers** | Provide additional tools through the Model Context Protocol. |

---

## 🚀 Quick Start

### Prerequisites

- **Node.js 18 or later**.
- **An account with a supported AI chat provider** (Qwen or DeepSeek).

### 1. Clone and Install

```bash
git clone https://github.com/your-username/qwen-manual-Harness.git
cd qwen-manual-Harness

# Install root dependencies (Electron, nodemon).
npm install

# Install bridge dependencies.
cd bridge-server
npm install
cd ..

# Install MCP filesystem plugin dependencies.
cd plugins/mcp-filesystem
npm install
cd ../..
```

### 2. Start the App

From the repository root:

```bash
npm run electron:dev
```

Electron starts, launches the bridge on port `4321` in the background, and opens a single window with the Forge tab visible.

### 3. Authenticate the Bridge

Retrieve the generated bridge token:

```bash
cat ~/.config/qwen-cockpit/bridge-token
```

Paste the token into the **Bridge token** field in Forge's **Execution Targets** section, then click **Test Bridge**. A successful connection shows a green bridge status indicator.

### 4. Connect an Agent

1. In the tab bar's model picker at the top right, choose **Qwen**.
2. Click **+ Connect agent**.
3. The Qwen tab appears and its chat page loads. If the current Forge workspace is `my-project`, auto-dock selects `my-project` in Qwen's sidebar automatically. Watch the **Dock:** indicator in Forge flip to `Dock: qwen · my-project`.

### 5. Start Building

1. Choose a prompt template in Forge, such as `🤖 Agent: Start / Continue`.
2. Click **Build prompt**.
3. Click **🚀 Send to Chat**.

Prometheus can then help generate code, apply changes, run approved commands, and iterate on problems under your supervision.

---

## 🎮 How It Works

### The Agentic Loop

```text
1. Build Prompt ──► 2. Send to AI ──► 3. Parse Response
       ▲                                      │
       │                                      ▼
5. Report Results ◄── 4. Execute Actions ◄────┘
```

### Execution Flow

1. **Build:** Forge combines workspace memory (PROJECT, DECISIONS, GOTCHAS, and MANIFEST) with the current task to construct a structured prompt.
2. **Send:** The Electron transport injects the prompt into the selected AI chat view and initiates submission.
3. **Parse:** `parser.js` processes the response and extracts files, patches, commands, `tool_calls`, and status information.
4. **Execute:** Prometheus writes files through the File System Access API, applies patches, runs commands through the bridge, and invokes registered tools.
5. **Report:** Results are formatted into a report and sent back to the AI so it can continue working.

The loop continues until the AI reports `DONE`, `BLOCKED`, or `NEED_INFO`, or the retry limit is reached.

---

## 🔌 Plugin System & MCP Integration

Prometheus uses a **multi-environment plugin architecture**. Plugins can run in the Node.js bridge, the browser UI, or both.

### Plugin Structure

```text
plugins/
└── my-plugin/
    ├── plugin.json      # Required plugin manifest
    ├── package.json     # Isolated plugin dependencies
    ├── server.js        # Node.js bridge environment
    └── client.js        # Browser UI environment
```

### Example: Bridge Plugin

The following example demonstrates registering a tool from a bridge-side plugin.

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
          target: {
            type: 'string',
            description: 'What to act on'
          }
        },
        required: ['target']
      }
    }, async (args) => {
      // Your logic here.
      return {
        success: true,
        result: '...'
      };
    });
  }
};
```

Once registered, the AI can invoke `my_tool` through the `MACHINE BLOCK` contract.

Example payload:

```json
{
  "status": "READY",
  "tool_calls": [
    {
      "name": "my_tool",
      "arguments": {
        "target": "hello"
      }
    }
  ]
}
```

### Example: UI Plugin

Browser-side plugins can use the `CockpitAPI` to listen for application events and extend Forge's functionality.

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

        // Additional actions could include formatting, linting, or commits.
      });
    }
  });
})();
```

### MCP Integration

Prometheus can connect to MCP-compatible servers over stdio. The `mcp-filesystem` plugin demonstrates this integration.

Example plugin configuration:

```json
{
  "id": "mcp-filesystem",
  "name": "MCP Filesystem",
  "environments": {
    "bridge": {
      "entry": "server.js"
    }
  },
  "config": {
    "allowedDir": "/path/to/project"
  }
}
```

This integration is intended to launch the MCP Filesystem server and register its available tools, such as `read_file`, `write_file`, `list_directory`, and `search_files`, with Prometheus.

### Available MCP Servers

Potential integrations include:

- 📁 `@modelcontextprotocol/server-filesystem` — filesystem access.
- 🗄️ `@modelcontextprotocol/server-sqlite` — SQLite operations.
- 🐙 `@modelcontextprotocol/server-github` — GitHub interactions.
- 🎭 Puppeteer MCP — browser automation.
- 🎨 Blender MCP — 3D modeling.
- 📊 Custom MCP-compatible servers.

For more details, see the [Plugin Development Guide](./docs/HANDOFF.md#95-plugin-development-guide-for-future-ai-sessions) in `docs/HANDOFF.md`.

---

## 🎯 Philosophy

Prometheus is built around four core principles.

### 1. 🔒 Local-First Privacy

Project files, workspace state, and development tools remain local. The browser-based AI provider still receives the prompts and context you choose to send it.

Prometheus avoids requiring paid API keys for its browser-based workflow.

### 2. 🎯 Explicit State Over Inference

Unknown status is never treated as success.

The AI must explicitly declare `DONE`, `BLOCKED`, or `NEED_INFO`. Command exit codes and output verification are preferred over fragile heuristics.

### 3. 🧪 Evidence-Driven Development

A feature is not considered complete just because the happy path worked once.

Automated regression suites, including `tests/bridge.test.js`, `tests/transport.test.js`, and `forge/tests.html`, help protect critical functionality. Changes should be tested end-to-end.

### 4. 🧩 Extensibility Through Interfaces

Provider-specific logic belongs in `providers/<name>/` (`adapter.js` data, `dom-hooks.js` behavior). Plugin behavior should remain separate from core application logic.

The `tool_calls` contract lets AI models invoke registered capabilities without requiring the framework to hardcode each tool.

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
│   ├── main.js                 # Electron entry: window, tab bar, agent views
│   ├── preload.js              # Forge-side transport shim
│   ├── transport.js            # Agent registry, send/capture, dock state
│   ├── providers.js            # Supported AI sites (id, url, capabilities)
│   ├── ai-preload-shim.js      # chrome.runtime shim for AI pages
│   ├── build-ai-preload.js     # Bundles ai-page/* into one preload
│   ├── tabbar.html             # Tab bar (Forge + agents + picker)
│   ├── tabbar-preload.js       # Tab bar script
│   └── ai-page/                # Code injected into AI chat tabs
│       ├── dom-utils.js        # DOM helpers (Markdown, code blocks)
│       ├── content-chat.js     # Response-capture state machine
│       └── dock-manager.js     # Project-aware dock synchronization
│
├── forge/                      # Web UI (served by the bridge)
│   ├── index.html
│   ├── tests.html              # Browser-based parser tests
│   ├── css/
│   │   └── style.css
│   └── js/
│       ├── main.js             # UI orchestration
│       ├── prompts.js          # Prompt templates and tool injection
│       ├── parser.js           # AST-based response parser
│       ├── loop.js             # Auto-loop and tool execution
│       ├── bridge.js           # API client and SSE
│       ├── filesystem.js       # File System Access API
│       ├── dom.js              # Small DOM helpers
│       ├── store.js            # nanostores workspace state
│       └── state.js            # Persistence and IndexedDB
│
├── plugins/                    # Self-contained capability plugins
│   ├── example-tool/           # Example bridge plugin
│   ├── git-auto-commit/        # Example UI plugin
│   └── mcp-filesystem/         # MCP integration example
│
|
├── providers/
|   ├── deepseek/
|   |   ├── adapter.js
|   |   ├── dom-hooks.js
|   |   └── metadata.js
|   |
|   └── qwen/
|       ├── adapter.js
|       └── metadata.js
|
|
|
├── tests/                      # Node-based regression suites
│   ├── bridge.test.js          # Bridge API tests
│   ├── transport.test.js       # Transport event replay
│   └── transport.golden.json   # Recorded transport events
│
├── docs/
│   ├── HANDOFF.md              # Master engineering handoff
│   └── STRUCTURE.md            # What lives where and why
│
├── package.json                # Root scripts and dev dependencies
├── package-lock.json
├── .gitignore
└── README.md
```

---

## 🗺️ Roadmap

### ✅ Stage 1 — Foundation (100% Complete)

- Reactive workspace store using `nanostores`.
- IndexedDB offloading for large fields.
- AST-based response parsing with `marked`.
- Fastify bridge modernization.
- Automated regression suites.

### ✅ Stage 2 — Agentic Extensibility (100% Complete)

- Server-Sent Events (SSE) push spine for real-time command streaming.
- Multi-environment plugin architecture.
- Capability-based tool registry.
- AI-native `tool_calls` contract.
- **MCP protocol integration**, demonstrated with Filesystem MCP.

### 🚧 Stage 5 — Electron Desktop Migration (In Progress)

- ✅ Native desktop app with a single-window multi-tab workspace.
- ✅ Anti-throttling: no more background-timer throttling when Forge is maximized.
- ✅ Model picker and **+ Connect agent** replace the old static site tabs.
- ✅ Auto-dock on connect for providers with a project system.
- ✅ Per-agent close button; logins persist across reconnects.
- ✅ DeepSeek adapter (send, capture, Continue handling, length-limit recovery).
- 🚧 Multi-agent on the same site, same account.
- 🚧 Desktop packaging for Windows, macOS, and Linux.

### 💤 Stage 3 — Ambient Agent (Deferred until Stage 5 completes)

- Heartbeat scheduler for cron-like task automation.
- Pluggable event collectors.
- Local pre-filtering and AI triage.
- Telegram and Discord gateway.

### 💤 Stage 4 — Resilience (Deferred until Stage 5 completes)

- Provider rate-limit detection.
- Account pooling and rotation.
- Persistent cooldown management.
- Seamless loop continuation across sessions.

---

## 🛡️ Security & Trust Boundaries

Prometheus is designed as a **development convenience, not a security sandbox**.

Keep the following boundaries in mind:

- **Loopback-only bridge:** Bind the bridge to `127.0.0.1`. Never expose it directly to a LAN or the internet.
- **Command allowlist:** Only explicitly permitted commands should run. Dangerous command patterns should be blocked.
- **Path traversal protection:** File operations should remain constrained to permitted project paths.
- **Token authentication:** Protected bridge routes require the `X-Bridge-Token` header.
- **Sandboxed AI views:** Every embedded AI chat runs in its own Electron `WebContentsView` with `contextIsolation: true`, `sandbox: true`, and `nodeIntegration: false`. The AI page cannot read local files or run shell commands on its own.
- **Plugin trust:** UI plugins are evaluated using `new Function`. Only load code you trust.
- **Approval gates:** Automatic execution should require deliberate opt-in. Review the consequences before disabling approval requirements.

> **Remember:** AI output is untrusted input. Inspect proposed changes and verify actions before approving them.

---

## 🤝 Contributing

Prometheus follows an evidence-driven development process.

When proposing changes:

1. **Inspect first:** Read the current source code before editing.
2. **Change one thing at a time:** Make one coherent, focused change per iteration.
3. **Test end-to-end:** Run both regression suites (`node tests/transport.test.js` and `node tests/bridge.test.js`).
4. **Document:** Update `docs/HANDOFF.md` so future development sessions retain the relevant technical context.

See [`docs/HANDOFF.md`](./docs/HANDOFF.md) for the full engineering protocol, and [`docs/STRUCTURE.md`](./docs/STRUCTURE.md) for a one-page map of what lives where.

---

## 📄 License

MIT — build whatever you want, just don't blame me when the AI deletes your `node_modules`.

---

<div align="center">

**Built with ❤️ for the local-first future of AI development.**

*If Prometheus helped you build something cool, consider starring the repository ⭐*

</div>