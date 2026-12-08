# PROMETHEUS — ENGINEERING HANDOFF

**Revision:** 48  
**Last updated:** 2026-12-08  
**Status:** Active development  
**Repository:** `qwen-manual-Harness`

This file is the current project handoff. Source files and observed test output are authoritative. Mark unverified claims explicitly. Rev48 records the implemented GitHub updater (stages A and B), the live Windows self-update verification, the `build.ps1` replacement audit, and the corrected repository tree. It also fixes the stale Rev46 header (the body already contained Rev47) and the duplicate Rev46 history entry.

---

## 1. Project overview

Prometheus is a local-first agentic development environment that connects browser-based AI chat interfaces (currently Qwen and DeepSeek) to a selected project's files, commands, and browser-based development tools. The AI supplies the reasoning; Prometheus supplies the Forge workbench, browser connection, bounded file access, command execution, verification, and feedback loop.

**Architecture:**

- **Forge:** web UI served locally by the bridge at `http://127.0.0.1:4321`.
- **Bridge:** Node.js/Fastify server for Forge, file operations, command execution, plugin loading, WebSocket communication, and the GitHub update checker.
- **Chrome MV3 extension:** connects the bridge to AI tabs and performs browser input and response capture.
- **Agent-page scripts:** generic scripts injected into AI pages.
- **Provider adapters:** provider-specific selectors and behaviour in `providers/<id>/`.
- **Plugins:** code intelligence, filesystem MCP integration, Git auto-commit UI integration, and web development/browser tools.
- **Updater:** bridge-side release check + verify/stage (`server/update-check.js`), apply-on-launch (`scripts/apply-update.js`), release packaging (`scripts/make-release.js`), Forge UI (`forge/js/ui/updater.js`).

Prometheus is a general workbench. It is not installed inside the project being edited; the user selects a project directory.

**Permanent decisions:**

- Use real Chrome and the MV3 extension. Electron was removed; do not reintroduce it.
- Keep provider-specific facts in `providers/<id>/`. Generic Forge, bridge, and agent-page code must not contain provider-specific selectors or behaviour.
- Keep plugin-specific tool knowledge inside the relevant plugin. Core code must not depend on the web-dev plugin.
- The bridge stays bound to loopback. AI output is untrusted and must be validated before execution.
- The project uses the dual PolyForm license (Noncommercial OR Small Business).
- Updater: the GitHub token lives bridge-side only; updates apply at launch, never under the running server; a dev git checkout requires an explicit override.

## 2. Current status

| Area | Current status |
|---|---|
| Windows port W1 | Verified: Windows launcher, Git Bash command execution, process-tree cleanup, token handling, and installer flow |
| Qwen send button | Working; user confirmed in the latest regression test |
| Qwen project docking | Working; user confirmed in the latest regression test |
| Windows harness capability test | Complete; detailed results are in `HARNESS_TEST_REPORT.txt` |
| Browser-control self-test | `web_cdp_probe` passed in the Windows test run |
| Harness findings F-004/F-005/F-006 | Fixed and verified 2026-12-08 on Windows; see §10 |
| Windows client-side path validation W2 | Verified 2026-12-08 on Windows; Linux smoke test pending |
| B3 read/write consent separation | Verified 2026-12-08 on Windows; see §10 |
| GitHub updater stage A (check/notify/config) | Implemented and user-verified 2026-12-08 on Windows |
| GitHub updater stage B (bundle/verify/stage/apply) | Implemented and user-verified 2026-12-08: live self-update to v1.0.1 succeeded and the app ran; see §10 |
| Updater "Later" dismissal fix | Applied; manual-check card re-appearance observed indirectly; the 4-step dismissal regression was not explicitly re-reported |
| Updater stale-cache fix (`refreshCached`) | Delivered 2026-12-08; **application and verification not confirmed** |
| `build.ps1` → `build-windows.js` audit | Structurally verified + staging simulation; a fresh `npm run build:windows` run was **not reported** |
| PowerShell terminal | Planned; not implemented — **next roadmap item** |
| Multi-agent/swarm mode | Planned; not implemented |

The Windows harness capability test campaign being complete does not mean Prometheus development is complete.

## 3. Repository structure

The tree below is the current project tree as supplied on 2026-12-08 (post-updater). Generated and runtime files are identified separately beneath it.

```
qwen-manual-Harness/
├── agent-page/
│   ├── content-chat.js
│   ├── dock-manager.js
│   └── dom-utils.js
├── docs/
│   ├── HANDOFF.md
│   └── STRUCTURE.md
├── extension/
│   ├── diagnostics/
│   │   ├── diag-probe.js
│   │   ├── diag-worker.js
│   │   ├── diagnostics.css
│   │   ├── diagnostics.html
│   │   └── diagnostics.js
│   ├── offscreen/
│   │   ├── offscreen.html
│   │   └── offscreen.js
│   ├── ai-bundle.js
│   ├── background.js
│   └── manifest.json
├── forge/
│   ├── css/
│   │   ├── codex.css
│   │   ├── panels.css
│   │   └── style.css
│   ├── js/
│   │   ├── agent/
│   │   │   ├── bridge.js
│   │   │   ├── loop.js
│   │   │   ├── transport.js
│   │   │   └── ws-transport.js
│   │   ├── context/
│   │   │   ├── budget.js
│   │   │   ├── chat-state.js
│   │   │   ├── index.js
│   │   │   ├── log.js
│   │   │   ├── retrieval.js
│   │   │   ├── sections.js
│   │   │   ├── settings.js
│   │   │   └── templates.js
│   │   ├── core/
│   │   │   ├── filesystem.js
│   │   │   ├── parser.js
│   │   │   ├── paths.js
│   │   │   ├── permissions.js
│   │   │   ├── prometheus-md.js
│   │   │   ├── prompts.js
│   │   │   ├── safety.js
│   │   │   ├── state.js
│   │   │   └── store.js
│   │   ├── ui/
│   │   │   ├── chat-search.js
│   │   │   ├── composer.js
│   │   │   ├── consent.js
│   │   │   ├── context-meter.js
│   │   │   ├── dom.js
│   │   │   ├── drawer.js
│   │   │   ├── palette.js
│   │   │   ├── prefs.js
│   │   │   ├── settings.js
│   │   │   ├── tools-modal.js
│   │   │   └── updater.js
│   │   └── main.js
│   ├── themes/
│   │   ├── _template/
│   │   │   └── theme.js
│   │   ├── aurora/
│   │   │   ├── theme.css
│   │   │   └── theme.js
│   │   ├── ember/
│   │   │   ├── theme.css
│   │   │   └── theme.js
│   │   ├── light/
│   │   │   ├── theme.css
│   │   │   └── theme.js
│   │   ├── midnight/
│   │   │   ├── theme.css
│   │   │   └── theme.js
│   │   ├── nord/
│   │   │   ├── theme.css
│   │   │   └── theme.js
│   │   ├── sakura/
│   │   │   ├── theme.css
│   │   │   └── theme.js
│   │   ├── terminal/
│   │   │   ├── theme.css
│   │   │   └── theme.js
│   │   ├── _kit.js
│   │   └── index.js
│   ├── index.html
│   └── tests.html
├── installer/
│   ├── launcher.cs
│   └── setup.iss
├── plugins/
│   ├── code-intel/
│   │   ├── lib/
│   │   │   ├── checkers.js
│   │   │   ├── languages.js
│   │   │   ├── project.js
│   │   │   ├── symbols.js
│   │   │   ├── tools.js
│   │   │   └── walk.js
│   │   ├── plugin.json
│   │   └── server.js
│   ├── example-tool/
│   │   ├── plugin.json
│   │   └── server.js
│   ├── git-auto-commit/
│   │   ├── client.js
│   │   └── plugin.json
│   ├── mcp-filesystem/
│   │   ├── package-lock.json
│   │   ├── package.json
│   │   ├── plugin.json
│   │   └── server.js
│   └── web-dev/
│       ├── lib/
│       │   ├── audit.js
│       │   ├── auto-reload.js
│       │   ├── debug.js
│       │   ├── layout.js
│       │   ├── mock.js
│       │   ├── overlay.js
│       │   ├── page.js
│       │   ├── process.js
│       │   ├── project-info.js
│       │   ├── serve.js
│       │   ├── shots.js
│       │   ├── state.js
│       │   └── tools.js
│       ├── test/
│       │   └── run.js
│       ├── fixture.html
│       ├── fixture.js
│       ├── plugin.json
│       └── server.js
├── providers/
│   ├── deepseek/
│   │   ├── adapter.js
│   │   ├── dom-hooks.js
│   │   └── metadata.js
│   └── qwen/
│       ├── adapter.js
│       ├── dom-hooks.js
│       └── metadata.js
├── scripts/
│   ├── apply-update.js
│   ├── build-extension.js
│   ├── build-windows.js
│   ├── check-forge-imports.js
│   ├── install-deps.js
│   ├── launch-chrome.js
│   ├── make-release.js
│   └── ws-probe.js
├── server/
│   ├── browser-control.js
│   ├── chrome-driver.js
│   ├── package-lock.json
│   ├── package.json
│   ├── platform.js
│   ├── plugin-loader.js
│   ├── plugin-registry.js
│   ├── processes.js
│   ├── providers.js
│   ├── server.js
│   └── update-check.js
├── tests/
│   └── bridge.test.js
├── Funding.yml
├── ideas.txt
├── LICENSE
├── package-lock.json
├── package.json
└── README.md
```

**New since Rev47:** `forge/js/ui/updater.js`, `scripts/apply-update.js`, `scripts/make-release.js`, `server/update-check.js`, and root `Funding.yml`. Each theme directory carries `theme.css` + `theme.js`; `_template/` carries `theme.js` only. `installer/` contains only `launcher.cs` and `setup.iss` (the old `build.ps1` is gone; `scripts/build-windows.js` replaces it).

**Generated / runtime files (not source modules, may be absent from a clean listing):** `extension/ai-bundle.js` (generated by `scripts/build-extension.js`; do not edit directly), `node_modules/` at root/server/plugins, `installer/stage/` and `installer/dist/` (build output), `prometheus.exe` / `prometheus.log` / `token.txt` (Windows launcher artifacts, present only when built/run), and `<appRoot>/.prometheus-release.json` (written after the first applied update; a dotfile, so it does not appear in the supplied tree).

**Test workspaces:**

- The 2026-12-07 harness capability run used a *separate* workspace, `C:\Users\Picka\Desktop\test ai run`, which began empty and gained `HARNESS_TEST_REPORT.txt`, `PROMETHEUS.md`, `harness_probe.js`, `harness_math.js`. That run did not edit application source.
- The 2026-12-08 updater self-update test ran against the **application checkout itself** at `C:\Users\Picka\Desktop\myHarness\qwen-manual-Harness` (the updater only ever touches the app folder, never a user project). After the verified apply, that checkout's `package.json` reads **1.0.1** (stamped by the bundle).

## 4. Platform support and running the project

### Linux

The recorded development environment is Arch Linux, KDE Plasma, and Wayland, using real Google Chrome with a dedicated `~/.prometheus-chrome` profile. The old `qwen-bridge` user systemd unit must remain disabled because it holds port 4321.

Install dependencies in the root, server, and plugin directories as applicable (or `npm run deps`, which runs `scripts/install-deps.js`). Start with:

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

- `scripts/launch-chrome.js` locates Chrome and starts the bridge and Chrome. **Step 0 applies any staged, hash-verified update before the bundle rebuild and bridge start** (updater stage B).
- `server/platform.js` locates Git Bash (`bash.exe`).
- Windows commands run through Git Bash rather than `cmd.exe` or PowerShell.
- Windows process-tree termination uses `taskkill /F /T /PID`.
- `installer/launcher.cs` is the native launcher. It runs `node scripts\launch-chrome.js`, uses a Windows kill-on-close job object for process-tree cleanup, can hide the console, writes `prometheus.log`, creates `token.txt`, and supports `--console` for debugging. It resolves the app dir as `<exe>\prometheus\` (installed) or `<exe>\` (clone).
- **`installer/setup.iss` + `scripts/build-windows.js`** build the Inno Setup installer (the old `installer/build.ps1` was removed). `build-windows.js` compiles `launcher.cs` with csc, stages the app tree (excluding `node_modules`, `.git`, `stage`, `dist`, `.vscode`, `prometheus.exe`, `token.txt`, `prometheus.log`, `ai-bundle.js`, `.prometheus-release.json`), and compiles `install.exe`. The installer checks for Node.js, Git, and Chrome, installs to a user-selected directory (default `%LOCALAPPDATA%\Prometheus`), and provides optional shortcuts. `AppVer` now comes from `package.json` via ISCC `/DAppVer=` (guarded by `#ifndef` in `setup.iss`).

Install/start commands:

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

The installer build, install, and uninstall flow was recorded as successful on Windows 10/11. A fresh `npm run build:windows` run after the replacement was **not reported** this session (see §10 audit).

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
- **Updater:** release metadata and the update bundle are untrusted. Every file is SHA-256-verified at prepare time and again at apply time; paths pass `safeRel()`; the GitHub asset digest is pinned when present. The GitHub token is stored bridge-side only, never returned to Forge (only `hasToken`), never in localStorage or prompt context. All `/update/*` routes are token-protected. The updater never touches a user project folder.

## 6. Forge UI, state, and prompt pipeline

### UI layout

- Left sidebar: projects, file tree, and footer controls for palette, Settings, and Tools & plugins.
- Main column: top bar, chat, composer, and bottom workspace drawer. There is no right sidebar; `#rightSidebar` is the drawer host.
- Chat actions such as approval gates, questions, dock status, needs-you, paste-reply, prompts, reports, permission cards, and **update cards (update-available / update-consent / update-staged)** appear in the chat action host.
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

## 8. Bridge, commands, filesystem permissions, and updater

### Bridge routes

The recorded bridge routes include:

- `GET /health`, `/events`, `/info`, `/find`, `/tree`
- `POST /read`, `/write`, `/run`
- `POST /run/:jobId/signal`
- Plugin routes and `/api/tools` registry/execution routes
- **Updater:** `GET /update/status`; `POST /update/config`, `/update/check`, `/update/prepare`, `/update/quit`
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
- Manual mode requests approval for out-of-project writes, patches, and reads; auto mode only permits configured folders and shows no consent cards. Dangerous commands remain blocked in both modes. B3 (2026-12-08): a write/patch consent remembers the folder in the write list; a read consent remembers it in the read-only list and never grants write access. Write access implies read access. Read requests send the union of read-only and write folders; write requests send only the write list. The server validates each route's list independently.
- Windows client-side absolute-path recognition (W2) is implemented and verified on Windows 2026-12-08; see §10. Linux smoke test pending.

### GitHub updater (implemented 2026-12-08)

**Config (bridge-side):** `~/.config/qwen-cockpit/update-config.json` holds `{ repo, token, autoCheck, lastCheck }`. Default repo `70David70/qwen-manual-Harness`, editable in Settings → Updates (accepts `owner/repo` or a full GitHub URL). The optional GitHub token is a fine-grained PAT (this repo only, **Contents: Read**) needed only while the repo is private; it is never returned to Forge (status exposes `hasToken` only), never logged, never in localStorage or prompts. The config folder is already refused as an additional directory, so AI reads cannot reach it.

**Check (stage A):** `GET /repos/{owner}/{repo}/releases/latest`; a 404 is disambiguated by a repo probe (private/no-token vs no-releases). The tag is compared (semver, optional `v` and prerelease) against the root `package.json` version. The automatic check rides the `bridge-authenticated` event and is throttled to once per hour; the manual "Check now" always hits GitHub live. Result fields include `isGitCheckout` and `hasBundle`.

**Card:** "View release" is always offered. "Update now…" appears only when the release carries an asset named `prometheus-update-*.json` (`hasBundle`). GitHub's auto-added `Source code (zip)/(tar.gz)` archives are ignored (they are not in the API `assets` array and would not match the name filter). **"Later" suppresses only the automatic card for that version; a manual check always re-shows the card** (dismissal fix, 2026-12-08).

**Prepare (stage B):** re-checks live; refuses a git checkout with 409 unless `allowGitOverride` is set; downloads the asset via its API URL with `Accept: application/octet-stream` (+ token for private repos); pins GitHub's asset `digest` when present (older assets are `null`); validates the bundle (`format: 1`, version matches tag, `safeRel` paths, caps 25 MB bundle / 2 MB file / 4000 files); verifies every file's SHA-256; stages to `update-stage/<version>/files/` + `manifest.json`; computes deletions from the previous `.prometheus-release.json`; writes `pending.json` keyed by `realpath(appRoot)`.

**Apply (`scripts/apply-update.js`, launch-chrome step 0):** runs only if `pending.appRoot` matches this root; re-verifies every staged hash; re-checks the git guard; backs up overwritten/deleted files to `update-backup/<from>-<timestamp>/` (3 newest kept); swaps files; applies deletions; writes `.prometheus-release.json`; runs `install-deps.js` only if a `package.json`/lock hash actually changed; writes `update-result.json`; rolls back on swap failure; startup continues with old/rolled-back files on any failure. Nothing runs while the server is live.

**Quit:** `POST /update/quit` exits cleanly so the launcher closes the tree; the user restarts and the staged update applies before startup. Forge surfaces `lastApply` (toast) and `pending` (staged card) on the next authenticated connection.

**Packaging (`scripts/make-release.js`):** walks the repo with the build-windows exclusions plus dot-entries, stamps the release version into the bundle's copy of `package.json`, stores each file as utf8 (or base64 for non-UTF-8 bytes) with its SHA-256, and writes `installer/dist/prometheus-update-v<version>.json`. `--version X.Y.Z` overrides the stamp for testing. Attach that one file to a GitHub release tagged `v<version>`.

**Verified live 2026-12-08 on Windows; see §10.** Linux and several edge paths remain untested.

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

| Suite | Last verified result | Note |
|---|---:|---|
| Bridge (`node tests/bridge.test.js`) | 33/33 | Verified 2026-12-08 after W2. **7 updater tests added (expected 40/40); re-run not reported.** |
| Forge (`forge/tests.html`) | 50/50 | Verified 2026-12-08 after B3. Updater UI changes added no new Forge tests; re-run after updater not reported. |
| Web-dev (`node plugins/web-dev/test/run.js`) | 79/79 | Recorded as verified in Rev42. |

The 2026-12-07 Windows harness capability run did not execute these three application suites. Its browser-control check was `web_cdp_probe`.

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
| F-001 | Resolved by design/documentation | `cmd`, PowerShell, PowerShell cmdlets, and `py` are not in the command whitelist. Commands run through MSYS2 Git Bash; the command environment is documented in `sections.js`. |
| F-002 | Resolved by design/documentation | Git Bash uses POSIX `/c/...` paths while Node reports Windows `C:\...` paths. The bridge normalizes paths internally. |
| F-003 | Environment fact | Python is not installed; `python` is the Microsoft Store alias. Node v26.13.1 was used for scripts. |
| F-004 | Fixed and verified 2026-12-08 | STDERR carries only the process's real stderr. Forge's hints moved to a labelled `FORGE NOTES` section. |
| F-005 | Fixed and verified 2026-12-08 | Failed commands report a `CHECKS` section naming each annotation's result. Pass/fail semantics unchanged. |
| F-006 | Cause confirmed and removed 2026-12-08 | The old `summarizeError()` fell back to stdout when stderr was empty. Replaced by hints-only `diagnosisHints()`. |

**Additional observations:**

- The initial empty `repo_map` was correct because the test directory was empty at that point.
- `repo_map` indexes text and Markdown files; its `0 lines` display refers to code/symbol lines, not full text length.
- Native text writes produced LF line endings. CRLF-file patching was not tested.
- `get_system_time` agreed with the Node clock and reported timezone; the `Z` suffix represented UTC.
- `search_code` truncates long displayed matches with an ellipsis.

**Uncompleted edge-case tests:**

- FIND/REPLACE against a CRLF-encoded file.
- Operator-filter behaviour for `&&`, `|`, and `>`; the current command rules prevented direct tests.
- Shell statelessness by testing `cd` persistence and the 120-second process-tree kill.

The capability test campaign is marked **DONE** in `PROMETHEUS.md` and `HARNESS_TEST_REPORT.txt`. The three edge cases above remain untested.

### Verify-reporting fix — 2026-12-08

**Change:** `forge/js/agent/loop.js` only. `loopRunCommands` records `exitOk` and `ran` per result; `summarizeError` replaced by hints-only `diagnosisHints`; the command report shows real stderr only, a `CHECKS (which annotation failed)` section on failure, and a labelled `FORGE NOTES` section. Failed-command output uses the configured output-lines clipping. Circuit breaker, permissions, and pass/fail semantics unchanged.

**Verification (Windows, `test ai run`):** Forge suite re-run 41/41. Deterministic paste-reply test wrote `verify_probe.js` (prints one line, exits 3) and ran three annotated commands:

1. Plain run → FAILED; `CHECKS: exit-code check [exit 0]: FAILED (got 3)`; STDERR `(empty)`.
2. `(expect failure) (verify "hello from probe")` → success; combined-label parsing confirmed.
3. `(expect failure) (verify "NOT_PRESENT_XYZ")` → FAILED; `CHECKS: exit-code PASSED (got 3)`, `verify FAILED`; STDERR `(empty)`.

"hello from probe" appeared only under STDOUT in all three (F-006 removed).

**Not yet exercised:** the `FORGE NOTES` branch live; a Linux re-run (platform-independent change).

### W2 — Windows client-side path validation — 2026-12-08

**Change:** new pure helper module `forge/js/core/paths.js` (`isAbsolutePath`, `normalizePath`, `stripTrailingSlash`, `isDriveRoot`, `pathInside`). Wired into `permissions.js`, `safety.js`, `filesystem.js`, `bridge.js`, `retrieval.js`, and `loop.js`. Server: `validateAdditionalDirs` checks `..` on separator-normalised text and refuses the home folder by resolved path, closing a backslash-`..` bypass found by source review (not live-exploited).

**Verification (Windows, `test ai run`):** Forge suite 47/47 (6 new path tests); bridge suite 33/33 after server restart. Live: outside write consent (Allow & remember wrote to the real outside folder; Refuse produced a permission-denied report); outside read from an allowed folder succeeded; outside read from a non-allowed folder was refused with a clear reason; approval card shows clean Windows separators.

**Design notes:** out-of-project reads were refuse-only at this point (superseded by B3). Drive-letter paths on Linux are refused instead of silently redirected. POSIX case-sensitivity and boundary checks preserved.

**Pending:** Linux smoke test (50/50 Forge, 33/33 bridge, one relative write + one in-project read, one outside-read consent) on the Arch machine.

### B3 — read/write consent separation — 2026-12-08

**Decision:** out-of-project reads get their own consent card granting READ only; write access still implies read. Supersedes the Rev45 refuse-only read decision.

**Change (client-only):** `permissions.js` read-only store (`getReadDirs`/`addReadDir`/`removeReadDir`, `isReadAllowed`, `getReadAccessDirs`); new `forge/js/ui/consent.js` shared card; `loop.js` imports it; `bridge.js` asks read-only consent for outside reads in manual mode and sends `getReadAccessDirs()`; `filesystem.js` `bridgeRead` sends the read union, `bridgeWrite` the write list; `sections.js` advertises the two folder categories; `settings.js` shows two lists.

**Verification (Windows, `test ai run`):** Forge suite 50/50 (3 new B3 tests). Live: write-consent regression passed; outside read raised the read-only card, Allow loaded the file, a subsequent write to the same folder still raised a separate write card; Settings lists/removes read-only folders; prompt shows both categories; auto mode refuses outside reads with no card.

**Known limitations (recorded, not fixed):** allowed folders must already exist on disk; one stale non-existent entry blocks all outside writes until created or removed. Settings has no manual "add read-only folder" button. Desktop test artifacts `w2-outside`, `w2-step2`, `w2-read`, `w2-auto` are safe to delete (remove their permission entries too).

### GitHub updater — 2026-12-08

**Stage A (check/notify/config):** implemented and **user-verified** ("everything works, A is verified"). Settings → Updates section, repo + optional bridge-side token, automatic check on open, manual "Check now", update-available chat card.

**Stage B (bundle/verify/stage/apply):** implemented and **user-verified end-to-end** ("it updated and ran successfully"). Live self-update on Windows at `C:\Users\Picka\Desktop\myHarness\qwen-manual-Harness`:

- `node scripts/make-release.js --version 1.0.1` produced `installer/dist/prometheus-update-v1.0.1.json` — **141 files, 1,451,580 raw bytes, 1,553,719-byte JSON**.
- The bundle was attached to the GitHub **v1.0.1** release (the only uploaded asset; GitHub's auto source archives are ignored by the updater).
- Flow exercised: Check now → "Update now…" → consent → Download & verify → staged card → Quit → restart → apply-on-launch → app ran.
- Because the bundle was built from the then-current source, the only real content change was the stamped `package.json` (1.0.0 → 1.0.1); `install-deps.js` ran because that hash changed. A backup was kept.
- **User-confirmed; the exact `prometheus.log` excerpt (`[update] applied v1.0.1 …`) was not pasted.** Post-update sanity items (`.prometheus-release.json` present, backup folder present, "Later" fix survived the overwrite) were requested but **not directly confirmed**.

**"Later" dismissal bug + fix:** "Later" stored `prometheus-update-dismissed=<version>`, and `showUpdateCard` refused that version even on a manual check. Fixed: `showUpdateCard(result, { force: true })` from the manual "Check now" path bypasses the dismissal and re-shows the card at the top; the automatic path keeps the dismissal. Card re-appearance on manual check was observed indirectly; the full 4-step regression was not explicitly re-reported.

**`hasBundle` gate (explained, not a bug):** "Update now…" only appears when the GitHub release itself carries a `prometheus-update-*.json` asset. A locally built bundle that has not been attached does not enable the button.

**Predicted stale-cache issue (`refreshCached`):** a cached check result stores `current`/`newer` as of check time; after a self-update, a throttled auto-check within the hour could report "update available" for the version just installed. A fix (re-derive cached results against the on-disk version in `/update/status` and the throttled branch) was **delivered 2026-12-08; application and verification not confirmed.**

**Updater items still untested / unverified:**

- Bridge suite re-run (expected 40/40) and Forge suite re-run (50/50) after the updater + dismissal fix.
- Negative path: tampered bundle → "Hash mismatch in bundle" refusal.
- Second-update deletion path (needs a v1.0.2 that drops a file; the first update deletes nothing).
- Rollback and `depsFailed` branches.
- Git-checkout override consent path (depends whether the app folder has `.git`).
- Linux end-to-end (W2 smoke + updater).
- `refreshCached` fix confirmation.

### `build.ps1` → `build-windows.js` replacement audit — 2026-12-08

**Verdict: no functional break found.** Verified against every consumer of the build output plus a staging simulation (104 files staged from the recorded tree; all exclusions correct):

- `setup.iss` `[Files]` (`stage\prometheus.exe`, `stage\app\*`) matches the script's output layout; `OutputDir=dist` matches the post-ISCC check.
- `launcher.cs` resolves `<exe>\prometheus\scripts\launch-chrome.js`; the staged tree satisfies it.
- `setup.iss` postinstall `node scripts\install-deps.js` is staged and handles root/server/plugins.
- Exclusions: no `stage/` recursion, no `node_modules` at any depth, no `.git`/`.vscode`, no generated exe/log/token/ai-bundle. `ai-bundle.js` is excluded because the launcher rebuilds it at start.
- `package.json` wires `"build:windows": "node scripts/build-windows.js"`. csc.exe (.NET Framework 4.x) ships with Windows 10/11.

**Findings:**

| ID | Finding | Disposition |
|---|---|---|
| A1 | `setup.iss` header still named `installer/build.ps1` | **Fixed** (comment now names `scripts/build-windows.js`) |
| A2 | Handoff §4 still named `installer/build.ps1` | **Fixed in Rev48**; README grep for `build.ps1` still **unverified** |
| A3 | `setup.iss` hardcoded `AppVer "1.0.0"` (drift risk vs `package.json`) | **Fixed**: ISCC `/DAppVer=` from `package.json`, `#ifndef` guard |
| A4 | Inno silent `--install` upgrade overwrites but never deletes removed files | Recorded: an installed copy may still contain an old `installer/build.ps1`; updater manifest-deletions address this for bundle updates |
| A5 | Silent refresh flashes a console (`SW_SHOW`) during `install-deps.js` | Cosmetic; not touched |

**Empirical confirmation pending:** a fresh `npm run build:windows` run was not reported. The recorded W1 installer success is the only observed evidence and is not explicit about whether it used the replacement.

## 11. Open items and planned work

Roadmap in execution order:

1. **F-004/F-005 — DONE (2026-12-08):** verify-failure reporting fixed and verified on Windows; F-006 removed in the same change. See §10.
2. **W2 — DONE (2026-12-08):** Windows client-side path validation implemented and verified. Linux smoke test pending.
3. **GitHub updater — DONE (2026-12-08):** stages A and B implemented and user-verified on Windows (live self-update to v1.0.1). See §8/§10. **Pending follow-ups:** confirm the `refreshCached` fix; re-run bridge (40/40) and Forge (50/50) suites; negative hash test; second-update deletion test; rollback/depsFailed paths; git-override path; Linux end-to-end; fresh `npm run build:windows`.
4. **PowerShell terminal — NEXT:** implement the previously documented terminal option in the workspace drawer, with shell selection and bridge integration. Not implemented. Files needed: `forge/js/ui/drawer.js`, `server/platform.js`, terminal-related parts of `server/processes.js`.
5. **Swarm / multi-agent mode:** continue from the recorded agent registry and provider-picker work. Multi-agent orchestration, worker prompts, and account pooling are not complete.
6. **Additional providers:** Claude, Gemini, and others remain future additions if needed; no implementation is recorded.

## 12. Remaining known technical notes

Previously recorded items not marked resolved:

- Captured replies may lose closing code fences; observed once. `dom-utils.js` `toMarkdown` was the recorded suspect.
- `forceComplete` can allow a stable virtualized capture to finish even if content is incomplete; watch for truncated files.
- DeepSeek selectors depend on changing class names. DeepSeek's Chrome-driver flow remains unverified end-to-end.
- Manual project changes in Qwen's New Chat UI are not detected mid-session; `/fresh` is the recorded command path.
- The MCP filesystem package version pinning and child-process cleanup after a hard kill remain unverified.
- Git auto-commit behaviour was not fully resolved in the previous review because the plugin client source was not supplied there.

Updater operational notes (new):

- **The bundle is a snapshot of the tree at `make-release` time.** Any edit made after that command is replaced by the bundle on update (a backup is kept). Workflow: finish edits → bump `package.json` → `make-release` → tag + attach → update. For a dev checkout, `git pull` is usually better; the updater is primarily for installed copies.
- Updates apply only via the normal launcher start; `npm run server` alone never applies a staged update.
- The first update deletes nothing; deletions only ever come from the previous `.prometheus-release.json` manifest, filtered by `safeRel()`. User-created files, dotfiles, and anything outside the app folder are never deleted.
- A private repo needs a fine-grained PAT (Contents: Read); GitHub returns 404 for unauthenticated private resources.
- The automatic check is throttled to once per hour; "Later" suppresses only the automatic card for that version.
- The GitHub asset `digest` is optional (assets uploaded before the feature have `null`).
- An Inno silent upgrade leaves orphan files (e.g. an old `installer/build.ps1` in an installed copy).
- `README.md` may still reference `build.ps1` — grep it; **unverified**.
- The app checkout is now at `package.json` 1.0.1 (stamped by the test self-update). The GitHub v1.0.1 release is a test artifact built from identical source; the next real release should bump to 1.0.2.

## 13. Compatibility identifiers

These existing names are load-bearing for stored user data and inter-component communication. Do not mass-rename them.

**localStorage keys:**

`qwen-cockpit-settings`, `qwen-prompt-cockpit-v1`, `qwen-prompt-cockpit-global-v1`, `cockpit-plugin-<id>`, `prometheus-ui-layout`, `prometheus:landing-url:<project>`, `prometheus-theme`, `prometheus-prefs`, `prometheus-prompt-history`, `prometheus-draft:<project>`, `prometheus-drawer-h`, `prometheus-context`, `prometheus-permissions`, **`prometheus-update-dismissed`**, **`prometheus-update-apply-seen`**.

**IndexedDB:**

- `cockpit-fs`, including `projectDir:<workspace>` folder handles.
- `idb-keyval` default store keys `prometheus-idb-<project>-<field>` and chat history entries with `user`, `assistant`, or `event` roles.

**Environment and runtime paths:**

- Bridge token: `~/.config/qwen-cockpit/bridge-token`.
- Chrome profile on Linux: `~/.prometheus-chrome`.
- Managed-process pidfile under `~/.config/qwen-cockpit/`.
- Environment variable: `QWEN_BRIDGE_PORT`.
- **Updater:** `~/.config/qwen-cockpit/update-config.json` (holds the GitHub PAT — same protection class as `bridge-token`), `update-stage/`, `update-backup/` (3 newest kept), `update-result.json`, and `<appRoot>/.prometheus-release.json`.

**Core message contract:**

`FROM_COCKPIT` / `TO_COCKPIT`; actions include `PING`, `SELECT_TARGET`, `SEND_PROMPT`, `CANCEL_CAPTURE`, `NEW_CHAT`, `CONNECT_PROVIDER`, `CLOSE_AGENT`, `DOCK_ENSURE`, `DOCK_STATE`, `SESSION_INFO`, `SESSION_PROBE`, `RESPONSE_PROGRESS`, `RESPONSE_SCRAPED`, `RECEIVE_RESPONSE`, `TARGET_CHANGED`, `TRANSPORT_READY`, and `TRANSPORT_DOWN`, with corresponding result messages where defined.

**Globals:** `CockpitAPI`, `CockpitDOM`, `CockpitAdapters`, `window.loopState`, `window.workspaceStore`, and `__prometheusTick`. The agent ID is the tab ID in Forge-facing messages.

## 14. Tests, reloads, and debugging

### Test commands

```bash
# Bridge tests (server must be running). Now includes 7 updater-route tests
# (no GitHub calls; restores the user's updater config afterwards).
node tests/bridge.test.js

# Web-dev test suite
node plugins/web-dev/test/run.js

# WebSocket end-to-end probe
node scripts/ws-probe.js

# Build an update bundle (then attach it to a GitHub release tagged v<version>)
node scripts/make-release.js
node scripts/make-release.js --version 1.0.1   # testing override
```

Open `http://127.0.0.1:4321/tests.html` for the Forge frontend tests.

### Change-to-reload map

- `forge/**` (including `forge/js/ui/updater.js`): reload Forge with `Ctrl+R`.
- `agent-page/**` or `providers/**`: rebuild `extension/ai-bundle.js` with `node scripts/build-extension.js`, then reload the extension. The launcher also rebuilds the bundle.
- `extension/background.js`, `manifest.json`, `offscreen/`, or `diagnostics/`: reload the extension.
- `server/**` (including `server/update-check.js`) and bridge-side plugin code: restart the launcher/server.
- `scripts/apply-update.js`: restart the launcher (it runs at launch step 0).
- `scripts/make-release.js`: standalone; no reload.
- `plugins/*/client.js`: reload Forge with `Ctrl+R`.
- `plugins/web-dev/lib/**` and `plugins/web-dev/server.js`: restart the launcher.
- After moving Forge files, run `node scripts/check-forge-imports.js`.

### Debugging rules

- Identify the runtime involved before diagnosing: Forge page, extension service worker, AI-page content script, or bridge server.
- Separate observed output from hypotheses. Use the relevant console/log source and ask for exact output before changing provider selectors.
- After changing agent-page/provider code, confirm the launcher rebuilt `extension/ai-bundle.js` and reload the extension.
- Inspect the current file before editing. Make one coherent, reversible change at a time. Do not reset or clean the repository without permission.
- For updater issues, check `prometheus.log` for `[update]` / `[update-check]` lines and `~/.config/qwen-cockpit/update-result.json`; a manual "Check now" bypasses the hourly throttle.

## 15. Revision history

- **Rev48 — 2026-12-08:** GitHub updater implemented and user-verified on Windows (stage A check/notify/config; stage B bundle/verify/stage/apply-on-launch; live self-update to v1.0.1). Added `server/update-check.js`, `forge/js/ui/updater.js`, `scripts/make-release.js`, `scripts/apply-update.js`; new `/update/*` routes, localStorage keys, and runtime paths. Recorded the "Later" dismissal fix, the `hasBundle` gate, the delivered-but-unconfirmed `refreshCached` fix, and the `build.ps1`→`build-windows.js` audit (A1/A3 fixed, A2 corrected here). Updated §3 to the supplied tree (added updater files + root `Funding.yml`; expanded theme dirs). Fixed the stale Rev46 header and the duplicate Rev46 entry. PowerShell terminal is next.
- **Rev47 — 2026-12-08:** corrected §3 tree against the real project tree (added `plugins/example-tool/`, `scripts/check-forge-imports.js`, `server/providers.js`, `server/package-lock.json`, root `LICENSE`/`README.md`/`package-lock.json`/`ideas.txt`; removed stale `.github/FUNDING.yml` and `installer/build.ps1`; expanded diagnostics, offscreen, themes, plugins, and providers subdirectories).
- **Rev46 — 2026-12-08:** B3 read/write consent separation implemented and verified on Windows (read-only store, shared consent card, read gate + routing, prompt + Settings updates, auto-mode consistency); superseded the Rev45 refuse-only read decision; Forge suite 50/50.
- **Rev45 — 2026-12-08:** W2 implemented and verified on Windows (paths.js helper; permissions/safety/filesystem/bridge/retrieval/loop wired; server validateAdditionalDirs hardening); recorded the out-of-project read refuse-only design decision; Forge suite 47/47.
- **Rev44 — 2026-12-08:** F-004/F-005 fixed and verified on Windows; F-006 cause confirmed and removed; recorded the deterministic verify-reporting test and W2 display/path observations.
- **Rev43 — 2026-12-07:** consolidated the handoff; recorded the Windows harness capability test; recorded Qwen send-button and docking as working; removed obsolete Qwen blockers and duplicate sections.
- **Rev42 — 2026-12-07:** documented Windows W1 launcher, Git Bash execution, native launcher, and installer.
- **Rev41 — 2026-11-28:** recorded the Chrome-only architecture, web-dev/core reliability changes, permissions, and existing implementation details.

---

**End of handoff.**