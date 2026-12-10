<div align="center">

# ⚡ Prometheus

### Local-First Agentic AI Framework

**Turn the AI chat websites you already use into a full agentic development partner — no API keys, no lock-in.**

[![Active Development](https://img.shields.io/badge/Status-Active%20Development-f59e0b?style=for-the-badge)](./docs/HANDOFF.md)
[![Chrome MV3](https://img.shields.io/badge/Chrome-MV3%20Extension-4285F4?style=for-the-badge)](#-architecture)
[![MCP Compatible](https://img.shields.io/badge/MCP-Model%20Context%20Protocol-blueviolet?style=for-the-badge)](#-plugins--mcp)
[![Local First](https://img.shields.io/badge/Tools-Run%20Locally-orange?style=for-the-badge)](#-philosophy)
[![License: PolyForm](https://img.shields.io/badge/License-PolyForm%20Noncommercial%20%7C%20Small%20Business-blue?style=for-the-badge)](./LICENSE)

[Features](#-features) •
[Architecture](#-architecture) •
[Quick Start](#-quick-start) •
[Plugins](#-plugins--mcp) •
[Philosophy](#-philosophy) •
[License](#-license)

</div>

---

## 🌟 What Is Prometheus?

Prometheus is a **local-first agentic framework** that turns the AI chat websites you already use into development partners. **Qwen** is the supported provider today; a DeepSeek adapter exists but is **disabled** for account-safety (see [Third-Party Sites](#-third-party-sites)). Every site is a self-contained folder, so more can be added without touching the core.

Instead of API keys, Prometheus runs a control loop between three components:

- **Forge:** a web workbench (served locally) for building prompts, managing project memory, and controlling agentic workflows.
- **Chrome MV3 extension:** connects Forge to real AI chat tabs, injects prompts with trusted input, and captures replies over CDP.
- **Local Node.js bridge:** a Fastify backend that provides bounded file access, validated command execution, plugins, and MCP servers.

The AI supplies the reasoning. Prometheus supplies memory, tools, execution, verification, and a way to feed results back — with every action under your approval.

### High-Level Overview

```text
┌────────────┐  HTTP/SSE + WebSocket  ┌───────────────────────────┐
│  Forge UI  │◄──────────────────────►│   Node.js Bridge          │
│ (browser)  │     127.0.0.1:4321     │   (Fastify)               │
└─────┬──────┘                        │  /run /read /write        │
      │ window.postMessage            │  /api/tools · plugins     │
      ▼                               │  updater · SSE push       │
┌───────────────────────────┐         └─────────────┬─────────────┘
│  Chrome MV3 Extension     │                       │ stdio
│  background.js (CDP,      │                       ▼
│  capture, tab management) │         ┌───────────────────────────┐
│  agent-page bundle:       │         │  Plugins / MCP servers    │
│  content-chat · dock ·    │         │  code-intel · web-dev     │
│  providers/<id>/adapter   │         │  mcp-filesystem · git     │
└────────────┬──────────────┘         └───────────────────────────┘
             │ DOM + trusted input (CDP)
             ▼
      ┌──────────────┐
      │  AI Chat Tab │
      │    (Qwen)    │
      └──────────────┘
```

**The AI reasons. You control the tools. Your files, commands and project state stay on your machine.**

---

## ✨ Features

### 🧠 Agentic Control Loop

- **Auto-parse:** convert AI responses into files, patches, commands, and tool calls.
- **Auto-execute:** run actions behind an approval gate, with expected exit codes and output verification.
- **Auto-report:** send results back to the AI so it can diagnose and continue.
- **Safety nets:** a failed command stops the rest of that reply; tool payloads that report failure count as failure; late replies are shown but never re-executed; retry limits and an emergency stop.

### 🧩 Project Memory That Survives Interruptions

- **`PROMETHEUS.md`:** brief, architecture, decisions, gotchas, and current state live in a plain Markdown file inside your project — readable, editable, version-controllable.
- **Memory checkpoints:** after each finished feature/fix/restructure the AI records what is done, what is in progress, and the exact next step.
- **Auto-compact** on `DONE`, and **new-chat detection** that reloads memory from disk and tells the AI to continue from the session log.

### 🛠️ Universal Tool System

- **AI-native tool execution** via `tool_calls` in a structured JSON block.
- **Capability registry:** tools register dynamically; the core never hardcodes them.
- **Built-in plugins:** `code-intel` (repo map, search, symbols, syntax checks), `web-dev` (local browser dev tools), `git-auto-commit`, `mcp-filesystem`, and an example tool.
- **MCP support:** connect Model Context Protocol servers for filesystem access and more.

### 🖥️ Provider Agnosticism

- **One folder per site:** `providers/<id>/` holds `metadata.js`, `adapter.js` (selectors as data), and optional `dom-hooks.js`. A broken provider is skipped without affecting the others.
- **Auto-dock on connect** for sites with projects (Qwen).
- **Response-capture state machine:** streaming, pauses, "Continue" buttons, error cards, and completeness checks.

### 🔒 Local-First Security

- **Loopback-only bridge, deny by default:** every API route needs the bridge token; only static Forge files and health are open.
- **Command allowlist + blocklist:** approved commands run; dangerous patterns are refused; runaway processes are killed with their whole tree.
- **Path protection:** reads cannot escape the project, follow symlinks out, or touch dot-files; writes into `.git` are blocked.
- **Vendored UI libraries:** Forge loads no CDN code and works offline.

### 💾 Smart Persistence & Polish

- **Multi-project workspaces**, each with its own state and linked folder; IndexedDB offloading for large fields.
- **Reactive state** with `nanostores`; a vertical workspace sidebar (Reply / Activity / Terminal); command palette; chat search; seven themes.
- **Self-update** from GitHub releases, verified by hash and applied on launch.

---

## 🏗️ Architecture

Three layers: **Forge** (UI), the **Chrome extension** (transport + capture), and the **Node.js bridge** (backend). Provider-specific knowledge lives only in `providers/`.

```text
┌──────────────────────────────────────────────────────────────┐
│                        FORGE UI (browser)                    │
│  js/agent: bridge · loop · transport · ws-transport          │
│  js/context: sections · templates · budget · retrieval       │
│  js/core: parser · state · store · filesystem · permissions  │
│  js/ui: composer · drawer · settings · palette · updater     │
└──────────────────────────────────────────────────────────────┘
        │ postMessage (FROM_COCKPIT / TO_COCKPIT)   │ HTTP/SSE/WS
        ▼                                           ▼
┌──────────────────────────────────────┐   ┌────────────────────┐
│      CHROME MV3 EXTENSION            │   │  NODE.JS BRIDGE    │
│  background.js: CDP, tabs, capture   │   │  server.js (Fastify)│
│  agent-page: dom-utils · content-    │   │  plugin-registry   │
│    chat · dock-manager               │   │  processes · drive │
│  providers/<id>/adapter + dom-hooks  │   │  update-check      │
└──────────────────────────────────────┘   └─────────┬──────────┘
        │ DOM + trusted input                        │ stdio
        ▼                                            ▼
   AI chat tab (Qwen)                        Plugins / MCP servers
```

| Component | Responsibility |
|---|---|
| **Forge UI** | Prompt construction, workspace state, parsing, loop management, execution controls. |
| **Chrome extension** | Opens/reuses AI tabs, attaches CDP, injects prompts, captures replies, tracks per-agent session/dock state. |
| **agent-page scripts** | Generic capture/dock code injected into AI tabs; site details come from `providers/<id>/`. |
| **`providers/`** | One folder per AI site: metadata, selectors, site-specific behavior. |
| **Node.js bridge** | Authenticated command execution, file access, tool dispatch, plugins, SSE, updater. |
| **Plugins / MCP** | Additional tools through the capability registry and the Model Context Protocol. |

---

## 🚀 Quick Start

### Prerequisites

- **Node.js 20+** (recent LTS recommended).
- **Real Google Chrome** (the extension uses CDP; Chromium variants may differ).
- **Windows:** [Git for Windows](https://git-scm.com/download/win) (Git Bash) so commands run with POSIX syntax.
- An account on a supported site (**Qwen**).

### 1. Clone and install

```bash
git clone https://github.com/70David70/qwen-manual-Harness.git
cd qwen-manual-Harness
node scripts/install-deps.js   # installs root, server/, and each plugin
```

### 2. Start

```bash
npm start
```

This builds the extension bundle, starts the bridge on `127.0.0.1:4321`, and opens Chrome with a dedicated profile (`~/.prometheus-chrome`). On Linux, quit other Chrome instances first.

### 3. Load the extension (once)

In the Chrome window that opens: `chrome://extensions` → enable **Developer mode** → **Load unpacked** → select the `extension/` folder. Also turn **off** Memory Saver (`chrome://settings/performance`).

### 4. Connect the bridge

```bash
cat ~/.config/qwen-cockpit/bridge-token
```

Paste it into **Settings → Connection → Bridge token** and click **Test**. Tools and plugins load once the token is accepted.

### 5. Set up a project

Pick the project folder (sidebar **Open folder…** or Settings), which also sets where commands run. Optionally **Load project tree** so the AI can see your files.

### 6. Connect an agent and build

Choose **Qwen** in the picker, log in once (the login is remembered), and let it dock to your workspace. Type a task and press **Enter**; enable **Auto-loop** to parse, execute (with approval), and report automatically.

> **Windows installer:** `npm run build:windows` produces a native launcher + Inno installer (requires Inno Setup 6). Or run from the clone with `npm start`.

### Tests

```bash
npm run test:bridge     # bridge API tests (app must be running)
npm run test:webdev     # web-dev plugin regression
# and open http://127.0.0.1:4321/tests.html for the Forge suite
```

---

## 🎮 How It Works

```text
1. Build Prompt ──► 2. Send to AI ──► 3. Parse Response
       ▲                                      │
       │                                      ▼
5. Report Results ◄── 4. Execute Actions ◄────┘
```

1. **Build:** Forge combines project memory, the task, session log, and tool signatures.
2. **Send:** the extension injects the prompt into the selected agent's chat (with a new-chat notice when fresh).
3. **Parse:** `parser.js` extracts files, patches, commands, `tool_calls`, memory updates, and status.
4. **Execute:** files written, patches applied, commands run through the bridge, tools invoked.
5. **Report:** results go back to the AI until `DONE`, `BLOCKED`, `NEED_INFO`, or a retry limit stops it.

---

## 🔌 Plugins & MCP

Plugins can run in the bridge, in the Forge UI, or both. Each installs its own dependencies in its own folder; bridge routes are token-protected.

```text
plugins/
└── my-plugin/
    ├── plugin.json      # manifest
    ├── package.json     # isolated dependencies (if any)
    ├── server.js        # bridge environment
    └── client.js        # UI environment
```

### Bridge plugin example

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

### MCP integration

The `mcp-filesystem` plugin launches the official filesystem MCP server over stdio, discovers its tools, and registers them like any other tool. The same pattern applies to other MCP servers. See [`docs/HANDOFF.md`](./docs/HANDOFF.md) (Part 6) for the plugin and MCP design.

---

## ➕ Adding an AI Site

Create `providers/<id>/` with:

| File | Purpose |
|---|---|
| `metadata.js` | `{ id, label, url, capabilities, enabled }`. Lists the site in the picker. |
| `adapter.js` | Pure data: host test, DOM selectors, optional project-sidebar (dock) config. |
| `dom-hooks.js` | Optional behavior: interruptions, chunked replies, new-chat / new-session detection. |

Then add the site's origin to `extension/manifest.json` (host, content-script, and web-accessible matches) and rebuild the bundle (`node scripts/build-extension.js`). Core code stays untouched. A provider can be disabled with `enabled: false` (DeepSeek ships disabled).

---

## 🎯 Philosophy

1. **🔒 Local-first.** Files, memory, and execution stay on your machine; the AI site receives only the prompts and context you send.
2. **🎯 Explicit state over inference.** Unknown is never success. The AI declares `DONE` / `BLOCKED` / `NEED_INFO`; exit codes and verification beat heuristics.
3. **🧪 Evidence-driven.** Regression suites protect critical paths; hard bugs are diagnosed with evidence before code changes.
4. **🧩 Extensibility through interfaces.** Site logic lives in `providers/`; tools arrive via plugins and `tool_calls`, not core edits. Branding is single-source (`forge/brand.json` + `scripts/rebrand.js`).

---

## 📁 Repository Layout

```text
qwen-manual-Harness/
├── agent-page/            # generic code injected into AI tabs
│   ├── content-chat.js    # response-capture state machine
│   ├── dock-manager.js    # project-sidebar sync
│   └── dom-utils.js
├── extension/             # Chrome MV3 extension
│   ├── background.js      # CDP, tabs, capture, diagnostics
│   ├── manifest.json
│   ├── ai-bundle.js       # generated (build-extension.js)
│   ├── offscreen/ · diagnostics/
├── forge/                 # web UI served by the bridge
│   ├── js/{agent,context,core,ui}/
│   ├── themes/ · css/
│   ├── brand.json         # single-source display name
│   ├── index.html · tests.html
├── server/                # Node.js bridge (Fastify, :4321)
│   ├── server.js · chrome-driver.js · browser-control.js
│   ├── plugin-loader.js · plugin-registry.js · processes.js
│   ├── providers.js · update-check.js · config-home.js · brand.js
├── providers/             # one folder per AI site (qwen, deepseek[disabled])
├── plugins/               # code-intel · web-dev · mcp-filesystem · git-auto-commit · example-tool
├── scripts/               # launch-chrome · build-extension · build-windows ·
│                          # make-release · apply-update · install-deps · rebrand · …
├── installer/             # launcher.cs · setup.iss (Windows)
├── tests/                 # bridge.test.js
├── docs/                  # HANDOFF.md · STRUCTURE.md · OC-00 verification
├── LICENSE · package.json · README.md
```

---

## 🗺️ Roadmap

- ✅ **Chrome migration:** real Chrome + MV3 extension, per-agent dock/session state, themes, vertical workspace.
- ✅ **Updater & permissions:** hash-verified self-update; read/write consent separation.
- 🚧 **Foundation & the Lab:** hermetic test runner, config service, and a judge-gated self-improvement loop.
- 💤 **Kernel & tool plane:** contracts, central policy/roles, checkpoints & undo.
- 💤 **Sessions & multi-agent:** parallel agents, isolation, best-of-N, deterministic replay, Prometheus-Bench.

See [`docs/HANDOFF.md`](./docs/HANDOFF.md) for the full milestone plan.

---

## 🛡️ Security & Trust Boundaries

Prometheus is a **development convenience, not a security sandbox**.

- **Loopback only:** the bridge binds to `127.0.0.1`; never expose it to a network.
- **Token required:** every API route needs `X-Bridge-Token`.
- **Allowlist is a guardrail:** interpreters like `node` and `python` are allowed, so a determined command can still do harm. Keep the approval gate on.
- **Path limits:** reads stay inside the project (dot-files and symlink escapes refused); writes into `.git` are blocked.
- **Restricted AI surface:** AI tabs get an input-oriented CDP surface; full CDP is reserved for local dev surfaces.
- **Plugin trust:** UI plugins run as trusted code inside Forge (`new Function` is not a sandbox). Only load plugins you trust.

> **Remember:** AI output is untrusted input. Review proposed changes before approving them.

---

## ⚠️ Third-Party Sites

Prometheus automates the web pages of AI chat services. Each service has its own terms of use; you are responsible for complying with them. Provider pages change without notice, so an adapter may need updating. **DeepSeek is disabled by default** because automation there risked account suspension; re-enable it only after your own terms/risk review.

---

## 🤝 Contributing

1. **Inspect first:** read the current source before editing.
2. **One change at a time:** one coherent, focused, reversible change per iteration.
3. **Test:** run the bridge and web-dev suites and open `forge/tests.html` through the running app.
4. **Document:** update `docs/HANDOFF.md` in the same change.

Open an issue before sending a large change. By contributing you confirm you have the right to do so and agree the author may distribute it under this project's license. See [`docs/HANDOFF.md`](./docs/HANDOFF.md) for the engineering protocol and [`docs/STRUCTURE.md`](./docs/STRUCTURE.md) for the map.

---

## 📄 License

Prometheus is **source-available** under either of two [PolyForm](./LICENSE) licenses, whichever you qualify for:

- **PolyForm Noncommercial 1.0.0** — personal, hobby, educational, and research use.
- **PolyForm Small Business 1.0.0** — use by individuals and small companies.

Everything you build *with* Prometheus (projects, files, tools, products) belongs to you, with no restrictions from this license. For any other use, contact the author through the repository.

---

<div align="center">

**Built for the local-first future of AI development.**

*If Prometheus helped you build something cool, consider starring the repository ⭐*

</div>