# Prometheus — Implementation Documentation

This document is a practical implementation reference for Prometheus. **Forge** is the frontend directory/UI; Prometheus is the product name. Some internal names remain Qwen/Cockpit for compatibility. The current source code is authoritative when it disagrees with this document.

## Scope and confidence notes

This version merges the detailed earlier documentation with the newer modular architecture and Phase 9 behavior described in the latest session notes and source excerpts. It is not a claim that every file in the live Git checkout was re-audited during this documentation pass. Statements about the latest fixes are marked as reported when only the session summary supports them. Where the report-context flow is concerned, keep the verification open until the actual prompt is inspected.

## 1. Current architecture and repository

```text
qwen-manual-Harness/
├── bridge-server/bridge.js
├── extension/
│   ├── adapters.js
│   ├── background.js
│   ├── content-chat.js
│   ├── content-cockpit.js
│   └── manifest.json
├── forge/
│   ├── index.html
│   ├── css/style.css
│   └── js/
│       ├── bridge.js
│       ├── dom.js
│       ├── filesystem.js
│       ├── loop.js
│       ├── main.js
│       ├── parser.js
│       ├── prompts.js
│       └── state.js
├── plugins/git-auto-commit.js
├── README.md
├── DOCUMENTATION.md
└── masterHandOff.txt
```

### Runtime flow

```text
Forge (web page)
  ├─ native ES modules -> state, prompts, parser, filesystem, bridge, loop
  ├─ fetch + X-Bridge-Token -> bridge-server/bridge.js
  │                              ├─ project tree/read/find/info
  │                              ├─ validated command execution
  │                              └─ Forge static assets and plugin source
  └─ window.postMessage -> extension/content-cockpit.js
                              -> chrome.runtime messaging
                              -> extension/background.js
                              -> extension/content-chat.js + adapters.js
                              -> supported AI web chat tab
```

Prometheus does not call a model API directly. The extension injects prompt text into the active/suitable supported chat UI and captures a rendered assistant response. Provider DOM changes may break the adapter selectors; verify each provider separately.

### Frontend module responsibilities

- **`forge/index.html`** — DOM/UI structure and stylesheet/module entry points.
- **`forge/js/main.js`** — app initialization, event wiring, integration between modules, extension transport hooks, and reported `window.CockpitAPI` v2 setup.
- **`forge/js/dom.js`** — DOM lookups and UI conveniences such as toast/status updates, text sizing, clipboard/download helpers, and related presentation helpers.
- **`forge/js/state.js`** — workspace defaults, browser persistence, current-workspace state, save/load, project switching, migration, and reset behavior.
- **`forge/js/prompts.js`** — context construction, built-in template definitions, mandatory agent output format, prompt building, and template list handling.
- **`forge/js/parser.js`** — named response sections, code blocks, filename inference, FIND/REPLACE patches, `# COMMAND:` labels and metadata, `agent-state` JSON, and requested file lists.
- **`forge/js/bridge.js`** — client-side HTTP calls to the Node bridge, including health, settings, command, path-search, tree, and file-read flows.
- **`forge/js/filesystem.js`** — IndexedDB directory-handle storage, File System Access API operations, safe relative path handling, file writes, reads, and patch application.
- **`forge/js/loop.js`** — Phase 8 state machine/actions/approval/report/retry behavior plus Phase 9 expected-exit-code, output-verification, and diagnosis logic.

The latest session reported that the import/export audit was clean, the dependency graph had no circular imports, and the missing `saveGlobal` import in `main.js` was fixed. Rerun import/export and browser smoke checks after future changes; a previous audit does not guarantee the current working tree is still correct.

The bridge intentionally remains a single file during this stage. Do not start another frontend refactor without a concrete bug or design reason.

## 2. Serving the UI

### Live Server

Confirmed development command:

```bash
cd forge
ls -l index.html css/style.css
live-server .
```

The server root is `forge/`, so `href="css/style.css"` resolves correctly. The earlier unstyled-page issue was reported fixed with this workflow. If styling fails again, use DevTools Network to inspect the stylesheet request URL and HTTP status. Do not blindly edit a correct relative URL to compensate for a server-root mismatch.

### Bridge-hosted UI

The intended bridge-hosted URL is `http://127.0.0.1:4321/`. The latest development summary reports that the bridge-hosted workflow was tested, but it must be retested after source changes. To use the configured systemd user unit:

```bash
systemctl --user restart qwen-bridge
systemctl --user status qwen-bridge
```

For a direct run, stop the service first to avoid a port conflict, then run from the repository root:

```bash
node bridge-server/bridge.js
```

The default port is `4321`; `QWEN_BRIDGE_PORT` can override it. The supplied bridge is designed to bind to `127.0.0.1`.

### Token and protected-route verification

Token path in the supplied implementation:

```bash
cat ~/.config/qwen-cockpit/bridge-token
```

The Forge Test Bridge button has checked `GET /health`. That endpoint is intentionally open. A successful health result does **not** establish that the `X-Bridge-Token` is accepted. Use **Load Project Tree** or another token-protected endpoint for a separate check.

Live Server and bridge-hosted serving are distinct run modes. A UI that loads through one does not prove that the other mode is correctly served or that the extension permits its origin.

## 3. Workspace UI and persistence

The UI contains the following functional areas, based on the supplied UI and prior implementation notes:

- **Context & memory:** durable PROJECT, DECISIONS, GOTCHAS, FILE MANIFEST fields, plus current TASK, CONSTRAINTS, CURRENT CODE, SESSION LOG, and error/report context.
- **Workspace/project toolbar:** switch/add/delete, save, starter data, JSON export/import, and clear-all operations.
- **Prompt builder:** select a template, review generated prompt text, copy it, or send it through the extension.
- **Response/action dashboard:** provide or receive a response, parse its contents, inspect proposed files/patches/commands, and run applicable actions.
- **Loop runner:** Auto-Loop, emergency stop, Auto-parse, Auto-execute, Require approval, Auto-report, and maximum retries.
- **Project awareness:** load a bounded tree and AI-requested existing file contents.
- **Report builder:** describe prior writes/patches/commands and return their outcomes to the AI.
- **Plugin panel:** display loaded plugins and their logs.

### Compatibility-sensitive storage names

Preserve these until a deliberate migration is implemented and tested:

| Identifier | Purpose described in supplied code/notes |
|---|---|
| `qwen-prompt-cockpit-global-v1` | Global/multi-workspace browser storage key |
| `qwen-prompt-cockpit-v1` | Older single-workspace migration source |
| `qwen-cockpit-settings` | Bridge URL/token settings |
| `cockpit-plugin-` | Prefix for plugin-specific settings |
| IndexedDB `cockpit-fs` | Database for file-system directory handles |
| Object store `handles`, key `projectDir` | Directory-handle persistence location |
| `window.CockpitAPI` | Plugin API name, reported version `2.0.0` |
| `qwen-bridge` | systemd user service name in the setup notes |
| `~/.config/qwen-cockpit/bridge-token` | Bridge token path |

The browser File System Access API directory handle and bridge working directory are separate settings. Set both to the same project root unless the workflow intentionally needs different roots. Permissions for the saved handle may need to be granted again after reload.

## 4. Prompt templates and output contract

Built-in template IDs listed in the earlier implementation snapshot:

- `agent_start` — start/continue an agentic task.
- `agent_report` — report the previous action outcomes and continue.
- `agent_intake` — bootstrap/interview for durable project memory.
- `universal` — general task.
- `feature` — feature implementation.
- `bug` — bug fix.
- `review` — hostile code review.
- `re_function` — reverse-engineering/function analysis.

Names/default labels should be checked in the current `prompts.js` before changing or deleting templates. Plugins can register additional templates.

The required output contract has included these parts:

1. `STATUS`
2. `SUMMARY`
3. assumptions/unverified items
4. one `PLAN STEP`
5. `FILES`
6. exact `FIND`/`REPLACE` patches when editing existing files
7. `COMMANDS`
8. `MANUAL ACTIONS`
9. `VERIFICATION`
10. an `agent-state` JSON block

The machine-readable block can contain `status`, `next_action`, `files`, `commands`, `questions`, `expected_verification`, and `read_files`; bootstrap/intake mode may include a `memory` object containing PROJECT/DECISIONS/GOTCHAS/MANIFEST. Exact accepted fields are determined by the current parser and prompt template, not by this list alone.

The operational contract emphasizes one small, verifiable step at a time, no invented API names or paths, exact patches, explicit verification, and clear distinction between known facts and assumptions.

### Rule 12: automated testing

Phase 9 Step 4 added a testing convention to the required agent output format in `prompts.js`: for non-trivial logic, the AI should create a small automated test script, run it, and make the test exit with `0` on success and non-zero on failure. Where practical, the command can also advertise a known success string using `(verify "...")`.

This is a prompt convention, not a universal enforcement mechanism. The test file, command, exit code, and output still need review.

## 5. Response parser

`parseAgentResponse()` has been described as extracting:

- named text sections such as STATUS, SUMMARY, assumptions, plan step, manual actions, verification, and questions;
- fenced code blocks and inferred filenames;
- shell commands and blocks headed by `# COMMAND:`;
- `patch`/`diff` blocks and FIND/REPLACE sections;
- an `agent-state` JSON block;
- requested file names from machine-state `read_files` or a READ FILES section.

Filename inference may use a first-line `FILE`, `PATH`, or `FILENAME` label, a path-like first line, or a language-extension fallback. The parser has also included handling for some scraper artifacts such as a language label followed by line numbers.

`renderChecklist()` (name from the earlier monolithic snapshot; re-check current module exports before relying on it) presents parsed actions. File and patch handlers use the selected browser directory; command handlers call the bridge. A bootstrap `memory` object may update the long-term memory fields.

The parser is heuristic, text/regex-based logic rather than a schema validator. Human review is required for malformed, ambiguous, or unexpected output.

## 6. Command metadata and Phase 9 Steps 1–3

The parser reads metadata from `# COMMAND:` labels before removing the label from the actual command text. Command records in the current reported implementation include `text`, `expect`, and `verify`.

### Expected exit codes — Step 1

```bash
# COMMAND: Confirm the pattern is absent (expect 1)
grep -q "forbidden-pattern" test-file.txt
```

- Numeric expectation, e.g. `(expect 1)`, requires that exact exit code.
- `(expect success)` means exit code `0`.
- `(expect failure)` accepts a non-zero exit code and is represented internally as `-1` according to the session notes.
- If no metadata exists, the behavior should be confirmed against current `loop.js`; do not assume all omitted expectations share the same fallback without inspecting it.

This feature allows deliberate tests of failure paths. It should not cause every non-zero command to be treated as success. Compare actual and expected codes.

### Output-substring verification — Step 3

```bash
# COMMAND: Run verification (verify "ALL TESTS PASSED")
node test.js
```

The reported loop concatenates stdout and stderr, checks case-insensitively for the requested substring, and marks the action as failed if the substring is absent—even when the exit code matched its expected value.

If using both metadata tags, the documented order is:

```bash
# COMMAND: Run tests (expect 0) (verify "ALL TESTS PASSED")
node test.js
```

Use success text that the test script actually prints. Metadata belongs to the parser label; it is not part of the shell command.

### Parsing limitations

The command parser splits command blocks line-by-line and is not a complete Bash parser. Do not assume arbitrary multiline loops, heredocs, nested shell syntax, or multiline quoted strings will be handled faithfully. Keep generated commands simple. Do not weaken the bridge command filters merely to accommodate parsing limitations.

## 7. File operations and project awareness

### Browser filesystem

- Where supported, writes and patches use the File System Access API.
- The selected directory handle is stored in IndexedDB and may need its access permission restored after page reload.
- Relative paths are normalized; empty paths and traversal with `..` are intended to be rejected. Intermediate folders may be created for writes.
- A patch reads the current file and replaces the first exact match of the FIND text. A CRLF normalization fallback handles common line-ending mismatches.
- Batch writes ask before overwriting existing files.
- If folder writing is not supported, generated files can be offered as downloads. This fallback does not provide equivalent automatic patching behavior.

These details came from supplied source/documentation excerpts; inspect `filesystem.js` before changing path or patch behavior.

### Bridge-backed tree and reads

- The UI requests `GET /tree?cwd=...&depth=3` for a bounded tree and stores its display/context in FILE MANIFEST.
- The bridge tree helper has been described as hiding dot entries and common generated/cache folders, sorting directories before files, enforcing depth/entry bounds, and marking truncation.
- The bridge accepts a configured absolute existing `cwd`, with empty `cwd` resolving to the bridge process's cwd in the supplied code.
- `/read` receives a project-relative file path and a working-root context. The supplied code/documentation describes rejecting paths that escape the root, dot/hidden components, non-regular files, and files larger than 500 KB.
- When the AI supplies `read_files`, Forge requests each item, inserts successful contents or per-file errors into CURRENT CODE, and prepares a report that the files were supplied.

The browser-selected directory and the bridge working directory are not the same permission mechanism and should be kept aligned for predictable writes/reads/commands.

## 8. Phase 8 loop behavior

The loop exists in the current modular architecture; do not rebuild it from scratch. Defaults in the earlier source snapshot/latest notes were Auto-parse on, Auto-execute on, Require approval on, Auto-report on, and maximum retries `2`. Check the current UI/default values before altering them.

### Response/action flow

1. The extension relays a completed AI response to Forge.
2. When Auto-Loop and Auto-parse are enabled, Forge parses the response and renders an action checklist.
3. `DONE` stops the loop. `BLOCKED` stops for manual intervention. `NEED_INFO` intentionally leaves the loop armed while the user answers the AI's question.
4. If the response requests existing files, Forge reads them through the bridge; Auto-report may return those contents as the next AI turn.
5. If no executable files, patches, or commands remain, the loop stops for manual review rather than inventing work.
6. If Auto-execute and approval are enabled, an approval gate displays action counts and waits for user choice. If approval is disabled, execution can begin automatically while the loop remains enabled.
7. The runner processes eligible file writes, patches, and commands sequentially. Command requests still pass through bridge-side validation.
8. The runner collects outcomes. If Auto-report is enabled, it builds `agent_report`, appends context to the session log, and sends the report to the AI tab.

The exact order and handling of manual actions should be confirmed in the current `loop.js` and `main.js` when making changes.

### Retry/circuit-breaker behavior

- Failed actions are recorded for the report.
- `summarizeError()` has been added to classify common failures: missing command, missing file/path (`ENOENT`), syntax/compile error, permission denied, timeout, missing module, and assertion/test failure.
- Large log context is limited to the last 40 lines before sending diagnosis context to the AI.
- Failure reports use a `DIAGNOSIS REQUIRED`-style prefix and instruct the AI to find the root cause rather than repeat the same failed action blindly. File-write and FIND/REPLACE failures may include targeted hints.
- The loop tracks consecutive failures and a last error signature. The reported rule stops on a repeated non-empty signature or when `consecutiveFailures > maxRetries`.
- With max retries `2`, the `>` rule can allow two counted failures before the third consecutive failure triggers the retry-limit stop; a repeated signature may stop sooner. Verify the exact ordering in `loop.js` if changing semantics.
- Success resets failure state; explicit STOP disarms the loop.
- Retry counters are described as in-memory state, not durable queued-job history. A page refresh may reset the current loop state.

### Retry-setting regression fix

A prior bug used `parseInt(value) || 2`, which converts a valid numeric zero to the fallback value `2`. The latest session reports that `main.js` now uses a `Number.isNaN` check, defaulting only when parsing fails, so `0` is preserved. Keep this behavior and test zero explicitly after changing the handler.

### Manual parse integration

The latest session reports a fix to the manual **Parse response** path: when the loop is enabled and auto-parse is checked, parsing now feeds the auto-loop pipeline. Re-test this path rather than assuming it stays fixed.

### Interpret status carefully

`DONE` is based on parsed AI-provided status, not independent proof the change works. Run the stated verification and inspect files/output before treating a step as complete.

## 9. Critical open check: report prompt state synchronization

The latest session caught a missing `ACTIONS PERFORMED / OUTPUT` section in an AI report prompt. The source excerpt provided for `buildAndSendReport()` had this ordering:

1. Write new report text to DOM fields such as `errorLog`, `sessionLog`, and the selected `template` (`agent_report`).
2. Call `buildPrompt()` and assign its result to `promptOut`.
3. Call `scheduleSave()` afterward.
4. Use `promptOut` for the extension send call.

The supplied `prompts.js`/earlier monolithic prompt builder obtains its input using `getCurrentState()`. The prior state implementation's `scheduleSave()` calls `updateCurrentStateFromUI()` and then persists state. **If the current modular files still have this same ordering and state synchronization only happens in `scheduleSave()`, the prompt may be built from stale state.**

Do not mark this issue resolved simply because the action report is visible in a text area. Verify the actual prompt sent to the AI.

### Required verification/fix sequence

1. Inspect the current `forge/js/loop.js`, `forge/js/state.js`, and `forge/js/prompts.js`.
2. Trace exactly how DOM values become the object returned by `getCurrentState()` and whether `buildPrompt()` reads those synchronized values.
3. Generate or intercept a report prompt with a unique recent action-output marker, e.g. `REPORT_SYNC_SENTINEL_2026_10_15`.
4. Confirm the final `promptOut`/outgoing extension message contains that exact marker under the report/action-output context, and also confirm the prior/stale marker is not being used instead.
5. If stale, synchronize UI state before `buildPrompt()` (or use another explicit, tested data path) rather than simply moving persistence calls without understanding side effects.
6. Retest manual report sending and automatic loop report sending, because both use the shared report builder.
7. Update this document, README, and handoff only after the fix and test outcome are known. Until then, mark the check unresolved.

## 10. Bridge v3 — `bridge-server/bridge.js`

The bridge uses Node.js built-ins and is intended to bind to `127.0.0.1`. Its default port is `4321`; `QWEN_BRIDGE_PORT` can override it. The supplied implementation creates or reuses a token at `~/.config/qwen-cockpit/bridge-token`; earlier source notes describe a 16-byte random token displayed as 32 hexadecimal characters, a token file with mode `0600`, and a parent directory created with restrictive permissions. Treat service logs that print the token as sensitive. Verify these details against the current bridge before changing token handling.

### Endpoints and token order

| Route | Function | Auth in supplied implementation |
|---|---|---|
| `GET /` and static file requests | Serve static Forge files | No token; handled before the token gate |
| `GET /health` | Health check, bridge version, cwd, token-required indicator | No token |
| `GET /plugins` | List plugin `.js` files | No token in supplied route order |
| `GET /plugin/:name.js` | Return plugin source | No token in supplied route order |
| `GET /info` | Report environment/cwd/home/platform/port | Token required |
| `GET /find?name=...` | Bounded folder-name search | Token required |
| `GET /tree?cwd=...&depth=...` | Return a bounded tree | Token required |
| `POST /read` | Read a file under the working root | Token required |
| `POST /run` | Validate and execute a command | Token required |

The important point is the order of route handling: do not describe the API as though every route other than `/health` is token-protected. Confirm route order in the current file before security-related edits.

### Token and HTTP behavior

- Protected routes are described as using the `X-Bridge-Token` request header.
- The server adds permissive CORS headers in the supplied source. CORS is not authentication.
- Static files and plugin listing/source are not protected by the bridge token in the supplied implementation.

### Command validation and execution

The supplied implementation has been described as applying a sequence of guardrails to `/run`: check dangerous patterns, reject a set of shell control/redirection/substitution characters, split pipe-delimited commands and validate segments against `ALLOWED_PREFIXES`, validate the working directory, then invoke a child process with a shell and timeout. Output is collected with bounded stdout/stderr sizes (about 200 KB each in the earlier notes).

The allowlist was described as including common language/build tools, Git operations, Godot, file/directory utilities, and various inspection/reverse-engineering tools (such as `objdump`, `readelf`, `strings`, `xxd`, `binwalk`, `rabin2`/`radare2`, and tracing utilities). Exact contents may change; inspect `ALLOWED_PREFIXES` in the live source rather than relying on this list.

The blocklist has been described as including common privilege-escalation, destructive disk/filesystem, power/account/firewall/raw-device/system-file, and fork-bomb patterns. The previous snapshot also specially allowed `./` local executables with a basic traversal check. These are filters, not a general shell grammar and not a hardened sandbox. Do not claim they make arbitrary model-generated commands safe.

### Path and resource bounds

Earlier source notes describe these limits:

- `validateCwd()` uses the bridge process's current directory when the requested cwd is empty; otherwise it expects an absolute existing directory.
- `/tree` caps requested depth at `6`, with an overall entry limit and a returned truncation indicator.
- `/read` is constrained to the validated root and rejects traversal, hidden/dot path components, non-regular files, and files greater than `500 KB`.
- `/find` searches beneath the home directory by default and has depth/result/time limits while skipping selected hidden/cache/tool directories.
- Static file path-boundary handling should be reviewed separately; do not expose the bridge beyond loopback on the strength of these notes.

These are descriptions from the supplied bridge/documentation snapshot, not a replacement for reviewing the current source.

## 11. Browser extension transport

Manifest V3 code is under `extension/`.

- **`manifest.json`** declares extension permissions/hosts, background service worker, and separate content-script groups for AI websites and the Forge page. The supplied patterns include Qwen (`qwen.ai`, `qwenlm.ai`), Claude, ChatGPT, and localhost/127.0.0.1 origins; review the manifest for the exact current patterns.
- **`adapters.js`** provides provider-specific selectors/behavior for input fields, send controls, generation/stop indicators, and assistant-message containers.
- **`content-chat.js`** injects prompt text into a supported site's chat input, attempts to trigger send, watches generated content until stable, and converts captured content to text/Markdown/code blocks for the parser.
- **`background.js`** routes messages through the extension service worker and coordinates finding a suitable AI tab and passing send/response events. Earlier source notes refer to messages such as `PING`, `PROMPT_READY`, and `RESPONSE_SCRAPED`; inspect the current transport code before relying on exact names or payload shapes.
- **`content-cockpit.js`** bridges Forge's `window.postMessage` messages to `chrome.runtime` and relays transport/readiness/response messages back to the page.

The site adapters are vulnerable to changes in provider DOM. Test prompt injection and response capture per site. Don't claim every supported site works simply because the extension reports attached.

The supplied manifest's `http://127.0.0.1/*` match pattern is intended to cover that host across ports, but verify the active host and permissions in the browser. Remove legacy file-origin access only after all intended HTTP workflows are tested. Update visible extension naming to Prometheus without changing the internal transport contract accidentally.

## 12. Plugin loader and `window.CockpitAPI`

The frontend exposes `window.CockpitAPI`, reported version `2.0.0`. The legacy name is currently retained for compatibility.

The supplied API has been described as supporting:

- **Events:** `promptBuilt`, `commandExecuted`, `responseParsed`, `fileWritten`, `patchApplied`, `pluginLoaded`, and `projectSwitched`.
- **Actions/helpers:** command execution, file reads, DOM field get/set, toast notifications, and plugin logging.
- **Registration:** plugin metadata/on-load callbacks and extra prompt templates through `registerPlugin()` / `registerTemplate()`.
- **Settings:** per-plugin settings access; `getSettings()` redacts the token value in its returned bridge settings.

The earlier loader fetched names from `/plugins`, fetched each `/plugin/:name.js`, and evaluated plugin source with `new Function('CockpitAPI', '$', code)`. The documented helpers include `runCommand(cmd, opts)`, `readFile(path, cwd)`, `getField(id)`, `setField(id, value)`, and `toast(message)`, plus plugin/template registration, logging, and plugin settings. Events include `promptBuilt`, `commandExecuted`, `responseParsed`, `fileWritten`, `patchApplied`, `pluginLoaded`, and `projectSwitched`. This executes trusted plugin code in the Forge page's JavaScript context; it is not a secure sandbox. Token redaction in a settings object does not make plugins safe against malicious code.

`plugins/git-auto-commit.js` exists in the supplied tree and has been described as a Git snapshot example reacting to file writes/patches. Its source was not fully represented in the available source excerpts. Before relying on it, inspect current behavior, event filters, debounce, Git identity assumptions, error handling, and whether it commits automatically.

## 13. Regression and smoke-test checklist

Perform tests in a disposable repository first. Record actual output and don't mark a test complete based solely on source presence.

### Frontend and persistence

- [ ] Open Forge through the intended server; confirm CSS and modules load with no console/import errors.
- [ ] Build a prompt and confirm the expected template/context are included.
- [ ] Change workspace values, reload, and confirm intended persistence.
- [ ] Export/import a JSON backup if that workflow is still used.
- [ ] Test project/workspace switching, add/delete, and clear operations cautiously; preserve a backup.

### Bridge and filesystem

- [ ] Check `GET /health`.
- [ ] Separately verify at least one protected route such as `GET /tree` with the token.
- [ ] Confirm the browser-selected folder and bridge command cwd point to the expected project.
- [ ] Test reading a small known file.
- [ ] Test writing a new harmless file in the disposable project.
- [ ] Test an exact FIND/REPLACE patch on a throwaway file, including a failure when FIND text is absent.
- [ ] Test one harmless allowed command and confirm stdout/stderr/exit code return.
- [ ] Verify blocked commands remain blocked; never relax security to get a test to pass.

### Extension transport and parser

- [ ] Confirm transport readiness on the actual Forge origin.
- [ ] Send a harmless prompt to each provider intended to be supported.
- [ ] Verify that captured response text is complete enough for parser use.
- [ ] Parse a response containing one file, one patch, one command, and `agent-state` metadata.
- [ ] Test a malformed/missing `agent-state` block; parser failure should not corrupt saved workspace state.

### Loop and Phase 9 behavior

- [ ] Test with Require approval enabled.
- [ ] Verify `DONE`, `BLOCKED`, and `NEED_INFO` behavior.
- [ ] Test `(expect 0)`, an expected non-zero code, and `(expect failure)`.
- [ ] Test `(verify "SENTINEL")` where output contains the sentinel and where it does not.
- [ ] Test max retries `0` to ensure it remains `0` after editing the control.
- [ ] Confirm a repeated identical error triggers the documented circuit breaker behavior.
- [ ] Confirm manual Parse can feed the active loop where configured.
- [ ] **Must-do:** verify the latest action-output marker is in the actual `agent_report` prompt sent through the extension.
- [ ] Confirm the emergency STOP halts subsequent automation.

## 14. Next milestone: Phase 9 Step 5 — session/account state and cooldowns

Do not begin by building a large account manager in a single patch. Start by inspecting current integration points in `extension/adapters.js`, `extension/background.js`, `extension/content-chat.js`, `extension/content-cockpit.js`, and transport hooks in `forge/js/main.js`.

Propose a minimal design with explicit states and tests. Possible state categories include ready, busy/generating, cooldown/rate-limited, authentication-expired, provider-unavailable, and manually disabled. Keep provider-specific details behind adapters; don't duplicate DOM logic in a generic pool manager.

The first increment should preserve current one-session behavior when pooling is disabled or no pool is configured. Prefer, in order: detect a cooldown/error reliably, surface it in the UI/log, wait until the provider permits another request, and only select another legitimately available session where the provider's rules allow that behavior. Never equate a cooldown bypass with permission to ignore a provider's account or rate-limit restrictions.

The pool design should answer these questions before implementation:

1. What is the identity of a session in the local UI without exposing credentials unnecessarily?
2. Which observable UI signals distinguish rate limits, login expiry, transient errors, and a response still generating?
3. Which states/cooldown deadlines should persist across reloads, and where?
4. What happens when all configured sessions are unavailable?
5. How does selection report its choice and reason for debugging?
6. How is provider-specific detection tested without live calls, where possible?
7. How does disabling pooling guarantee a regression-safe single-session path?

Keep account/session handling separate from the command runner and file system. Don't store session passwords or browser cookies in Prometheus. Treat browser-login state as managed by the browser/provider and use explicit user setup.

## 15. Compatibility, known limitations, and future work

- Preserve historical persistence keys, API names, database identifiers, service name, and token path unless a migration is planned and tested.
- Keep `bridge-server/bridge.js` monolithic in this phase unless a concrete need arises.
- Native ES modules are the current frontend architecture; a package manager/bundler is not required.
- The bridge's checks do not make it a safe sandbox for arbitrary hostile shell commands.
- The plugin system does not sandbox plugins.
- Parser heuristics and provider DOM selectors can break as responses/sites change.
- The report prompt state-synchronization issue remains open until the actual outgoing prompt passes the sentinel test.

Future milestone after Phase 9 Step 5: **Phase 10 — cross-platform context reload and state portability**. Consider command sandboxing separately; do not claim it exists until implemented and tested.