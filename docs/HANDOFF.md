# PROMETHEUS — ENGINEERING HANDOFF

**Revision:** 46  
**Last updated:** 2026-12-08  
**Status:** Active development  
**Repository:** `qwen-manual-Harness`

This file is the current project handoff. Source files and observed test output are authoritative. Mark unverified claims explicitly. This revision consolidates the previous handoff sections and removes duplicate issue, review, roadmap, and next-session lists.

---

## 1. Project overview

Prometheus is a local-first agentic development environment that connects browser-based AI chat interfaces (currently Qwen and DeepSeek) to a selected project’s files, commands, and browser-based development tools. The AI supplies the reasoning; Prometheus supplies the Forge workbench, browser connection, bounded file access, command execution, verification, and feedback loop.

**Architecture:**

- **Forge:** web UI served locally by the bridge at `http://127.0.0.1:4321`.
- **Bridge:** Node.js/Fastify server for Forge, file operations, command execution, plugin loading, and WebSocket communication.
- **Chrome MV3 extension:** connects the bridge to AI tabs and performs browser input and response capture.
- **Agent-page scripts:** generic scripts injected into AI pages.
- **Provider adapters:** provider-specific selectors and behaviour in `providers/<id>/`.
- **Plugins:** code intelligence, filesystem MCP integration, Git auto-commit UI integration, and web development/browser tools.

Prometheus is a general workbench. It is not installed inside the project being edited; the user selects a project directory.

**Permanent decisions:**

- Use real Chrome and the MV3 extension. Electron was removed; do not reintroduce it.
- Keep provider-specific facts in `providers/<id>/`. Generic Forge, bridge, and agent-page code must not contain provider-specific selectors or behaviour.
- Keep plugin-specific tool knowledge inside the relevant plugin. Core code must not depend on the web-dev plugin.
- The bridge stays bound to loopback. AI output is untrusted and must be validated before execution.
- The project uses the dual PolyForm license (Noncommercial OR Small Business).

## 2. Current status

| Area | Current status |
|---|---|
| Windows port W1 | Verified: Windows launcher, Git Bash command execution, process-tree cleanup, token handling, and installer flow |
| Qwen send button | Working; user confirmed in the latest regression test |
| Qwen project docking | Working; user confirmed in the latest regression test |
| Windows harness capability test | Complete; detailed results are in `HARNESS_TEST_REPORT.txt` |
| Browser-control self-test | `web_cdp_probe` passed in the Windows test run |
| Harness findings F-004/F-005/F-006 | Fixed and verified 2026-12-08 on Windows; see §10 |
| Windows client-side path validation W2 | Verified 2026-12-08 on Windows (client checks, read path, display, server hardening); Linux smoke test pending |
| B3 read/write consent separation | Verified 2026-12-08 on Windows: read-only consents, shared consent card, prompt + Settings updates, auto-mode consistency; see §10 |
| GitHub updater | Designed; not implemented |
| PowerShell terminal | Planned; not implemented |
| Multi-agent/swarm mode | Planned; not implemented |

The Windows harness capability test campaign being complete does not mean Prometheus development is complete.

## 3. Repository structure

The following is the project structure recorded by the previous handoff. Generated and runtime files are identified separately.

qwen-manual-Harness/
├── agent-page/
│   ├── content-chat.js       # AI response capture and action execution
│   ├── dock-manager.js       # Provider project-sidebar automation
│   └── dom-utils.js          # Trusted input and DOM helpers
├── docs/
│   ├── HANDOFF.md            # This handoff
│   └── STRUCTURE.md          # Detailed architecture notes
├── extension/
│   ├── diagnostics/          # Diagnostics page, probe, and timing worker
│   │   ├── diag-probe.js
│   │   ├── diag-worker.js
│   │   ├── diagnostics.css
│   │   ├── diagnostics.html
│   │   └── diagnostics.js
│   ├── offscreen/            # Clipboard support
│   │   ├── offscreen.html
│   │   └── offscreen.js
│   ├── ai-bundle.js          # Generated bundle; do not edit directly
│   ├── background.js         # MV3 service worker, tabs, CDP, message routing
│   └── manifest.json
├── forge/
│   ├── css/                  # style.css, codex.css, panels.css
│   ├── js/
│   │   ├── agent/            # bridge.js, loop.js, transport.js, ws-transport.js
│   │   ├── context/          # budget.js, chat-state.js, index.js, log.js, retrieval.js, sections.js, settings.js, templates.js
│   │   ├── core/             # filesystem.js, parser.js, paths.js, permissions.js, prometheus-md.js, prompts.js, safety.js, state.js, store.js
│   │   ├── ui/               # chat-search.js, composer.js, consent.js, context-meter.js, dom.js, drawer.js, palette.js, prefs.js, settings.js, tools-modal.js
│   │   └── main.js
│   ├── themes/               # _kit.js, index.js; theme dirs: _template/, aurora/, ember/, light/, midnight/, nord/, sakura/, terminal/
│   ├── index.html
│   └── tests.html            # Frontend tests (50 tests as of 2026-12-08)
├── installer/
│   ├── launcher.cs           # Native Windows launcher
│   └── setup.iss             # Inno Setup installer definition
├── plugins/
│   ├── code-intel/
│   │   ├── lib/              # checkers.js, languages.js, project.js, symbols.js, tools.js, walk.js
│   │   ├── plugin.json
│   │   └── server.js
│   ├── example-tool/         # Example plugin (plugin.json + server.js)
│   │   ├── plugin.json
│   │   └── server.js
│   ├── git-auto-commit/
│   │   ├── client.js
│   │   └── plugin.json
│   ├── mcp-filesystem/
│   │   ├── package.json
│   │   ├── package-lock.json
│   │   ├── plugin.json
│   │   └── server.js
│   └── web-dev/
│       ├── lib/              # audit.js, auto-reload.js, debug.js, layout.js, mock.js, overlay.js, page.js, process.js, project-info.js, serve.js, shots.js, state.js, tools.js
│       ├── test/
│       │   └── run.js
│       ├── fixture.html
│       ├── fixture.js
│       ├── plugin.json
│       └── server.js
├── providers/
│   ├── deepseek/             # adapter.js, dom-hooks.js, metadata.js
│   └── qwen/                 # adapter.js, dom-hooks.js, metadata.js
├── scripts/
│   ├── build-extension.js
│   ├── build-windows.js      # Replaces the old installer/build.ps1
│   ├── check-forge-imports.js  # Referenced by §14 reload map
│   ├── install-deps.js
│   ├── launch-chrome.js
│   └── ws-probe.js
├── server/
│   ├── browser-control.js    # Generic local browser-control service
│   ├── chrome-driver.js      # Agent registry and browser command routing
│   ├── package.json
│   ├── package-lock.json
│   ├── platform.js           # Chrome/Bash discovery and process-tree helpers
│   ├── plugin-loader.js
│   ├── plugin-registry.js
│   ├── processes.js          # Managed process service
│   ├── providers.js          # Provider list consumed by chrome-driver
│   └── server.js             # Fastify bridge and HTTP/WebSocket routes
├── tests/
│   └── bridge.test.js
├── ideas.txt                 # Project ideas / notes
├── LICENSE
├── package.json
├── package-lock.json
├── prometheus.exe            # Generated Windows launcher, when built
├── prometheus.log            # Runtime log, created by launcher
├── README.md
└── token.txt                 # Runtime copy of the bridge token, created by launcher

`extension/ai-bundle.js` is generated by `scripts/build-extension.js`. The Windows executable, log, and token copy are generated/runtime files, not source modules.

The Windows harness test workspace was separate from the application repository:

`C:\Users\Picka\Desktop\test ai run`

That test workspace began empty. The capability run created or populated these four files:

- `HARNESS_TEST_REPORT.txt` — final Windows harness capability report.
- `PROMETHEUS.md` — project memory written by the memory checkpoint mechanism.
- `harness_probe.js` — 23-line Node environment/output probe.
- `harness_math.js` — 13-line module with `add()`, `Counter`, and `selfTest()`.

These four files are test-workspace artifacts. The run does not report edits to Prometheus application source files.

## 4. Platform support and running the project

### Linux

The recorded development environment is Arch Linux, KDE Plasma, and Wayland, using real Google Chrome with a dedicated `~/.prometheus-chrome` profile. The old `qwen-bridge` user systemd unit must remain disabled because it holds port 4321.

Install dependencies in the root, server, and plugin directories as applicable. Start with:

```bash
npm start
```

Equivalent launcher command:

```bash
node scripts/launch-chrome.js
```

Quit existing Chrome instances before launching so the intended profile and flags are applied. Chrome Memory Saver is disabled for the Prometheus profile.

### Windows

W1 is verified on Windows 10/11.

- `scripts/launch-chrome.js` locates Chrome and starts the bridge and Chrome.
- `server/platform.js` locates Git Bash (`bash.exe`).
- Windows commands run through Git Bash rather than `cmd.exe` or PowerShell.
- Windows process-tree termination uses `taskkill /F /T /PID`.
- `installer/launcher.cs` is the native launcher. It uses a Windows job object for process-tree cleanup, can hide the console, writes `prometheus.log`, creates `token.txt`, and supports `--console` for debugging.
- `installer/setup.iss` and `installer/build.ps1` build the Inno Setup installer. The installer checks for Node.js, Git, and Chrome, installs to a user-selected directory (default `%LOCALAPPDATA%\Prometheus`), and provides optional shortcuts.

Install/start commands from the previous handoff:

```powershell
npm install
cd server; npm install; cd ..
cd plugins/code-intel; npm install; cd ../..
cd plugins/web-dev; npm install; cd ../..
cd plugins/mcp-filesystem; npm install; cd ../..

# Start with the native launcher
.\prometheus.exe

# Or start with the console visible
npm start

# Rebuild the Windows installer
npm run build:windows
```

The installer build, install, and uninstall flow was recorded as successful on Windows 10/11.

### First-run sequence

1. Chrome opens to `http://127.0.0.1:4321`.
2. Load `extension/` from `chrome://extensions` with Developer mode enabled.
3. Copy the bridge token from Settings → Connection (or `token.txt` on Windows).
4. Select a project folder in Forge.
5. Connect Qwen or DeepSeek from the provider control.

## 5. Runtime flow and trust boundaries

### Prompt and response flow

1. Forge builds a prompt from the workspace store and context sections.
2. Forge sends `FROM_COCKPIT` through `ws-transport.js` to `ws://127.0.0.1:4321/agent-ws?token=…`.
3. The bridge routes Forge messages to `chrome-driver.js` and extension messages to the appropriate handler.
4. The driver tracks agents by the tab ID used by Forge and sends commands to the extension.
5. `extension/background.js` opens or reuses an AI tab, attaches CDP, applies the AI-tab restrictions, and relays prompt instructions to the generated content bundle.
6. `agent-page/content-chat.js` injects the prompt using the provider adapter and trusted input helpers.
7. The extension reports response progress. A completed capture is sent back to Forge, which records and parses the complete reply.
8. When the loop is armed, Forge executes approved file operations, patches, tool calls, and commands, then sends an action report to the AI.
9. When a reply reports `STATUS: DONE` and auto-compact is enabled, the memory turn updates `PROMETHEUS.md` and terminates the loop.

A failed or partial capture is not parsed as a complete response; Forge presents the paste-reply path. Capture-loss handling exists in the extension; end-to-end capture-loss behaviour was previously marked unverified.

### Trust boundaries

- Treat every AI response as untrusted input. Validate paths, commands, tool arguments, and file names before execution.
- Forge renders Markdown through DOMPurify and uses `textContent` for ordinary event content.
- The bridge is token-protected and loopback-only. Authentication is default-deny except for the documented health, event, preflight, and static-file routes.
- Extension-origin WebSocket upgrades are checked by origin; Forge/probe clients supply the bridge token.
- AI tabs use the restricted input-oriented CDP surface. Full CDP is reserved for local development surfaces opened through the browser-control tools.
- The command allowlist and blocklist are guardrails, not a shell sandbox. Interpreters such as Node can execute code.
- UI plugins execute in the Forge environment and are trusted code; `new Function` is not a sandbox.

## 6. Forge UI, state, and prompt pipeline

### UI layout

- Left sidebar: projects, file tree, and footer controls for palette, Settings, and Tools & plugins.
- Main column: top bar, chat, composer, and bottom workspace drawer. There is no right sidebar; `#rightSidebar` is the drawer host.
- Chat actions such as approval gates, questions, dock status, needs-you, paste-reply, prompts, reports, and permission cards appear in the chat action host.
- Drawer tabs: Reply, Activity, Terminal. `Ctrl+J` toggles the drawer.
- Main shortcuts: `Ctrl+B` sidebar, `Ctrl+J` drawer, `Ctrl+K` command palette, `Ctrl+F` chat search, `Ctrl+L` focus composer, `Esc` closes modal/search/palette.

The hidden `#legacy-ui` still contains bound fields and buttons used by the current UI. Do not rename or remove those IDs without first moving their logic and checking every reference. `#providerStatusText` and `#chatActionHost` must remain in the DOM.

### Composer and loop

- The composer includes provider and template controls, Auto-loop, Paste reply, and Send.
- While a request is pending, Send becomes Stop with a timer. Stop halts the loop and requests capture cancellation.
- An empty message does nothing.
- The loop tracks request IDs and phases, applies permissions per action, and reports explicit failures. It does not treat an unknown result as success.
- On replies, actions are ordered as files, patches, syntax checks, tool calls, then commands. A reply containing `read_files` runs the reads and reports that the other actions in that reply were not executed.

### State and persistence

- `forge/js/core/store.js` uses nanostores for UI-bound workspace state.
- Large fields and chat history are stored in IndexedDB; smaller state is stored in localStorage.
- Project folder handles are stored in IndexedDB under `cockpit-fs`; the bridge is used for normal reads/writes when a project path and token are available.
- Project memory is loaded from and saved to `PROMETHEUS.md`. Memory fields are project, manifest, decisions, gotchas, and philosophy (the memory object's `state` maps to philosophy).

### Prompt context

`forge/js/context/` owns the prompt pipeline:

- `sections.js`: role, rules, output format, memory, repo map, session log, and tool sections.
- `templates.js`: `agent_start`, `agent_report`, `agent_reload`, `compact`, and `agent_intake`, plus registered templates.
- `budget.js`: token estimation, trimming, and output clipping. The recorded estimate is characters divided by 3.8.
- `index.js`: builds context, tracks what has been sent, applies the token budget, and commits prompt state after a successful send.
- `retrieval.js`: calls code-intel tools and prepares read-file/tool arguments.

A full context is sent for new/reset chats and full-context templates; otherwise changed sections may be sent as deltas. The chat state is tracked per agent.

### AI output protocol

The parser recognises `STATUS`, `SUMMARY`, `PLAN STEP`, `FILES`, `FIND/REPLACE`, `COMMANDS`, `MACHINE BLOCK`, and optional diagnostic/verification headers.

- `STATUS` values: `READY`, `NEED_INFO`, `BLOCKED`, `DONE`.
- `NEED_INFO` is for information required from the user, not for ordinary file or tool reads.
- Use a native FILES block for a new file and FIND/REPLACE for an existing file. Do not write and patch the same file in one reply.
- Use `tool_calls` when a registered tool exists; use `read_files` for reads.
- Command annotations apply to the next command only.
- Memory checkpoints contain complete replacement text for changed fields.

## 7. Chrome driver and providers

### Driver and extension

- `server/chrome-driver.js` manages agents, selected agent, request routing, and timeouts.
- Each command is tracked by `requestId` and kind; unknown or late command results are ignored.
- `extension/background.js` manages tabs, the WebSocket client, CDP attachment, message relay, capture ticks, and extension diagnostics.
- `agent-page/content-chat.js` manages the capture state machine and response completion.
- `extension/ai-bundle.js` is built from provider adapters and the generic agent-page scripts. Rebuild it with `node scripts/build-extension.js`; do not edit the generated bundle directly.

### Trusted input

Input is sent through trusted Chrome/CDP input operations: click, text insertion, key events, and clipboard paste. The send path attempts a trusted click and has an Enter fallback. Clicks are re-measured after the main thread is idle and have a bounded deadline.

### Qwen

- Qwen supports project docking.
- The Qwen send button and project docking both work in the latest user-confirmed regression test.
- Provider-specific selectors and hooks remain in `providers/qwen/`.

### DeepSeek

- DeepSeek is recorded as `projects=false` in its provider metadata.
- Its selectors depend on site class names and may change with site updates.
- Length-limit handling and the Chrome-driver flow were previously marked unverified end-to-end. Test only with a throwaway account, as the earlier DeepSeek account was suspended.

### Adding or changing a provider

Provider knowledge belongs in `providers/<id>/metadata.js`, `adapter.js`, and optional `dom-hooks.js`. The extension manifest must include the provider origin in the relevant host/content-script/web-accessible-resource matches. Generic code must not hard-code provider selectors or page behaviour.

## 8. Bridge, commands, and filesystem permissions

### Bridge routes

The recorded bridge routes include:

- `GET /health`, `/events`, `/info`, `/find`, `/tree`
- `POST /read`, `/write`, `/run`
- `POST /run/:jobId/signal`
- Plugin routes and `/api/tools` registry/execution routes
- WebSocket `/agent-ws`
- Static Forge files

### Command execution

- The bridge uses command-prefix allowlisting, dangerous-pattern blocking, and forbidden-character checks.
- Each command runs in a fresh shell process; shell working-directory changes do not persist between commands.
- Processes are bounded by a 120-second timeout and process-tree cleanup.
- Windows commands are run through Git Bash. The bridge uses Windows process-tree termination on Windows and process-group termination on POSIX.
- TUI programs are detected from output and stopped after the bounded interactive probe; their result is reported as interactive rather than an ordinary command failure.

### File access and permissions

- `/write` and `/read` are limited to the project root and user-approved additional directories.
- The server revalidates additional directories and retains path traversal, `.git`, symlink, dot-file, and size checks.
- The permission preference is stored under `prometheus-permissions` with `manual` or `auto` mode, an `additionalDirectories` list (read & write folders), and a `readDirectories` list (read-only folders, added by B3).
- Manual mode requests approval for out-of-project writes, patches, and reads; auto mode only permits configured folders and shows no consent cards. Dangerous commands remain blocked in both modes. B3 (2026-12-08, superseding the earlier refuse-only read decision): a write/patch consent remembers the folder in the write list; a read consent remembers it in the read-only list and never grants write access. Write access implies read access. Read requests send the union of read-only and write folders; write requests send only the write list. The server validates each route's list independently (no server change was needed for B3).
- Windows client-side absolute-path recognition (W2) is implemented and verified on Windows 2026-12-08; see §10. Linux smoke test pending.

## 9. Plugins and browser-control tools

### Plugin system

Plugins live under `plugins/<id>/` and can provide bridge tools/services and Forge UI code. Each plugin has its own dependency directory. Plugin manifests declare dependencies, environments, capabilities, and configuration. Tool arguments are untrusted and must be validated.

### Code intelligence

The code-intel plugin provides `repo_map`, `search_code`, `find_symbol`, `read_code`, and `check_syntax`. JavaScript syntax checking uses Node; syntax checks do not execute the target code. Secret/config paths and `.git` are excluded from code-intel reads/searches.

### MCP filesystem

The MCP filesystem plugin connects through `StdioClientTransport` and forwards its listed tools. Its `allowedDirs` configuration must contain existing absolute paths for the project directories the AI should access. The recorded version-pinning and hard-kill child-process behaviours remain unverified.

### Web-dev plugin

The web-dev plugin owns the localhost browser-control tools. Core code does not depend on this plugin. The web-dev plugin exposes the following tools:

- Browser/session: `web_cdp_probe`, `web_tabs`, `web_open`, `web_close`
- Observation: `web_console`, `web_network`, `web_layout`, `web_eval`, `web_screenshot`, `web_present`
- Interaction: `web_reload`, `web_overlay`, `web_act`, `web_wait_for`, `web_viewport`
- Server/debug/test: `web_serve`, `web_debug`, `web_debug_wait`, `web_scenario`, `web_responsive`, `web_audit`, `web_project_info`, `web_process`, `web_mock`

The browser-control plane is restricted to local development URLs. It refuses the Forge bridge port and non-local destinations. The bridge and extension enforce CDP method restrictions; the AI site tabs do not receive the unrestricted development CDP surface.

## 10. Test status

### Existing Prometheus test suites

The previous Rev42 handoff recorded these suite results:

| Suite | Recorded result | Note |
|---|---:|---|
| Bridge (`node tests/bridge.test.js`) | 33/33 | Re-run 2026-12-08 on Windows after W2 server hardening |
| Forge (`forge/tests.html`) | 50/50 | Re-run 2026-12-08 on Windows after B3 (3 new read-consent tests, on top of 6 W2 path tests) |
| Web-dev (`node plugins/web-dev/test/run.js`) | 79/79 | Recorded as verified in Rev42; Rev41 had an earlier pre-run note |

The 2026-12-07 Windows harness capability run below did not execute these three application test suites. Its browser-control check was `web_cdp_probe`.

### Windows harness capability test — 2026-12-07

**Test workspace:** `C:\Users\Picka\Desktop\test ai run`  
**Environment:** Windows (`process.platform === 'win32'`), MSYS2 UCRT64 Bash, Node v26.13.1, Asia/Beirut UTC+2 as reported by the test environment. Python was not installed; `python` invoked the Microsoft Store alias and exited 49.

The run systematically probed the environment, file operations, code tools, patching, command semantics, and browser-control chain. `HARNESS_TEST_REPORT.txt` contains the detailed evidence.

**Capability checks that passed:**

- MACHINE BLOCK tool invocation and the initial `repo_map`/system-time probes.
- Shell/OS baseline using `pwd`, `dir`, `ls -la`, and Node.
- Native file creation and subsequent `repo_map` indexing.
- `read_code` content retrieval and `search_code` matching.
- `repo_map` indexing for `.txt`, `.md`, and JavaScript files; JavaScript symbol extraction.
- `find_symbol` for function/class definitions and usages.
- `check_syntax` on the JavaScript probe module.
- `read_code` symbol mode for `selfTest`.
- FIND/REPLACE patch application using LF text.
- Node script execution and `verify` success path.
- Unicode stdout, separate process stderr on the positive path, a 2,000-character line, and pipe-based stdio (`isTTY` undefined).
- Expected exit-code handling and the tested positive `expect failure` path (nonzero exit with matching verification).
- `web_cdp_probe`: browser attach, evaluation, logging, error capture, detach, and watchdog resumption.
- Memory checkpoint creation and loading of `PROMETHEUS.md` in the subsequent session.

**Harness findings recorded by the run:**

| Finding | Result | Details |
|---|---|---|
| F-001 | Resolved by design/documentation | `cmd`, PowerShell, PowerShell cmdlets, and `py` are not in the command whitelist. Commands in this Windows harness run through MSYS2 Git Bash; the command environment is documented in `sections.js`. |
| F-002 | Resolved by design/documentation | Git Bash uses POSIX `/c/...` paths while Node reports Windows `C:\...` paths. The bridge is recorded as normalizing paths internally. |
| F-003 | Environment fact | Python is not installed in the test environment; `python` is the Microsoft Store alias. Node v26.13.1 is available and was used for scripts. |
| F-004 | Fixed and verified 2026-12-08 | STDERR now carries only the process's real stderr. Forge's hints moved to a labelled `FORGE NOTES` section. Verified with the deterministic paste-reply test below. |
| F-005 | Fixed and verified 2026-12-08 | Failed commands now report a `CHECKS` section naming each annotation's result (exit-code vs verify). Pass/fail semantics unchanged: expect-failure + verify-mismatch is still FAILED, correctly. |
| F-006 | Cause confirmed in source and removed 2026-12-08 | The old `summarizeError()` fell back to stdout when stderr was empty (`stderr || stdout`), printing stdout under STDERR. Replaced by hints-only `diagnosisHints()`. Verified: stdout appears only under STDOUT. |

**Additional observations:**

- The initial empty `repo_map` was correct because the test directory was empty at that point.
- `repo_map` indexes text and Markdown files; its `0 lines` display for those files refers to code/symbol lines, not their full text length.
- Native text writes produced LF line endings. The patch test used LF matching; CRLF-file patching was not tested.
- `get_system_time` agreed with the Node clock and reported timezone. The `Z` suffix represented UTC.
- `search_code` truncates long displayed matches with an ellipsis; the underlying file content was read separately.
- The test run showed a successful patch and positive command-verification paths; the negative-verification findings F-004/F-005 were fixed on 2026-12-08 (below).

**Uncompleted edge-case tests:**

- FIND/REPLACE against a CRLF-encoded file.
- Operator-filter behaviour for `&&`, `|`, and `>`; the current command rules prevented direct tests.
- Shell statelessness by testing `cd` persistence and the 120-second process-tree kill.

The capability test campaign is marked **DONE** in `PROMETHEUS.md` and `HARNESS_TEST_REPORT.txt`. The three edge cases above remain untested. F-004/F-005/F-006 were resolved on 2026-12-08 (next subsection).

### Verify-reporting fix — 2026-12-08

**Change:** `forge/js/agent/loop.js` only. `loopRunCommands` records `exitOk` and `ran` per result; `summarizeError` replaced by hints-only `diagnosisHints`; the command report now shows real stderr only, a `CHECKS (which annotation failed)` section on failure, and a labelled `FORGE NOTES` section for Forge's hints. Failed-command output uses the configured output-lines clipping instead of a hard 40-line tail. Circuit breaker, permissions, and pass/fail semantics unchanged.

**Verification (Windows, `C:\Users\Picka\Desktop\test ai run`):** Forge suite re-run 41/41. Deterministic paste-reply test wrote `verify_probe.js` (prints one line, exits 3) and ran three annotated commands:

1. Plain run → FAILED; `CHECKS: exit-code check [exit 0]: FAILED (got 3)`; STDERR `(empty)`.
2. `(expect failure) (verify "hello from probe")` → success; combined-label parsing confirmed.
3. `(expect failure) (verify "NOT_PRESENT_XYZ")` → FAILED; `CHECKS: exit-code PASSED (got 3)`, `verify FAILED`; STDERR `(empty)`.

"hello from probe" appeared only under STDOUT in all three (F-006 removed). The report matched the predicted output exactly.

**Not yet exercised:** the `FORGE NOTES` branch live (no hint pattern matched the probe output); a Linux re-run (the change is platform-independent).

**W2 observations from the same test:** the approval-gate display joins `root + '/' + relative`, producing mixed separators on Windows (display-only; the write succeeded). `askOutsidePermission` extracts the parent folder with `lastIndexOf("/")`, which mishandles backslash-only paths. Both were addressed in W2 (below).

### W2 — Windows client-side path validation — 2026-12-08

**Change:** new pure helper module `forge/js/core/paths.js` (`isAbsolutePath`, `normalizePath`, `stripTrailingSlash`, `isDriveRoot`, `pathInside`). Wired into `permissions.js` (addDirectory accepts drive-letter paths and refuses drive roots; isPathAllowed/getAllowedDirs are separator- and case-aware for drive paths), `safety.js` (classifyAction), `filesystem.js` (bridgeWrite/bridgeRead outside detection — Windows absolute paths are no longer silently rewritten into project-relative paths), `bridge.js` (fetchFileContent attaches allowed folders for Windows outside reads), `retrieval.js` (prepareToolArgs/readFileSpec), and `loop.js` (askOutsidePermission folder extraction; approval-card display joins with the root's native separator). Server: `validateAdditionalDirs` now checks `..` on separator-normalised text and refuses the home folder by resolved path, closing a backslash-`..` bypass found by source review (not live-exploited).

**Verification (Windows, `test ai run` workspace):** Forge suite 47/47 (6 new path tests); bridge suite 33/33 after server restart. Live: an outside write to a non-allowed folder raised the consent card; Allow & remember wrote to the real outside folder with no project nesting; Refuse produced a permission-denied report. An outside read from an allowed folder succeeded via `read_files`; an outside read from a non-allowed folder was refused by the server with a clear reason. The approval card shows clean Windows separators.

**Design notes:** out-of-project reads were refused unless the folder was pre-allowed — no consent card for reads at this point (superseded by B3 below: reads now ask in manual mode). The AI can ask the user to allow the folder (`/add-dir`). Drive-letter paths on Linux are now refused instead of silently redirected into the project (safer). POSIX case-sensitivity and boundary checks are preserved. Rare edge: POSIX filenames containing literal backslashes are separator-normalised in the write path (pre-existing behaviour).

**Pending:** Linux smoke test (50/50 Forge, 33/33 bridge, one relative write + one in-project read, one outside-read consent) on the Arch machine.

### B3 — read/write consent separation — 2026-12-08

**Decision (user chose B3):** out-of-project reads get their own consent card. A read consent grants READ access only and never grants write access. Write access still implies read (pre-B3 behaviour), so no stored-data migration was needed. This supersedes the Rev45 "refuse-only reads, no read card" decision.

**Change (client-only; the server already validates read and write folder lists per route):**
- `permissions.js`: shared `validateDirInput`; new read-only store `readDirectories` with `getReadDirs`/`addReadDir`/`removeReadDir`; `isReadAllowed` (project + read-only + write folders); `getReadAccessDirs` (union sent with read requests). Write list (`additionalDirectories`) unchanged.
- New `forge/js/ui/consent.js`: the consent card extracted from `loop.js` so the write path and read path share it without a circular import. Write/patch variant remembers the write list; read variant is labelled read-only and remembers the read-only list.
- `loop.js`: imports the shared card (write/patch behaviour unchanged).
- `bridge.js`: `loadRequestedFiles` asks a read-only consent for outside reads in manual mode only; refused reads are reported as "user refused read consent". `fetchFileContent` sends `getReadAccessDirs()`.
- `filesystem.js`: `bridgeRead` sends `getReadAccessDirs()`; `bridgeWrite` still sends the write list only.
- `sections.js`: the prompt advertises "ALLOWED OUTSIDE FOLDERS — READ AND WRITE" and "READ-ONLY OUTSIDE FOLDERS" separately (a folder in both lists shows only as read & write).
- `settings.js`: Permissions shows two lists (read & write, read-only) with Remove for each; the manual Add row is labelled read & write.

**Verification (Windows, `test ai run` workspace):** Forge suite 50/50 (3 new B3 tests: read-only consent grants read not write; write consent implies read; read-access union). Live: write-consent regression passed; an outside read raised the read-only card, Allow loaded the file, and a subsequent write to the same folder still raised a separate write card (read did not grant write); Settings lists and removes read-only folders; the prompt shows both folder categories; in auto mode an outside read is refused with no card, while manual mode asks.

**Known limitations (recorded, not fixed):** allowed folders must already exist on disk — the server refuses a non-existent allowed folder, and one stale non-existent entry blocks all outside writes until it is created or removed (this caused a false "refused" report during testing; the fix was creating the folder). Settings has no manual "add read-only folder" button (the read card adds them). Test artifacts on the Desktop: `w2-outside`, `w2-step2`, `w2-read`, `w2-auto` (safe to delete; remove their permission entries too).

## 11. Open items and planned work

The previous roadmap is retained here once, in execution order. Completed Qwen send-button and docking work is no longer listed as a blocker.

1. **F-004/F-005 — DONE (2026-12-08):** verify-failure reporting fixed in `forge/js/agent/loop.js` and verified on Windows; F-006's cause was confirmed and removed in the same change. See §10. W2 is now the next item.
2. **W2 — DONE (2026-12-08):** Windows client-side path validation implemented and verified on Windows (client checks, read path, approval-card display, server `validateAdditionalDirs` hardening). See §10. Linux smoke test pending. The GitHub updater is now the next item.
3. **GitHub updater:** implement the previously documented design using `scripts/update-check.js` and Settings integration. The design compares a GitHub release manifest and file hashes. It is not implemented.
4. **PowerShell terminal:** implement the previously documented terminal option in the workspace drawer, with shell selection and bridge integration. It is not implemented.
5. **Swarm / multi-agent mode:** continue from the recorded agent registry and provider-picker work. Multi-agent orchestration, worker prompts, and account pooling are not complete.
6. **Additional providers:** Claude, Gemini, and other providers remain future additions if needed; no implementation is recorded.

## 12. Remaining known technical notes

These are previously recorded items that have not been marked resolved by the latest run. They are not Qwen send-button or docking blockers.

- Captured replies may lose closing code fences; this was observed once. `dom-utils.js` `toMarkdown` was the recorded suspect.
- `forceComplete` can allow a stable virtualized capture to finish even if content is incomplete; watch for truncated files.
- DeepSeek selectors depend on changing class names. DeepSeek's Chrome-driver flow remains unverified end-to-end.
- Manual project changes in Qwen's New Chat UI are not detected mid-session; `/fresh` is the recorded command path.
- The MCP filesystem package version pinning and child-process cleanup after a hard kill remain unverified.
- Git auto-commit behaviour was not fully resolved in the previous review because the plugin client source was not supplied there.

## 13. Compatibility identifiers

These existing names are load-bearing for stored user data and inter-component communication. Do not mass-rename them.

**localStorage keys:**

`qwen-cockpit-settings`, `qwen-prompt-cockpit-v1`, `qwen-prompt-cockpit-global-v1`, `cockpit-plugin-<id>`, `prometheus-ui-layout`, `prometheus:landing-url:<project>`, `prometheus-theme`, `prometheus-prefs`, `prometheus-prompt-history`, `prometheus-draft:<project>`, `prometheus-drawer-h`, `prometheus-context`, `prometheus-permissions`.

**IndexedDB:**

- `cockpit-fs`, including `projectDir:<workspace>` folder handles.
- `idb-keyval` default store keys `prometheus-idb-<project>-<field>` and chat history entries with `user`, `assistant`, or `event` roles.

**Environment and runtime paths:**

- Bridge token on Linux: `~/.config/qwen-cockpit/bridge-token`.
- Chrome profile on Linux: `~/.prometheus-chrome`.
- Managed-process pidfile under `~/.config/qwen-cockpit/`.
- Environment variable: `QWEN_BRIDGE_PORT`.

**Core message contract:**

`FROM_COCKPIT` / `TO_COCKPIT`; actions include `PING`, `SELECT_TARGET`, `SEND_PROMPT`, `CANCEL_CAPTURE`, `NEW_CHAT`, `CONNECT_PROVIDER`, `CLOSE_AGENT`, `DOCK_ENSURE`, `DOCK_STATE`, `SESSION_INFO`, `SESSION_PROBE`, `RESPONSE_PROGRESS`, `RESPONSE_SCRAPED`, `RECEIVE_RESPONSE`, `TARGET_CHANGED`, `TRANSPORT_READY`, and `TRANSPORT_DOWN`, with corresponding result messages where defined.

**Globals:** `CockpitAPI`, `CockpitDOM`, `CockpitAdapters`, `window.loopState`, `window.workspaceStore`, and `__prometheusTick`. The agent ID is the tab ID in Forge-facing messages.

## 14. Tests, reloads, and debugging

### Test commands

```bash
# Bridge tests (server must be running)
node tests/bridge.test.js

# Web-dev test suite
node plugins/web-dev/test/run.js

# WebSocket end-to-end probe
node scripts/ws-probe.js
```

Open `http://127.0.0.1:4321/tests.html` for the Forge frontend tests.

### Change-to-reload map

- `forge/**`: reload Forge with `Ctrl+R`.
- `agent-page/**` or `providers/**`: rebuild `extension/ai-bundle.js` with `node scripts/build-extension.js`, then reload the extension. The launcher also rebuilds the bundle.
- `extension/background.js`, `manifest.json`, `offscreen/`, or `diagnostics/`: reload the extension.
- `server/**` and bridge-side plugin code: restart the launcher/server.
- `plugins/*/client.js`: reload Forge with `Ctrl+R`.
- `plugins/web-dev/lib/**` and `plugins/web-dev/server.js`: restart the launcher.
- After moving Forge files, run `node scripts/check-forge-imports.js`.

### Debugging rules

- Identify the runtime involved before diagnosing: Forge page, extension service worker, AI-page content script, or bridge server.
- Separate observed output from hypotheses. Use the relevant console/log source and ask for exact output before changing provider selectors.
- After changing agent-page/provider code, confirm the launcher rebuilt `extension/ai-bundle.js` and reload the extension.
- Inspect the current file before editing. Make one coherent, reversible change at a time. Do not reset or clean the repository without permission.

## 15. Revision history

- **Rev46 — 2026-12-08:** B3 read/write consent separation implemented and verified on Windows (read-only store, shared consent card, read gate + routing, prompt + Settings updates, auto-mode consistency); supersedes the Rev45 refuse-only read decision; Forge suite now 50/50; corrected the stale Rev43 header; GitHub updater next.
- **Rev47 — 2026-12-08:** corrected §3 tree against the real project tree (added `plugins/example-tool/`, `scripts/check-forge-imports.js`, `server/providers.js`, `server/package-lock.json`, root `LICENSE`/`README.md`/`package-lock.json`/`ideas.txt`; removed stale `.github/FUNDING.yml` and `installer/build.ps1`; expanded diagnostics, offscreen, themes, plugins, and providers subdirectories); brought the header (revision/date) in line with the body.
- **Rev46 — 2026-12-08:** B3 read/write consent separation implemented and verified on Windows (read-only store, shared consent card, read gate + routing, prompt + Settings updates, auto-mode consistency); supersedes the Rev45 refuse-only read decision; Forge suite now 50/50; GitHub updater next.
- **Rev45 — 2026-12-08:** W2 implemented and verified on Windows (paths.js helper; permissions/safety/filesystem/bridge/retrieval/loop wired; server validateAdditionalDirs hardening); recorded the out-of-project read refuse-only design decision; Forge suite now 47/47; GitHub updater next.
- **Rev44 — 2026-12-08:** F-004/F-005 fixed and verified on Windows; F-006 cause confirmed in source and removed; recorded the deterministic verify-reporting test and W2 display/path observations; W2 is next.
- **Rev43 — 2026-12-07:** consolidated the handoff; corrected the revision date; recorded the Windows harness capability test; recorded Qwen send-button and docking as working; removed the obsolete Qwen blockers and duplicate issue/review/next-session sections.
- **Rev42 — 2026-12-07:** documented Windows W1 launcher, Git Bash execution, native launcher, and installer. The previous file incorrectly showed a 2024 date and listed Qwen send/dock as blockers; both are superseded by the latest user regression confirmation.
- **Rev41 — 2026-11-28:** recorded the Chrome-only architecture, web-dev/core reliability changes, permissions, and existing implementation details.

---

**End of handoff.**
