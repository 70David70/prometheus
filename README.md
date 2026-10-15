# Prometheus — Local-First Agentic AI Framework

Prometheus is a local-first framework for building longer-running development workflows around AI chat websites, without requiring direct model API access or API credits. Its **Forge** frontend manages project context and prompts; a Manifest V3 browser extension moves text between Forge and supported chat tabs; a local Node.js bridge provides bounded project discovery, file reading, and validated command execution. The frontend parses structured model responses into proposed file writes, exact-text patches, commands, and status information, then can report the results back to the AI.

The guiding idea is to make a normal chat interface more useful for iterative work while retaining local project context and explicit user control. Features that automate actions are workflow conveniences, not security boundaries. Model output must still be reviewed and verified.

## Current state

This section reflects the latest development-session notes and supplied source excerpts, not a fresh audit of a mounted Git checkout. Treat the current source code as authoritative if it differs.

- **Frontend modularization:** completed as a structural task. Forge uses eight native ES modules under `forge/js/`, with no bundler or third-party JavaScript dependencies required.
- **Phase 8 loop:** present. It supports parsing AI responses, file/patch/command actions, an approval gate, reporting, retry limits, and stop conditions.
- **Phase 8 regression fixes reported:** a missing `saveGlobal` import was added to `main.js`; the retry setting now preserves `0` rather than accidentally converting it to the default `2`.
- **Phase 9 Steps 1–4 reported complete:** expected command exit codes, output-substring verification, targeted error diagnosis/retry guidance, and an automated-testing convention in the agent prompt.
- **Serving and transport:** the latest session reports that both Live Server and bridge-hosted workflows were verified and the extension transport attaches. Retest after changes. A successful bridge health check alone does not prove the bridge token works on protected endpoints.
- **Important outstanding verification:** inspect the actual generated `agent_report` prompt and confirm it contains the latest `ACTIONS PERFORMED / OUTPUT` context. The provided `buildAndSendReport()` excerpt populated DOM fields, called `buildPrompt()`, and only then called `scheduleSave()`, while prompt construction reads stored state. If the current code still has that ordering and synchronization occurs in `scheduleSave()`, the AI can receive stale context.
- **Next milestone:** verify/fix the report-context issue, then design Phase 9 Step 5 (session/account state and cooldown management) in small, testable increments. Implement session rotation only in ways consistent with the relevant providers' rules and limits.

## Repository layout

```text
qwen-manual-Harness/
├── bridge-server/
│   └── bridge.js              # Local Node.js bridge, static serving, protected APIs
├── extension/
│   ├── adapters.js            # Provider-specific DOM selectors/behavior
│   ├── background.js          # Extension service worker and message routing
│   ├── content-chat.js        # Prompt injection and response capture on AI sites
│   ├── content-cockpit.js     # Forge page <-> extension message bridge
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
│       ├── prompts.js          # Prompt templates and context construction
│       └── state.js            # Workspace state and persistence
├── plugins/
│   └── git-auto-commit.js     # Existing example plugin; inspect source before relying on its behavior
├── README.md                  # Overview, setup, core workflow, security notes
├── DOCUMENTATION.md           # Implementation detail and regression checklist
└── masterHandOff.txt          # Fresh-session engineering handoff
```

The repository directory, some storage keys, service names, and the plugin API still contain historical Qwen/Cockpit names. They are compatibility identifiers, not the current project name. Do not rename them globally without a migration plan.

## How the workflow fits together

1. Keep the current task, constraints, durable project memory, known gotchas, and file manifest in a Forge workspace.
2. Build a prompt from the selected template and current workspace context.
3. Send it to a supported AI chat tab through the browser extension; Prometheus does not call a model API directly.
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
ls -l index.html css/style.css
live-server .
```

Run Live Server with `forge/` as its root. The relative stylesheet link `css/style.css` then resolves to `forge/css/style.css`. This was the confirmed fix for the earlier unstyled page. Open the URL printed by Live Server.

If the page becomes unstyled again, open browser DevTools (F12), inspect **Network**, reload, and check the stylesheet request URL and status before changing the HTML path.

### Option B: serve Forge through the local bridge

The bridge-hosted UI is intended to be available at `http://127.0.0.1:4321/`.

Start the configured systemd user service if it belongs to this checkout:

```bash
systemctl --user restart qwen-bridge
systemctl --user status qwen-bridge
```

Or, for a direct diagnostic run from the repository root, stop the service first to avoid a port conflict and run:

```bash
node bridge-server/bridge.js
```

The bridge uses port `4321` by default; the environment variable `QWEN_BRIDGE_PORT` can override it. It is intended to bind to `127.0.0.1`, not a LAN interface. Do not run a second bridge process on the same port while the service is active.

### Configure and verify the bridge token

The legacy token path is:

```bash
cat ~/.config/qwen-cockpit/bridge-token
```

Enter the token in Forge's bridge-token field and set the bridge URL to `http://127.0.0.1:4321` when using that server. **Test Bridge** has historically checked `GET /health`, which is intentionally unauthenticated. A green health indicator therefore proves only that the health endpoint can be reached, not that the token works. Follow it with **Load Project Tree** or another protected action to test authenticated access.

### Load the browser extension

1. Open `chrome://extensions` in the supported Chromium-based browser.
2. Enable Developer mode.
3. Select **Load unpacked** and choose the repository's `extension/` directory.
4. Reload the extension after changing its manifest or scripts.
5. Open Forge over HTTP on the permitted loopback host, plus a supported AI chat tab. Confirm that the extension transport reports readiness and can send a harmless test prompt.

The extension is Manifest V3. The supplied host patterns cover the loopback host independently of the port, but check the current `manifest.json` before changing origins. Any legacy `file://` permission should only be removed after HTTP transport is confirmed.

### Link a project

Set **Project path for commands** to an existing absolute directory. Also use **Select Project Folder** to choose that project directory for browser-based file writes and patches. These are separate mechanisms; both should target the same project root. Before asking the AI to change files, test bridge access and load the project tree.

### First safe loop

Use a disposable test project. Enable Auto-Loop, Auto-parse, Auto-execute if required for your test, Auto-report, and **Require approval**. Ask for a small, reversible change. Review the proposed files, patches, and commands, run the step through the approval gate, and confirm the output on disk before using larger projects.

## Core features

- **Workspace memory:** durable PROJECT, DECISIONS, GOTCHAS, and FILE MANIFEST fields, plus current task, constraints, relevant code, session log, error/report context, template, and project path.
- **Persistence and backups:** browser `localStorage`, project/workspace switching, starter data, JSON export/import, and clear controls.
- **Prompt templates:** agent start/continue, agent report, intake/bootstrap, universal task, feature, bug fix, hostile review, and reverse-engineering/function analysis. Plugins can add templates.
- **Structured parsing:** status, summary, assumptions, plan step, questions, manual actions, verification, generated files, commands, FIND/REPLACE patches, requested existing files, and an `agent-state` JSON block. Parsing is heuristic and still needs review.
- **Project awareness:** bounded project-tree discovery plus AI-requested `read_files` loaded into the current-code context through the bridge.
- **Browser-side file operations:** directory handles persisted in IndexedDB; file writes and exact-text patch application through the File System Access API when supported; download fallback for file output on unsupported browsers.
- **Command execution:** individual or batched parsed commands run through the local bridge. Results include execution status and process output for the action report.
- **Loop controls:** Auto-parse, Auto-execute, Require approval, Auto-report, max retries, repeated-error circuit breaker, and emergency stop. `DONE` and `BLOCKED` stop the loop; `NEED_INFO` leaves it armed while the user answers; responses without actionable work stop for manual review.
- **Smarter command evaluation:** commands can declare expected exit codes and required output substrings.
- **Failure guidance:** common errors are summarized for the AI, large logs are truncated, and the report prompt asks the AI to diagnose the cause instead of blindly repeating the same action.
- **Plugin API v2:** event hooks, command/file helpers, custom templates, per-plugin settings, and logging through the legacy `window.CockpitAPI` name.
- **Git snapshot example:** `plugins/git-auto-commit.js` exists in the supplied tree. Inspect that file before relying on exact backup/commit behavior.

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

Use a short, stable success marker that the test actually prints. Test scripts should exit `0` only when their assertions pass and non-zero otherwise. Keep command blocks simple: the parser splits commands line-by-line and is **not** a full Bash parser. Do not assume arbitrary multiline control structures, heredocs, or quoted multiline scripts will work. Do not weaken bridge security checks to compensate for parser limitations.

## Bridge endpoints

The following reflects the supplied bridge implementation; confirm the current `bridge-server/bridge.js` before changing security assumptions.

| Endpoint | Purpose | Token required in the supplied implementation? |
|---|---|---|
| `GET /` and static Forge assets | Serve UI files from `forge/` | No |
| `GET /health` | Health/version/default-cwd/token-required status | No |
| `GET /plugins` | List plugin JavaScript files | No |
| `GET /plugin/:name.js` | Serve plugin source | No |
| `GET /info` | Runtime environment details | Yes |
| `GET /find?name=...` | Bounded folder-name search | Yes |
| `GET /tree?cwd=...&depth=...` | Bounded project tree | Yes |
| `POST /read` | Read a permitted file below the selected working root | Yes |
| `POST /run` | Validate and execute a command | Yes |

The public routes above are processed before the token gate in the supplied bridge code. Do not describe this as “all routes except `/health` require a token.”

## Security, trust boundaries, and limitations

- **Loopback-only:** the bridge is intended to bind to `127.0.0.1`. Do not expose it to the LAN or Internet.
- **Token coverage is partial:** `/health`, static assets, and plugin discovery/source routes are not token-protected in the supplied implementation. Protected routes use the `X-Bridge-Token` header.
- **Command checks are guardrails, not a sandbox:** `/run` applies an allowlist and dangerous-pattern/character checks before invoking commands. That is not a complete shell parser and is not sufficient to run arbitrary hostile code safely.
- **Path and read bounds:** the bridge validates working directories and is intended to prevent `/tree` and `/read` from escaping the configured root; reads reject dot/hidden path components, non-files, and files over 500 KB. Verify exact behavior in the live bridge before extending it.
- **Browser writes are powerful:** selecting a project directory grants Forge file access subject to browser permissions. Exact FIND/REPLACE patches may fail if the source text differs; review patches and their target files.
- **Approval is not a security boundary:** disabling the approval gate permits automatic actions but does not sandbox them.
- **Plugins are trusted code:** plugin source is loaded from the local bridge and evaluated in the Forge page's JavaScript context. A `new Function` wrapper is not a hardened sandbox. Only load plugin source you trust.
- **Localhost does not equal full authentication:** permissive CORS behavior does not replace a token or command validation. Do not treat the local bridge as a hostile-input execution service.
- **Model status is not proof:** `DONE` and a green-looking report are based on parsed AI output/action logic; independently run tests and inspect results.

## Plugin API and compatibility

The current API name is `window.CockpitAPI` (reported version `2.0.0`). It is retained for compatibility despite the Prometheus/Forge branding.

The supplied contract includes events such as `promptBuilt`, `commandExecuted`, `responseParsed`, `fileWritten`, `patchApplied`, `pluginLoaded`, and `projectSwitched`; methods for command execution and file reads; field access; toast/log helpers; plugin registration; template registration; and plugin settings. `getSettings()` masks the token in the returned settings object, but this should not be mistaken for a plugin sandbox.

Do not mass-rename these compatibility-sensitive identifiers without a tested migration:

- `qwen-prompt-cockpit-global-v1` — global/workspace persistence key.
- `qwen-prompt-cockpit-v1` — older single-workspace migration key.
- `qwen-cockpit-settings` — bridge settings.
- `cockpit-plugin-` — plugin settings prefix.
- `cockpit-fs` / object store `handles` / key `projectDir` — IndexedDB directory-handle persistence.
- `window.CockpitAPI` — current plugin API contract.
- `qwen-bridge` — systemd user service name used in setup notes.
- `~/.config/qwen-cockpit/bridge-token` — token path used in the supplied bridge.

Finish visible rebranding first. If internal names are ever changed, implement backward-compatible reads/migration, test existing workspace data and plugins, and document the transition.

## Roadmap

- [x] Core UI, structured prompts, parser, persistence, project awareness, bridge, and extension transport.
- [x] Plugin API and plugin loader, subject to review of individual plugin behavior.
- [x] Phase 8 loop implementation and approval/report/retry controls.
- [x] Frontend extraction into eight native ES modules (structural milestone).
- [x] Phase 9 Step 1: expected exit-code metadata.
- [x] Phase 9 Step 2: error summarization and diagnosis-before-retry prompt guidance.
- [x] Phase 9 Step 3: case-insensitive output-substring verification.
- [x] Phase 9 Step 4: automated-testing convention in the required prompt format.
- [ ] **Immediate verification:** ensure the generated `agent_report` prompt includes the latest `ACTIONS PERFORMED / OUTPUT` context; fix stale state synchronization if still present.
- [ ] **Phase 9 Step 5:** design and implement session/account status, cooldown handling, and provider-aware selection incrementally, preserving single-session behavior and respecting provider rules and limits.
- [ ] **Phase 10:** cross-platform context reload and state portability.
- [ ] **Optional future work:** investigate safer command isolation/sandboxing before allowing broad unattended execution. This is not currently delivered by the approval gate or bridge allowlist.

See `DOCUMENTATION.md` for implementation details and the regression checklist. Use `masterHandOff.txt` to resume work in a fresh AI session.