<div align="center">

# ⚡ Prometheus

### Local-First Agentic AI Framework

**Turn any AI chat interface into a full agentic development partner — no API keys, no credits, no lock-in.**

[![Stage 2 Complete](https://img.shields.io/badge/Stage%202-100%25%20Complete-10b981?style=for-the-badge)](./masterHandOff.txt)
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

Prometheus is a **local-first agentic framework** that transforms free AI chat websites (Qwen, Claude, ChatGPT, etc.) into powerful development partners.

Instead of relying on paid API keys, Prometheus orchestrates a sophisticated control loop between three core components:

- **Forge:** A web-based interface for building prompts, managing project context, and controlling agentic workflows.
- **Browser Extension:** A Manifest V3 extension that connects Forge to supported AI chat websites.
- **Local Node.js Bridge:** A backend that provides controlled access to file operations, shell commands, plugins, and external MCP servers.

Together, these components give AI models access to real development tools while keeping execution and approvals under your control.

### High-Level Overview

```text
┌─────────────┐         ┌──────────────┐         ┌─────────────┐
│   Forge UI  │◄───────►│  Extension   │◄───────►│   AI Chat   │
│             │ postMsg │   (MV3)      │   DOM   │ (Qwen/etc.)│
└──────┬──────┘         └──────────────┘         └─────────────┘
       │ HTTP/SSE
       ▼
┌─────────────────────────────────────────────────────────┐
│                Node.js Bridge (Fastify)                 │
│  ┌──────────┐  ┌──────────┐  ┌─────────────────────┐   │
│  │ Commands │  │ Plugins  │  │ MCP Servers (stdio) │   │
│  └──────────┘  └──────────┘  └─────────────────────┘   │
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

- **Multi-provider support:** Qwen, Claude, and ChatGPT through provider adapters.
- **Dock window:** A dedicated popup window that synchronizes with the current project.
- **Response-capture state machine:** Handles streaming responses, pauses, and completion detection.
- **Project-aware navigation:** Tracks which project is associated with each dock session.

### 🔒 Local-First Security

- **Loopback-only bridge:** Restrict the local bridge to the loopback interface and authenticate requests with a token.
- **Command allowlist:** Permit approved commands while blocking known-dangerous patterns.
- **Path traversal protection:** Restrict file operations to permitted project paths.
- **No paid API dependency:** Use supported browser-based AI chat interfaces without requiring paid API tokens.

### 💾 Smart Persistence

- **Multi-project workspaces:** Maintain separate state for different projects.
- **IndexedDB offloading:** Store large fields without exhausting local storage quotas.
- **Reactive state management:** Use `nanostores` with two-way DOM binding.
- **Context reload:** Resume work in new AI sessions using the `agent_reload` template.

---

## 🏗️ Architecture

Prometheus is organized into three main layers: Forge, the browser extension, and the Node.js bridge.

```text
┌──────────────────────────────────────────────────────────────────┐
│                           FORGE UI                               │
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
│                    EXTENSION (Manifest V3)                       │
│                                                                  │
│  ┌──────────────┐ ┌────────────────┐ ┌──────────────────┐      │
│  │ background   │ │ content-chat   │ │ content-cockpit  │      │
│  │ (tab router) │ │ (phase FSM)    │ │ (bridge relay)   │      │
│  └──────────────┘ └────────────────┘ └──────────────────┘      │
│                                                                  │
│  ┌──────────────┐ ┌────────────────┐                            │
│  │ dock-manager │ │ adapters.js    │                            │
│  └──────────────┘ └────────────────┘                            │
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
| **Browser extension** | AI tab selection, prompt injection, response capture, session tracking, and provider-specific interactions. |
| **Node.js bridge** | Authenticated command execution, file access, tool dispatch, plugins, and server-sent events. |
| **MCP servers** | Provide additional tools through the Model Context Protocol. |

---

## 🚀 Quick Start

### Prerequisites

- **Node.js 18 or later** for the bridge.
- **A Chromium-based browser**, such as Chrome, Edge, Brave, or Arc.
- **An account with a supported AI chat provider**, such as Qwen, Claude, or ChatGPT.

### 1. Clone and Install

```bash
git clone https://github.com/your-username/qwen-manual-Harness.git
cd qwen-manual-Harness

# Install root dependencies, including nodemon for development.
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

### 2. Load the Browser Extension

1. Open `chrome://extensions` in your browser.
2. Enable **Developer mode**.
3. Click **Load unpacked**.
4. Select the repository's `extension/` directory.
5. Pin the extension to your browser toolbar for easy access.

### 3. Start the Bridge

From the repository root, run:

```bash
npm start
```

Fastify serves the bridge API and Forge UI on port `4321`.

Open Forge in your browser:

**http://127.0.0.1:4321/**

### 4. Authenticate the Bridge

Retrieve the generated bridge token:

```bash
cat ~/.config/qwen-cockpit/bridge-token
```

Paste the token into the **Bridge token** field in Forge's **Execution Targets** section, then click **Test Bridge**.

A successful connection should be reflected by the bridge status indicator.

### 5. Start Building

1. Open a supported AI chat website, such as [Qwen](https://chat.qwen.ai).
2. In Forge, select the chat tab from the **Target AI tab** dropdown.
3. Click **🪟 Dock & Sync** to open a project-aware popup.
4. Choose a prompt template, such as `🤖 Agent: Start / Continue`.
5. Click **Build prompt**.
6. Click **🚀 Send to Chat**.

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
2. **Send:** The extension injects the prompt into the selected AI chat tab and initiates submission.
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

For more details, see the [Plugin Development Guide](./masterHandOff.txt#95-plugin-development-guide-for-future-ai-sessions) in `masterHandOff.txt`.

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

Automated regression suites, including `tests/bridge.test.js` and `forge/tests.html`, help protect critical functionality. Changes should be tested end-to-end.

### 4. 🧩 Extensibility Through Interfaces

Provider-specific logic belongs in pure-data adapters. Plugin behavior should remain separate from core application logic.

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
│       ├── adapters.js         # Provider selectors and configuration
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

### 🚧 Stage 3 — Ambient Agent (Planned)

- Heartbeat scheduler for cron-like task automation.
- Pluggable event collectors.
- Local pre-filtering and AI triage.
- Telegram and Discord gateway.

### 🚧 Stage 4 — Resilience (Planned)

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
- **Plugin trust:** UI plugins are evaluated using `new Function`. Only load code you trust.
- **Approval gates:** Automatic execution should require deliberate opt-in. Review the consequences before disabling approval requirements.

> **Remember:** AI output is untrusted input. Inspect proposed changes and verify actions before approving them.

---

## 🤝 Contributing

Prometheus follows an evidence-driven development process.

When proposing changes:

1. **Inspect first:** Read the current source code before editing.
2. **Change one thing at a time:** Make one coherent, focused change per iteration.
3. **Test end-to-end:** Run both regression suites.
4. **Document:** Update `masterHandOff.txt` so future development sessions retain the relevant technical context.

See [`masterHandOff.txt`](./masterHandOff.txt) for the full engineering protocol.

---

## 📄 License

MIT — build whatever you want, just don't blame me when the AI deletes your `node_modules`.

---

<div align="center">

**Built with ❤️ for the local-first future of AI development.**

*If Prometheus helped you build something cool, consider starring the repository ⭐*

</div>