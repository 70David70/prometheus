# Prometheus — Local-First Agentic AI Framework

Prometheus is a local-first framework for building longer-running development workflows around AI chat websites, without requiring direct model API access or API credits. Its **Forge** frontend manages project context and prompts; a Manifest V3 browser extension moves text between Forge and supported chat tabs; a local Node.js bridge provides bounded project discovery, file reading, and validated command execution. The frontend parses structured model responses into proposed file writes, exact-text patches, commands, and status information, then can report the results back to the AI.

The guiding idea is to make a normal chat interface more useful for iterative work while retaining local project context and explicit user control. Features that automate actions are workflow conveniences, not security boundaries. Model output must still be reviewed and verified.

## Current state

This section reflects the latest development-session notes and supplied source excerpts, not a fresh audit of a mounted Git checkout. Treat the current source code as authoritative if it differs.

- **Reliability Sprint (R4) COMPLETED:** The full end-to-end loop regression has passed. The system successfully parsed a response, wrote files, executed a blocked command, reported the block to the AI, the AI diagnosed the issue and adapted to a whitelisted command, and the bridge executed it. File writing, command execution, and report round-tripping are verified working.
- **Transport Rewrite (Phase 9 Step 5a):** The extension transport layer was completely rewritten to resolve multi-tab and incognito ambiguities. It now features **Explicit Target Selection** (a dropdown to choose the exact AI tab), **Request Correlation** (using `requestId` to ensure stray captures don't drive the loop), and a **Phase State Machine** (`IDLE`, `AWAITING`, `STREAMING`, `SETTLING`, `COMPLETE`) for robust response capture.
- **Frontend modularization:** completed. Forge uses eight native ES modules under `forge/js/`, with no bundler or third-party JavaScript dependencies required.
- **Phase 8 loop:** present and verified. It supports parsing AI responses, file/patch/command actions, an approval gate, reporting, retry limits, and stop conditions.
- **Phase 9 Steps 1–4 complete:** expected command exit codes, output-substring verification, targeted error diagnosis/retry guidance, and an automated-testing convention in the agent prompt.
- **Parser reliability:** the code-block extractor uses a line-by-line fence parser so inline/nested backticks no longer truncate files. Section parsing tolerates bullets, numbering, Markdown headings, and bold headers. Filename inference checks explicit `FILE:` directives, class/module names, and language fallbacks. An 11-case browser-console suite is passing (11/11).
- **Report-context state-sync bug:** fixed in `forge/js/loop.js` by importing `updateCurrentStateFromUI()` and calling it before `buildPrompt()`. Verified via an automated sentinel test.
- **Context reload:** Forge includes an Implementation Philosophy field and a Reload Context button. The button builds a self-contained `agent_reload` prompt from Forge workspace state and copies it to the clipboard for use in a new AI chat. `lastAgentState` is saved programmatically when available.
- **Immediate priority:** Begin Phase 9 Step 5b (Qwen-first provider-specific limit detection).

## Repository layout

```text
qwen-manual-Harness/
├── bridge-server/
│   └── bridge.js              # Local Node.js bridge, static serving, protected APIs
├── extension/
│   ├── adapters.js            # Provider-specific DOM selectors (Pure Data)
│   ├── background.js          # Extension service worker, target routing, correlation
│   ├── content-chat.js        # Phase State Machine for response capture
│   ├── content-cockpit.js     # Forge page <-> extension message bridge
│   ├── dom-utils.js           # Shared DOM/Markdown extraction logic
│   └── manifest.json          # Manifest V3 configuration
├── forge/
│   ├── css/
│   │   └── style.css          # UI styling
│   ├── index.html             # Forge UI entry point
│   └── js/
│       ├── bridge.js          # Browser-side bridge requests
│       ├── dom.js             # DOM and UI helpers
│       ├── filesystem.js      # Browser file access and directory-handle persistence
│       ├── loop.js            # Phase 8 loop runner and Phase 9 action/report logic
│       ├── main.js            # Initialization, event wiring, API, transport integration
│       ├── parser.js          # Structured response and command metadata parsing
│       ├── prompts.js         # Prompt templates and context construction
│       └── state.js           # Workspace state and persistence
├── plugins/
│   └── git-auto-commit.js     # Existing example plugin; inspect source before relying on its behavior
├── README.md                  # Overview, setup, core workflow, security notes
└── masterHandOff.txt          # Fresh-session engineering handoff & technical reference
```

The repository directory, some storage keys, service names, and the plugin API still contain historical Qwen/Cockpit names. They are compatibility identifiers, not the current project name. Do not rename them globally without a migration plan.

## How the workflow fits together

1. Keep the current task, constraints, durable project memory, known gotchas, and file manifest in a Forge workspace.
2. Build a prompt from the selected template and current workspace context.
3. Send it to an explicitly selected AI chat tab through the browser extension; Prometheus does not call a model API directly.
4. Parse the response into text sections, proposed files, FIND/REPLACE patches, command records, requested files, and `agent-state` metadata.
5. Inspect the proposed actions. Use browser-based file access for writes/patches and the local bridge for commands and bridge-backed reads.
6. Run any requested tests and evaluate command exit codes and optional output verification.
7. Build an action report and send it back to the AI for the next iteration, unless the workflow has stopped or needs user input.

Keep the **Require approval** setting enabled during initial testing. Turning it off can allow unattended writes, patches, and commands; it does not create a safe execution sandbox.

## Setup and running

### Option A: frontend development with Live Server

From the repository root:

```bash
cd forge
live-server .
```

Run Live Server with `forge/` as its root. The relative stylesheet link `css/style.css` then resolves correctly. Open the URL printed by Live Server.

### Option B: serve Forge through the local bridge

The bridge-hosted UI is intended to be available at `http://127.0.0.1:4321/`.

Start the configured systemd user service:

```bash
systemctl --user restart qwen-bridge
systemctl --user status qwen-bridge
```

Or, for a direct diagnostic run from the repository root, stop the service first to avoid a port conflict and run:

```bash
node bridge-server/bridge.js
```

The bridge uses port `4321` by default; the environment variable `QWEN_BRIDGE_PORT` can override it. It is intended to bind to `127.0.0.1`, not a LAN interface.

### Configure and verify the bridge token

The legacy token path is:

```bash
cat ~/.config/qwen-cockpit/bridge-token
```

Enter the token in Forge's bridge-token field and set the bridge URL to `http://127.0.0.1:4321`. **Test Bridge** checks both the unauthenticated `/health` endpoint and the authenticated `/info` endpoint. A green indicator proves both connectivity and token validity.

**CRITICAL:** Changes to `bridge-server/bridge.js` (such as adding new commands to the allowlist) require a service restart (`systemctl --user restart qwen-bridge`) to take effect.

### Load the browser extension

1. Open `chrome://extensions` in the supported Chromium-based browser.
2. Enable Developer mode.
3. Select **Load unpacked** and choose the repository's `extension/` directory.
4. Reload the extension after changing its manifest or scripts.
5. Open Forge over HTTP on the permitted loopback host, plus a supported AI chat tab. Use the **Target AI tab** dropdown in Forge to explicitly select the chat tab you want to interact with.

### Link a project

Set **Project path for commands** to an existing absolute directory. Also use **Select Project Folder** to choose that project directory for browser-based file writes and patches. These are separate mechanisms; both should target the same project root.

## Core features

- **Workspace memory:** durable PROJECT, DECISIONS, GOTCHAS, FILE MANIFEST, and IMPLEMENTATION PHILOSOPHY fields, plus current task, constraints, relevant code, session log, error/report context, template, and project path.
- **Prompt templates:** agent start/continue, agent report, agent reload, intake/bootstrap, universal task, feature, bug fix, hostile review, and reverse-engineering/function analysis. Plugins can add templates.
- **Structured parsing:** status, summary, assumptions, plan step, questions, manual actions, verification, generated files, commands, FIND/REPLACE patches, requested existing files, and an `agent-state` JSON block. 
- **Robust Code Extraction:** The extension handles Qwen's Monaco editor structure (extracting text from `.view-lines` and stripping line-number gutters) to preserve blank lines and indentation in code blocks.
- **Explicit Target Selection:** The Forge UI provides a dropdown to select the specific AI tab (e.g., distinguishing between an incognito window and a normal window), and a **Probe** button to dump DOM resolution data for debugging selector drift.
- **Project awareness:** bounded project-tree discovery plus AI-requested `read_files` loaded into the current-code context through the bridge.
- **Browser-side file operations:** directory handles persisted in IndexedDB; file writes and exact-text patch application through the File System Access API when supported; download fallback for unsupported browsers.
- **Command execution:** individual or batched parsed commands run through the local bridge. Results include execution status and process output for the action report.
- **Loop controls:** Auto-parse, Auto-execute, Require approval, Auto-report, max retries, repeated-error circuit breaker, and emergency stop. `DONE` and `BLOCKED` stop the loop; `NEED_INFO` leaves it armed while the user answers.
- **Smarter command evaluation:** commands can declare expected exit codes `(expect 0)` and required output substrings `(verify "ALL TESTS PASSED")`.
- **Failure guidance:** common errors are summarized for the AI, large logs are truncated, and the report prompt asks the AI to diagnose the cause instead of blindly repeating the same action.
- **Context reload:** the `agent_reload` template reconstructs a resume prompt from Forge state. The Reload Context button copies the prompt to the clipboard so it can be pasted into a new session.
- **Plugin API v2:** event hooks, command/file helpers, custom templates, per-plugin settings, and logging through the legacy `window.CockpitAPI` name.

## Phase 9 command conventions

The parser understands metadata in a `# COMMAND:` label. Metadata is not shell syntax; it is parsed by Forge before the remaining command block is sent to the bridge.

### Expecting a non-zero code

```bash
# COMMAND: Confirm the pattern is absent (expect 1)
grep -q "forbidden-pattern" test-file.txt
```

- `(expect 0)` or `(expect success)` means exit code `0` is expected.
- `(expect failure)` means any non-zero exit code is expected.
- `(expect 1)`, `(expect 2)`, etc. means that exact numeric exit code is expected.

### Verifying a result string

```bash
# COMMAND: Run verification tests (verify "ALL TESTS PASSED")
node test.js
```

`(verify "substring")` requires combined standard output and standard error to contain the substring, case-insensitively. If the substring is absent, the action is a verification failure even if the exit code matched the expectation. When using both tags, place expectation metadata before verification:

```bash
# COMMAND: Run tests (expect 0) (verify "ALL TESTS PASSED")
node test.js
```

### Reliability guardrails

The bridge intentionally blocks shell operators such as `&&` and `||` and redirection characters. A command such as `gcc ... && echo SUCCESS || echo FAILED` will be rejected with HTTP 403; this is expected security behavior. The agent prompt explicitly instructs the AI to issue simple, separate commands and avoid blocked operators/redirection.

Filename inference can fall back to generic names such as `code-1.txt` when the response provides no recognizable filename. **A UI warning for fallback-generated filenames is now displayed before writes are approved.** Review inferred names before approving writes.

## Bridge endpoints

| Endpoint | Purpose | Token required? |
|---|---|---|
| `GET /` and static Forge assets | Serve UI files from `forge/` | No |
| `GET /health` | Health/version/default-cwd status | No |
| `GET /plugins` | List plugin JavaScript files | No |
| `GET /plugin/:name.js` | Serve plugin source | No |
| `GET /info` | Runtime environment details | Yes |
| `GET /find?name=...` | Bounded folder-name search | Yes |
| `GET /tree?cwd=...&depth=...` | Bounded project tree | Yes |
| `POST /read` | Read a permitted file below the working root | Yes |
| `POST /run` | Validate and execute a command | Yes |

## Security, trust boundaries, and limitations

- **Loopback-only:** the bridge is intended to bind to `127.0.0.1`. Do not expose it to the LAN or Internet.
- **Token coverage is partial:** `/health`, static assets, and plugin discovery/source routes are not token-protected. Protected routes use the `X-Bridge-Token` header.
- **Command checks are guardrails, not a sandbox:** `/run` applies an allowlist and dangerous-pattern checks before invoking commands. That is not a complete shell parser and is not sufficient to run arbitrary hostile code safely.
- **Path and read bounds:** the bridge validates working directories and prevents escaping the configured root; reads reject dot/hidden path components, non-files, and files over 500 KB.
- **Browser writes are powerful:** selecting a project directory grants Forge file access subject to browser permissions. Exact FIND/REPLACE patches may fail if the source text differs; review patches and their target files.
- **Approval is not a security boundary:** disabling the approval gate permits automatic actions but does not sandbox them.
- **Plugins are trusted code:** plugin source is evaluated in the Forge page's JavaScript context via `new Function`. Only load plugin source you trust.
- **Model status is not proof:** `DONE` and a green-looking report are based on parsed AI output/action logic; independently run tests and inspect results.

## Plugin API and compatibility

The current API name is `window.CockpitAPI` (reported version `2.0.0`). It is retained for compatibility despite the Prometheus/Forge branding.

Do not mass-rename these compatibility-sensitive identifiers without a tested migration:

- `qwen-prompt-cockpit-global-v1` — global/workspace persistence key.
- `qwen-prompt-cockpit-v1` — older single-workspace migration key.
- `qwen-cockpit-settings` — bridge settings.
- `cockpit-plugin-` — plugin settings prefix.
- `cockpit-fs` / object store `handles` / key `projectDir` — IndexedDB directory-handle persistence.
- `window.CockpitAPI` — current plugin API contract.
- `qwen-bridge` — systemd user service name used in setup notes.
- `~/.config/qwen-cockpit/bridge-token` — token path used in the supplied bridge.

## Roadmap and immediate priorities

- [x] Core UI, structured prompts, parser, persistence, project awareness, bridge, and extension transport.
- [x] Plugin API and plugin loader.
- [x] Phase 8 loop implementation and approval/report/retry controls.
- [x] Frontend extraction into native ES modules.
- [x] Phase 9 Steps 1–4: expected exit codes, output verification, error diagnosis, automated-testing convention.
- [x] Report-context sync fix (sentinel test passed).
- [x] Phase 9 Step 5a: Transport rewrite with explicit target selection, request correlation, and phase state machine.
- [x] Context reload and `lastAgentState` persistence.
- [x] Parser reliability fixes (11/11 suite passing).
- [x] NEED_INFO user experience improvement.
- [x] **R4 Full Loop Regression:** PASSED. End-to-end file writing, command execution, and report round-tripping verified.
- [x] Prompt guardrail added to instruct AI to avoid bridge-blocked shell operators.
- [x] UI warning implemented for fallback-generated filenames.
- [ ] **Phase 9 Step 5b:** provider-specific limit detection (`detectLimitState`), starting with Qwen and testing end-to-end before other providers.
- [ ] **Phase 9 Step 5c:** account-pool configuration UI.
- [ ] **Phase 9 Step 5d:** cooldown timestamp persistence.
- [ ] **Phase 9 Step 5e:** eligible-session selection and all-sessions-unavailable handling.
- [ ] **Phase 9 Step 5f:** model awareness and model-specific limits.
- [ ] **Phase 9 Step 5g:** context reload integrated into any configured automatic session switch.
- [ ] **Phase 9 Step 5h:** reliable loop continuation across session switches.
- [ ] **Phase 10+:** embedded chat mirroring through the extension, remaining cross-platform/state portability work.
- [ ] **Optional future work:** safer command isolation/sandboxing.

`maxRetries` counts consecutive failures, not successful iterations or total loop turns. A successful action resets the failure counter, so a run that repeatedly writes files can continue without consuming the retry budget; no total-iteration limit is currently intended.

Use `masterHandOff.txt` to resume work in a fresh AI session or to review deep technical implementation details and regression checklists.