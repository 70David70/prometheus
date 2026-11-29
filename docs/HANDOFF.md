# PROMETHEUS — ENGINEERING HANDOFF (rev 40, 2026-11-29)

Purpose: a new AI session reads this plus the pasted source and continues where the last one stopped. The source files and observed test results are authoritative; where this file disagrees, trust the source and fix this file. Mark anything unverified as UNVERIFIED.

Reading order: §2 rules, §3 working agreement, §4 layout, then the section for the area you touch (§6 Forge, §7 prompts, §8 Chrome driver, §9 bridge, §11 web-dev, §12 permissions). §16 = open issues, §17 = next steps.

Status: Chrome-only. Real Chrome + an MV3 extension drives the AI pages; a local Node server serves Forge and executes tools. Run everything: `node scripts/launch-chrome.js` (alias `npm start`). Diagnostics dashboard: extension toolbar icon. License: dual PolyForm (Noncommercial OR Small Business).
Test status: bridge 33/33, forge/tests.html 41/41, web-dev suite 79/79 (last run rev 39). Rev 40 fixes (§18) are NOT yet covered by tests.

---------------------------------------------------------------------------
## 1. Product idea

The user has free AI chat websites and no paid API. Prometheus turns them into an agent: plan → act → observe → correct → repeat. The AI supplies reasoning; Prometheus supplies memory, structured requests/responses, bounded file access, command execution, verification and a way to feed results back. It is a general tool, never installed inside a target project; Forge is the workbench, projects are directories the user selects.

---------------------------------------------------------------------------
## 2. Engineering rules (non-negotiable)

A. Reliability before features. Define expected behaviour, failure behaviour, regression test. A feature is not done because the happy path worked once.
B. Small, evidence-driven changes. Inspect the current file before editing; never patch from memory; one coherent change at a time; never reset/clean the repo without permission.
C. Interfaces, not special cases. Provider facts (URLs, selectors, class names, behaviour) live only in `providers/<id>/`. Generic code (`server/`, `agent-page/`, `forge/`) must not name a provider. Core must not name a plugin (grep in §11.1).
D. Explicit state and failure. Never infer success from an empty error field, a visible composer, or an AI-provided DONE. Unknown status must not read as success. A negative test must assert WHY it failed or it can pass against a tool that does not exist.
E. Safe defaults. Keep command/path checks restrictive; do not weaken validation so the AI can use blocked syntax; `new Function` plugin loading is not a sandbox; server stays on loopback.
F. Diagnose before coding (hard UI/extension/provider bugs): name the runtime first (Forge page, service worker, AI-page content script, server); separate evidence from interpretation; list hypotheses; smallest diagnostic; change one mechanism; no speculative fallbacks; diagnostics need node/time limits and cycle guards.
G. Verify claims about unseen code. Before deleting, grep users across forge/, server/, agent-page/, extension/, providers/, plugins/ (exclude `extension/ai-bundle.js`, generated). A review once called `D.realClick` dead; a provider hook used it.
H. License: source-available, dual PolyForm. Do not copy GPL/AGPL code, do not suggest MIT/Apache, keep sole copyright (README says contributors agree the author may relicense), do not mention money in the README. Sponsor button comes from `.github/FUNDING.yml` (exact case-sensitive path; a stray root `Funding.yml` should be deleted).

---------------------------------------------------------------------------
## 3. Working agreement, environment, permanent decisions

- The user is an absolute beginner. Plain language, one small step at a time, exact instructions. Code changes are given as FIND [exact existing code] / REPLACE WITH [new code] (FIND + delete for removals); new files in full. State which file and whether it needs Ctrl+R in Forge, an extension reload, a bundle rebuild or a launcher restart. Ask for the current file before editing it. Mark unverified claims. Do not shorten this handoff carelessly; remove only genuine repetition.
- The user wants a clear UI with no lost functionality and dislikes redundant controls/status text. Remove rather than hide, unless code still writes into the element (§6.2).
- Environment: Arch Linux, KDE Plasma, Wayland. Real `google-chrome-stable` with a dedicated `--user-data-dir=~/.prometheus-chrome`. The old systemd unit `qwen-bridge` must stay disabled (it holds port 4321).
- The user does not intend to watch AI tabs. No UI may assume an AI tab is visible; no focus stealing or "look here" prompts. Passive indicators are fine. (Dev-surface windows from `web_open` ARE meant to be watched.)
- Chrome-only was deliberate (Electron's fingerprint is a bot-detection risk). Do not go back to Electron. Do not add stealth (curved mouse paths, jitter) without evidence of an actual block.
- The dock guard only tracks dock state reported during a DOCK_SETUP. Do not add polling/MutationObservers to detect the user changing the project in Qwen's sidebar without an explicit decision.
- Rejected for DeepSeek ban work: ScrapingBee, AgentQL, ds2api-style bridges, anti-detect browsers, Browserbase (Camoufox = last resort). The "pacing/hourly cap" loop edits were NOT applied (premise wrong).

---------------------------------------------------------------------------
## 4. Repository layout and ownership

```
qwen-manual-Harness/
├── package.json  README.md  LICENSE  ideas.txt  .github/FUNDING.yml
├── server/                  local Node backend, 127.0.0.1:4321 (own node_modules)
│   ├── server.js            Fastify: auth hook, /run /read /write /tree /find /info, SSE, static Forge,
│   │                        plugin host, /agent-ws WebSocket hub
│   ├── chrome-driver.js     agent registry, request contract, command timeouts, session probe
│   ├── providers.js         loads providers/*/metadata.js
│   ├── plugin-loader.js     scans plugins/, validates manifests, topological dependency order
│   ├── plugin-registry.js   tool registry + service registry (registerService/getService)
│   ├── browser-control.js   generic CDP surface plane for plugins (§10); knows no plugin
│   └── processes.js         generic managed-process service (pidfile + orphan reap)
├── extension/               Chrome MV3 extension (the driver)
│   ├── manifest.json  background.js (service worker)  ai-bundle.js (GENERATED, never edit)
│   ├── offscreen/           clipboard write/read without focus
│   └── diagnostics/         dashboard, diag-probe.js (content script), diag-worker.js (unthrottled clock)
├── agent-page/              generic scripts injected into AI pages: content-chat.js, dom-utils.js, dock-manager.js
├── providers/<id>/          ALL provider knowledge: metadata.js, adapter.js, dom-hooks.js (qwen, deepseek)
├── forge/                   web UI served by the server
│   ├── index.html  tests.html  css/{style,codex,panels}.css (later wins)  vendor/  themes/
│   └── js/ main.js, core/ (state store prompts parser prometheus-md filesystem permissions safety),
│           agent/ (bridge loop transport ws-transport), context/ (§7), ui/
├── plugins/                 code-intel, mcp-filesystem, git-auto-commit (UI plugin), example-tool, web-dev
├── scripts/                 launch-chrome.js build-extension.js check-forge-imports.js ws-probe.js present-focus-probe.js
├── tests/bridge.test.js     needs the server running
└── docs/                    HANDOFF.md, STRUCTURE.md (refresh status UNVERIFIED)
```
Deleted, do not resurrect: `electron/`, `chrome-paste-probe/`, `release/`, Electron transport tests. Not reviewed in rev 40 (source not supplied): `chrome-driver.js`, `content-chat.js`, `dom-utils.js`, `dock-manager.js`, `providers/*`, `launch-chrome.js`, all `plugins/*` code, `chat-search.js`, `context-meter.js`, `prefs.js`, themes.

---------------------------------------------------------------------------
## 5. Runtime data flow and trust boundaries

One path (Chrome):
1. Forge builds a prompt from the reactive store (§7).
2. `window.postMessage({type:'FROM_COCKPIT',...})` → `ws-transport.js` → `ws://127.0.0.1:4321/agent-ws?token=…`.
3. `server.js` upgrades the socket; Forge messages → `chrome-driver.handleForge`; extension messages → `handleExt` (CDP_* → browser-control only).
4. The driver keeps the agent registry (agent id == the tabId Forge sees) and sends commands to the extension.
5. `background.js` opens the AI site as a background tab, attaches CDP, hardens the tab, relays INJECT_PROMPT to `ai-bundle.js`.
6. content-chat injects the prompt (clipboard write in the service worker, offscreen fallback; trusted Ctrl+V via CDP; trusted click on send). DeepSeek turns a multi-line paste into an attachment chip; Qwen does not.
7. While the reply streams: RESPONSE_PROGRESS (≤1/s). On completion: RESPONSE_SCRAPED → RECEIVE_RESPONSE to Forge. If the AI page reloads mid-capture, `background.js` synthesizes a failed RESPONSE_SCRAPED (`capture-lost`) after 3 s (code present; end to end UNVERIFIED).
8. Forge records the reply and parses EVERY complete reply (parsing executes nothing). With the loop armed it executes files/patches/commands/tool_calls (`loop.js`), builds an `agent_report` and sends it through `sendPromptGuarded` (the ONE place prompts are sent: session check, dock guard, NEW CHAT notice, requestId). A failed/partial capture is not parsed; the Paste-reply card opens.
9. On STATUS DONE with auto-compact on, the loop sends the `compact` template and writes PROMETHEUS.md. That memory turn is TERMINAL: the loop ends when its reply lands.

Trust boundaries:
- AI output is untrusted. Validate before executing. Anything from the AI rendered in Forge goes through DOMPurify (markdown) or `textContent`. A shell block announced as a file (`# FILE:` first line or a FILE: hint) is a file, never commands.
- The server is not a shell sandbox: allowlist + blocklist are guardrails (`node -e`, `python -c` are whitelisted). Token-protected, loopback only, AUTH IS DEFAULT-DENY (open: `/health`, `/events` [own token check], OPTIONS, GET of "/" or any path with a file extension).
- `/agent-ws`: extension upgrades accepted from `chrome-extension://` origins without a token; Forge/probe clients must present the token in the query string. The origin check is functional, not a comment.
- Content scripts run in an isolated world (no page globals). AI tabs are Input-only CDP (`Input.*`, `Emulation.*`, `Page.enable`, `Page.setWebLifecycleState`); Runtime/Debugger/Console are never enabled there (sites can detect them). Dev surfaces (§10) use full CDP on localhost only.
- The extension holds `debugger`; no infobar only because the launcher passes `--silent-debugger-extension-api` (launching Chrome by hand loses that).
- Plugin dependency isolation: each plugin has its own `package.json` and `node_modules`.

---------------------------------------------------------------------------
## 6. Forge (UI and client logic)

### 6.1 Layout and behaviour
`#appContainer`: left sidebar (projects + file tree + footer: palette, Settings, Tools & plugins) | main column (top bar, chat, composer, bottom drawer). There is NO right sidebar: `#rightSidebar` is the bottom drawer. Start screen (welcome mode) hides the sidebars; the last project stays loaded underneath. Shortcuts: Ctrl+B sidebar, Ctrl+J drawer, Ctrl+K palette, Ctrl+F chat search, Ctrl+L focus the box, Ctrl+/ list, Esc closes modal/search/palette.
- Chat: one scroller `#chatScroll` holds `#chatMessagesPanel` and `#chatActionHost` (approval gate, questions, dock, needs-you, paste-reply, prompt, report and permission cards), so cards that need you appear IN the conversation. AI replies show status, counts and SUMMARY with "Show full reply". Event rows (`role:"event"`: file/patch/command/tool) are click-to-expand, `textContent` only. User/assistant rows are deduplicated by requestId.
- Composer: [provider pill] [template] [Auto-loop chip] [Paste reply] + round Send. While a request is pending Send becomes a red Stop + timer. Stop = loop stop + CANCEL_CAPTURE (+ the AI page's own stop control). A cancelled capture is swallowed (no paste card). Right-click the provider pill closes the agent. An empty message does nothing (rev 40; it used to resend a stale prompt).
- Slash commands: `/preview /paste /loop /stop /retry /clear /export /context /theme /template /fresh /add-dir /help` (no-argument commands match only when nothing follows). Prompt history (Up/Down on an empty box, last 50), per-project drafts, drop text files onto the chat (adds to the next prompt; UNVERIFIED in Chrome).
- Stall watchdog (in `setupComposerState`, polled every 200 ms): fires when the page is idle-ready for 20 s while we wait, or 60 s waited with 60 s of silence. It abandons the request (Send returns), opens the paste card pre-filled with the last streamed text, and leaves the loop armed.
- Drawer (`ui/drawer.js`): closed by default, Ctrl+J; tabs Reply / Activity / Terminal; drag the top edge to resize (`prometheus-drawer-h`), double-click = maximize. A command switches to Terminal AND opens the drawer.
- Themes: a theme is a FOLDER in `forge/themes/` (`theme.js` default export `{id,label,scheme,vars,attrs,css,strings,decorate,mount}`, optional `theme.css`). Add one: copy `_template`, add the id to `THEME_IDS` in `themes/index.js`. Shipped: midnight light terminal aurora ember nord sakura.
- Settings modal (`ui/settings.js`): Appearance, Connection, Project folder, Permissions, AI context, Auto-loop, Memory & data; actions show spinner → green check/red cross. Tools modal (`ui/tools-modal.js`): grouped by plugin, search, real run form, result card.

### 6.2 Hidden legacy UI (`#legacy-ui`, display:none) — still load-bearing
Source of many bindings; do not rename/delete these ids without moving the logic first: store-bound fields (`project decisions gotchas manifest philosophy task constraints currentCode errorLog sessionLog aiResponse template projectPath`), `bridgeUrl bridgeToken promptOut reportOutput projectSelect targetTabSelect dockStatus sessionStatus transportStatus treeStatus dirStatus bridgeStatus pluginList pluginCount pluginConsole liveTerminal terminalOutput terminalCommand`, `stepStatus` radios, buttons the new UI clicks (`parseBtn loopToggleBtn loopStopBtn testBridgeBtn findPathBtn loadTreeBtn selectDirBtn buildBtn sendToChatBtn dockBtn cancelCaptureBtn loadMdBtn saveMdBtn exportBtn importFile clearBtn starterBtn saveNow reloadContextBtn buildReportBtn addProjectBtn deleteProjectBtn`, loop checkboxes `loopAutoParse loopAutoExecute loopRequireApproval loopAutoReport loopMaxRetries`). `#template` is MOVED into `#templateSelectHost`; `#checklist`, `#workspaceFeed`, `#workspaceTerminal` are MOVED into the drawer by `ui/drawer.js` (it empties `#rightSidebar`, so those nodes must be fetched first; keep that order). `#providerStatusText` and `#chatActionHost` must stay in the DOM. `askUser` uses `#askDialog` (`window.prompt` is unusable). `#btnOpenFolder`-style folder picking is the single sidebar button `#btnReselectFolder`.

### 6.3 State and persistence
- `core/store.js`: nanostores `workspaceStore` is the single source for UI-bound fields; `bindElement` binds each element to ONE key. `core/state.js` holds `globalData` (projects, current project), `getCurrentState()` = project object + live store.
- Large fields (`aiResponse sessionLog currentCode`) and chat history live in IndexedDB (idb-keyval default store, keys `prometheus-idb-<project>-<field>`); the rest in localStorage. `pagehide` flushes both. `switching` flag prevents writes landing in the wrong project.
- Folder handle stored per workspace (`projectDir:<name>` in IndexedDB `cockpit-fs`). Chrome does NOT keep write permission across launches, so ALL file reads/writes go through the bridge whenever a command path and token exist; the handle is only a fallback.
- Memory: five fields (project, manifest, decisions, gotchas, philosophy; the `state` key in memory objects maps to philosophy). Paths: auto-compact on DONE; checkpoints during work (§7.4); manual load/save; project-switch/startup load of `PROMETHEUS.md` (pure strings, `core/prometheus-md.js`, only known `## ` headers split sections; generated tree block stripped). Memory is applied from ANY reply (deduplicated by content signature).
- Length-limit recovery (DeepSeek): on the toast the page sends `partialAnswer`/`thinkingTail`; Forge caps at 2 consecutive recoveries, posts NEW_CHAT (provider hook clicks New chat, no reload), then resends the ORIGINAL prompt + an INTERRUPTED SESSION RECOVERY block. On NEW_CHAT failure the resume prompt is left in the prompt box. End to end UNVERIFIED (needs a real DeepSeek limit hit).
- New-session detection: `chrome-driver.probeSession` → SESSION_PROBE (4 s) → SESSION_INFO; if new, Forge adds the tab to `freshSessionTabs`, resets chat state, reloads PROMETHEUS.md, and `sendPromptGuarded` prepends the NEW CHAT notice. Provider logic only in hooks (`detectSession`: DeepSeek = base URL and no assistant messages; Qwen = URL equals the project's recorded landing URL in localStorage `prometheus:landing-url:<project>`). Probe runs after connect/dock only; a manual "New chat" mid-session is not noticed (use `/fresh`). UNVERIFIED end to end.

### 6.4 The loop (`agent/loop.js`)
State machine with approval gate, execution, automatic reporting, retries, circuit breaker (`maxRetries`; same error signature twice stops it; stops on DONE/BLOCKED/NEED_INFO-with-questions/no actions). Order per reply: files → patches → syntax check of written files (`check_syntax`, reported not blocking) → tool_calls → commands. When a reply contains `read_files`, ONLY the reads run and the report says the rest was not executed (observed: reads execute before tool calls in the same reply).
- Approval gate (`showApprovalGate`, an edit viewer added after rev 39): shows every action with FULL paths; files get a collapsible content preview, patches an open red/green FIND/REPLACE view, tools their truncated args, commands the text. Previews are capped (rev 40) and rendered with `textContent` only. The card lives in `#chatActionHost`; a new manual send removes it (rev 40).
- Permission checks run per action inside the loop (§12).
- Command results: `interactive:true` (TUI program stopped on purpose) counts as OK and reports only the brief; blocked/failed-to-run results carry `error` and no `code`.

---------------------------------------------------------------------------
## 7. Prompt pipeline and code intelligence

`core/prompts.js` is a thin facade over `forge/js/context/`:
- `index.js` assemble(): sections → hash → unchanged/deferred/sent → `fitToBudget` → text. Exports `buildContextPrompt, commitPrompt, previewContext (no side effects), getLastReport, initContext, resetChat, noteReply, forceFullNext, listTemplates`.
- `sections.js` `registerSection({id, build|field|text, title, cadence 'change'|'always', priority (higher = trimmed first, 1 = never), maxTokens, minTokens, trim, minGap, reminder, deferNote})`. Built-ins: role, rules, output, six memory sections, repoMap, sessionLog, tools (compact signatures; also lists allowed outside folders, rev 40).
- `templates.js` `registerTemplate({id,label,sections,fullContext})`: agent_start, agent_report, agent_reload, compact, agent_intake, universal, feature, bug, review, re_function. A plugin template registered via `CockpitAPI.registerTemplate` wins.
- `budget.js` (pure: estimateTokens chars/3.8, trimText, clipOutput, clipToolResult, fitToBudget), `log.js` (logDelta, dropLatestIfDup), `chat-state.js` (per-agent record of what the chat already has), `retrieval.js` (talks to code-intel: tool cache 30 s, repoMap 60 s, `prepareToolArgs`, `readFileSpec`, `runDiagnostics`, focus list of 8), `settings.js` (localStorage `prometheus-context`; defaults delta true, refreshEvery 8, promptBudget 24000, mapBudget 1800, logBudget 3000, toolResultTokens 4500, outputLines 120, readTotalChars 48000, readFileLines 300, chatWindow 64000, diagnostics true, hiddenTools = filesystem read/list tools, hidden only when `search_code` exists).
- A FULL context is sent when: template.fullContext (compact, agent_reload, agent_intake); first prompt of a chat; chat reset; `/fresh` or the meter button; every `refreshEvery` prompts; delta off. Otherwise unchanged `cadence:'change'` sections become one line "[Not repeated…]" plus short reminders. The chat "remembers" a prompt only after SEND_RESULT ok (`commitPrompt`). chat-state is keyed by the selected agent id and resets on newSession, project switch, length-limit recovery.
- `prepareToolArgs` forces `cwd` to the project root for tools that take one; for tools without cwd (filesystem server) it resolves relative `path/source/destination` against the root. Tool arguments must never be named `path`, `source`, `destination` in new tools (rewritten; the absolute-path check is wrong for Windows drive paths).
- `readFileSpec` handles `read_files` entries `"path"`, `"path:120-220"`, `"path#function"`; an absolute path outside the project goes to the bridge `/read` with the allowed folders (rev 40; ranges ignored there).
- code-intel plugin (server): `repo_map` (ranked by import in-degree, task words, recent files; incremental by mtime), `search_code`, `find_symbol`, `read_code` (range/symbol/outline for files over maxLines), `check_syntax` (JS via `node --check`, JSON, python3 ast, `bash -n`; never runs code). All `readOnlyHint`. Symbols are regex-based; `lib/languages.js` is the single place to add languages. Secrets (.env, keys, .git, credentials) are never mapped/searched/read; `.gitignore` respected. Not done: embeddings/RAG, LSP.
- Write-path guidance (prompt text in `sections.js` OUTPUT item 5, the every-turn reminder, and the tools section): native `FILES` / `FIND/REPLACE` blocks for ALL files inside the project root and allowed outside folders; filesystem write/edit tools only as a fallback when a native outside write is refused (then ask for `/add-dir`); for each change emit EITHER a FILES block OR a patch, never both for the same file (observed twice; if it recurs a third time add a mechanism-level guard, e.g. reject a patch whose file was written in the same reply, rather than more prompt text). MCP writes do NOT pass through `/write`, so they do not trigger web-dev auto-reload.
- Reports are capped at 12000 chars (3000 head + 9000 tail); the session log stores a short version of each report.

---------------------------------------------------------------------------
## 8. Chrome driver

### 8.1 Components
- `server/chrome-driver.js`: agent registry (`agents`, `tabToAgent`, selected agent). handleForge: PING, SELECT_TARGET, CONNECT_PROVIDER, CLOSE_AGENT, SEND_PROMPT, CANCEL_CAPTURE, NEW_CHAT, DOCK_ENSURE, DOCK_ENSURE_AND_SYNC. handleExt: EXT_HELLO, TAB_OPENED, TAB_OPEN_FAILED, TAB_CLOSED, CMD_RESULT, SESSION_STATE_CHANGED, RESPONSE_PROGRESS, RESPONSE_SCRAPED, DOCK_PROGRESS, DOCK_HELLO. COMMAND TRACKING: every command has a requestId and kind (SEND, NEWCHAT, CANCEL, DOCK, PROBE) with a 20 s timer (PROBE 4 s); CMD_RESULT is routed ONLY by a tracked entry, unknown/late answers are ignored. CONNECT_PROVIDER requires an extension socket (explicit error otherwise) and closes other agents (`closeAll`; relax for swarm); a second connect within 15 s reuses the opening agent.
- `extension/background.js`: WS client with reconnect; tab management (reuses an existing tab for the host, else `create({active:false})`); command relay; CDP trusted input; capture tick loop; capture-loss detection (`inflight`/`suspect`, LOST_GRACE_MS 3000, never uses the URL); diagnostics port `prometheus-diag`; keepalive alarm `prometheus-keepalive` every 30 s; generic browser-control section (§10). `AI_HOSTS` here is the one remaining provider fact in generic code.
- `agent-page/content-chat.js`: capture state machine (IDLE, SENDING, AWAITING, STREAMING, SETTLING, NEEDS_INPUT, COMPLETE, FAILED, LENGTH_LIMIT; POLL 400 ms, SETTLE 3 s, MIN_TURN 1.5 s, AWAIT_FIRST 180 s, MAX_WAIT 15 min, HEARTBEAT 10 s; settle window 4× when no machine block). `__prometheusTick()` is the single entry called by the service-worker tick, the in-page worker clock and the page's own interval. `finish()` converts only a NEW reply, repairs a missing closing fence (`repairFences` closes the last block when braces balance), logs "FENCE-LOSS evidence". Tall virtualized Qwen code blocks are recovered during SETTLING via the block's own Copy button + clipboard read (trusted CDP click, guard rejects stale clipboard content); if recovery fails, `forceComplete` lets a stable virtualized capture finish anyway (reply may be truncated; watch for truncated files).
- `ai-bundle.js` is built by `scripts/build-extension.js`: each `providers/*/adapter.js`+`dom-hooks.js` in its own syntax-checked IIFE, then `dom-utils.js`, `content-chat.js`, `dock-manager.js`, wrapped in `__prometheusRunContent()`.

### 8.2 Startup and flows
Launcher rebuilds the bundle → spawns `server.js` → waits for `/health` → spawns Chrome with the flags → opens Forge → the extension connects and sends EXT_HELLO. Connect provider: CONNECT_PROVIDER → OPEN_TAB → TAB_OPENED → DOCK_STATE 'none' (dock providers) → TARGET_CHANGED → Forge arms auto-dock, fired on the agent's first SESSION_STATE_CHANGED (the first attempt can lose a race with page load: "Could not open sidebar"; retry succeeds).

### 8.3 Anti-throttling (solved for Qwen on KDE Wayland; other OSes untested)
Layer 1 launcher flags: `--user-data-dir=~/.prometheus-chrome --disable-renderer-backgrounding --disable-background-timer-throttling --disable-backgrounding-occluded-windows --disable-features=CalculateNativeWinOcclusion,IntensiveWakeUpThrottling,TabHoverCards,TabHoverCardImages,ProactiveTabFreezeAndTabDiscard --disable-background-media-suspend --silent-debugger-extension-api --no-first-run --no-default-browser-check`; Memory Saver OFF for the profile. Layer 2 CDP hardening (`autoDiscardable:false`, focus emulation, `Page.setWebLifecycleState 'active'`, re-asserted every `hardenSec`). Layer 3 unthrottled ticks: a dedicated Web Worker (`diag-worker.js`) in the AI page plus service-worker `PROMETHEUS_TICK`; worker timers are not clamped; the worker must stay web-accessible. Evidence: covered window for hours, 86,108 ticks of a 100 ms timer with 2 late (vs 76 late of 253 without flags). rAF dropping in a background tab is normal and irrelevant (capture never uses rAF). Diagnostics dashboard: verdict card, per-tab metrics, sparklines, event log, config toggles (incl. audio keep-awake, off by default).

### 8.4 Trusted input
`trustedInput` ops: click (press/release at centre), type (`Input.insertText`), key (Enter used), paste (clipboard write then CDP Ctrl+V). Injection order: clear leftover chips → select composer → trusted paste → accept only if the text is in the box OR the provider chip is visible AND send is enabled → else trusted typing → else synthetic. Send: click, then Enter fallback. Kill switches `pasteOff/trustedTypingOff` per page session, `noPaste/noTrustedTyping` per provider. Click path: `clickTrusted` re-measures after `waitMainThreadIdle(2500)` and sends a 2.5 s deadline so a late click cannot land on the stop button. `execCommand('paste')` from a content script yields a trusted paste; DeepSeek's chip is content-based, not trust-based. No identity is spoofed (genuine Chrome). Detection posture is an UNVERIFIED assessment; no more stealth without evidence.

---------------------------------------------------------------------------
## 9. Bridge server (`server/server.js`)

- Routes: `/health`, `/events` (SSE), `/info`, `/find` (async, accepts a full path), `/tree?cwd=&depth=`, `POST /read`, `POST /write`, `POST /run`, `POST /run/:jobId/signal`, `/plugins`, `/plugin/*` (UI plugin source, node_modules refused), `/api/tools`, `/api/tools/:name/execute`, static Forge. Unknown routes 404, CORS loopback only.
- `/run`: whitelist of prefixes + dangerous-pattern blocklist + forbidden chars (`; & \` < > \n \r`, `$(`, and since rev 40 `||`); pipes `|` allowed between whitelisted segments; fresh stateless shell per command (no `cd`); stdin closed at once; detached process group, 120 s kill of the whole tree, single settle; output head+tail capture; live relay capped 64 KB. Rev 40 also blocks commands touching secrets (`.ssh`, `.gnupg`, `.aws`, `.netrc`, `id_rsa…`, `qwen-cockpit`, `.prometheus-chrome`, `.config/google-chrome`): shell `cat` bypasses the dot-file rule of `/read` and the output would go to a third-party chat site.
- TUI programs (cmatrix, htop…): after 2 KB/400 ms with CSI ratio ≥ 0.35 the live relay is cut, SIGINT then SIGKILL after 250 ms. Result carries `interactive:true` and a ≤400-char brief ("started fine and was stopped automatically… NOT an error"); the loop counts it OK. A TUI under 2 KB or mostly plain text is not detected (runs to the 120 s kill).
- Files: `POST /write` (project root or absolute path in an allowed folder; refuses `..`, `.git`, symlink targets and escapes; 800 KB cap), `POST /read` (refuses dot files, symlink escapes, >500 KB). The client sends `additionalDirectories`; the server re-validates every entry (absolute, exists, not root/home/config, no `..`, max 20) before widening roots (§12).
- Token file `~/.config/qwen-cockpit/bridge-token` (0600); the server refuses to start without one.
- UI-plugin loading uses `new Function('CockpitAPI','$',code)`; UI plugins can drive AI tabs via FROM_COCKPIT. Acceptable on loopback; load only trusted plugins.

---------------------------------------------------------------------------
## 10. Providers

How to add a site: create `providers/<id>/` with `metadata.js` (`{id,label,url,note?,capabilities:{projects:bool}}`; id unique, not "forge"; projects=true means the driver expects a dock), `adapter.js` (pure data in an IIFE pushed onto `globalThis.CockpitAdapters`: hostTest, selectors {composer, sendButton, stopControl, assistantRoot, assistantContent, completion, generating, comparison, errorCard, retryButton, codeHeader, codeCopyButton, noise…}, textSignals, dock?, paste?, kill switches) and optional `dom-hooks.js` (`checkInterruptions`, `handleChunking`, `startNewChat`, `detectSession` attached as `adapter.hooks`). Also add the origin to `manifest.json` (host_permissions, content_scripts.matches, web_accessible_resources.matches) and to `AI_HOSTS` in `background.js`.

- Qwen: auto-docks (project sidebar); dock create-row recognised by icon (`dock.project.createRow = '.project-item:has([*|href="#qwpcicon-add"])'`; a Forge project named "new project" once collided with Qwen's create button); name input `.pnn-edit__input`; no paste chip. Missing: `startNewChat` hook (needed for swarm).
- DeepSeek: `projects=false`; selectors keyed on class hashes (`bd74640a` send, `_52c986b` stop, `db183363` action row: first place to look if the adapter breaks); paste chip regex `/paste original/i`; length-limit toast + Continue button handling; UNVERIFIED end to end on the Chrome driver. Test only on a throwaway account.
- Ban findings: the first DeepSeek account was suspended twice after only 3 prompts (the "volume and cadence" theory was WRONG). A new account used manually in real Chrome with the big prompts was fine; the app's insertText-style input (not a human-possible action) is the strongest, unproven suspect, now replaced by trusted paste.

---------------------------------------------------------------------------
## 11. Browser control plane and the web-dev plugin

Goal: the AI opens, inspects, tests and debugs web apps on localhost with few turns, visible live.

### 11.1 Ownership rule
Everything outside `plugins/web-dev/` is generic; core knows no plugin. This grep must print nothing:
`grep -rniE "web-dev|web_dev|webdev|fixture" server extension forge scripts agent-page providers --include=*.js --include=*.json --include=*.html --exclude=ai-bundle.js` (tooling exception: `scripts/present-focus-probe.js`). Deleting `plugins/web-dev/` must leave the app unchanged.

### 11.2 Core
- `server/browser-control.js` (service `browser-control`, registered after plugin init; plugins resolve it lazily at call time): checkUrl, listTabs, open, attach, send, detach, close, present, subscribe, onSurfaceClosed, listSurfaces, handleExt. Own pending map with timeouts (default 10 s, max 30 s); a CDP reply can never become a phantom SEND_RESULT.
- `background.js` generic section: `devSurfaces/devOpened`, batched CDP_EVENT (200 ms/50 events, drop-oldest with a counter), cleanup on tab removal/detach, `cdpHello()` on reconnect, `CDP_PRESENT` opens a new window with `focused:false` (on KDE Wayland the window still takes focus; accepted). Dev tabs never get AI hardening.
- Pause watchdog: a dev tab is never paused > 5 s (extension auto-resumes). Fetch watchdog: a paused request is auto-continued after 5 s. `Debugger.paused` and `Fetch.requestPaused` flush immediately; `Debugger.scriptParsed` is dropped.

### 11.3 Safety rails (enforced on both sides)
Default-deny allowlist: `http://` on localhost/127.0.0.1/[::1] only; bridge port 4321 refused (Forge can never be a surface); AI hosts, https, chrome://, file:// refused; navigation outside the allowlist detaches the surface. CDP method allowlist (server `DOMAINS` + extension `DEV_DENY`): no cookie methods, Storage/DOMStorage/IndexedDB/CacheStorage/Target/Browser/Security/IO, `DOM.setFileInputFiles`, `Page.setDownloadBehavior/close/crash`; Fetch only enable/disable/continue/fulfill/fail; Input only mouse/key/insertText. The profile holds AI-site session cookies, so this matters. Plugin servers (fixture 4322, `web_serve` from 4323) run on their OWN ports (a page on the bridge origin would share localStorage with Forge). Screenshots live outside the repo (`APPDATA` or `~/.config/qwen-cockpit/web-dev/shots`, newest 30), never served over GET. Only tabs Prometheus opened can be closed. Bounded buffers (console 500, network 300).

### 11.4 Tools (plugins/web-dev, 24)
`web_cdp_probe` (self-test, hideable), `web_tabs`, `web_open` (url | dir | tabId; new tab reloaded once for a complete network log; auto-presented; returns snapshot, console errors, failed requests, PAGE LOOKS EMPTY warning), `web_console`, `web_network`, `web_layout`, `web_eval` (Runtime.evaluate, 5 s timeout then `terminateExecution`; async work must be an async IIFE), `web_screenshot` (for the user; the AI chat cannot view images), `web_present`, `web_close`, `web_reload`, `web_overlay`, `web_act` (click/type/press/scroll/hover; glides cursor; waits 450 ms; returns `after` snapshot + NEW errors and optional `expect`), `web_wait_for` (selector | text | ready; a bare `wait` step is NOT a sleep), `web_viewport`, `web_serve` (static server per folder from 4323; refuses dotfiles, `..`, symlink escapes, listings, roots, home, config), `web_debug` / `web_debug_wait`, `web_scenario`, `web_responsive`, `web_audit`, `web_project_info`, `web_process`, `web_mock`.
Files: `server.js, fixture.html, fixture.js, lib/{state,layout,shots,overlay,tools,serve,auto-reload,debug,audit,project-info,process,mock}.js, test/run.js, test/reload-race-probe.js`.

### 11.5 Phase summary (all VERIFIED with deterministic tests + a Qwen loop gate)
- 2.5 Live loop: push snapshots; auto-reload (Fastify `onResponse` hook on successful `POST /write` inside a served folder, 400 ms debounce, `settle(tabId,ms)`; env `WEBDEV_AUTORELOAD=0` disables); auto-present (once per tab; `WEBDEV_AUTOPRESENT=0`); `web_open dir`.
- 3 Debugger: auto-trap `Debugger.setPauseOnExceptions 'uncaught'` on every attached page (`WEBDEV_AUTOTRAP=0`), auto-capture crime-scene report (reason, top 3 frames with source lines, locals of top 2 frames via `Runtime.getProperties` [there is NO `Debugger.getProperties`], post-resume snapshot, console/failed-request tails) then auto-resume within ~1 s; reports ride along in web_open / web_act.after / web_eval / web_reload; dedupe 2 s; flood guard ≥25 pauses/10 s. Happy path needs ZERO debug calls.
- 4 `web_scenario`: array of click/type/press/scroll/hover/wait/expect in one call; per-step ok/error/duration; crash = fail; waits for pending auto-reloads (`waitedForAutoReload`) because a patch+scenario batch used to be reloaded mid-flow; `reload:true` (phase 9) resets page state first by stamping the old document and polling until the stamp is gone AND `readyState==='complete'`. No step-count/runtime cap yet.
- 5 `web_audit`/`web_responsive`: viewports 390x844 / 768x1024 / 1280x800 (or ≤6 custom), overflow offenders, a11y scan, console/network, load timings. HIGH = overflow at any width, control with no accessible name, uncaught exception, untestable viewport; MEDIUM = no label, heading skip, target <24 px, console error, failed request; LOW = img without alt. `passed` = zero HIGH. Do NOT settle auto-reloads (a patch batched with an audit could race; not observed).
- 6 `web_project_info` (read-only, `dir`): kind, framework (data table `FRAMEWORKS`, first match wins), packageManager, scripts, build {expected, dir, exists, indexHtml}, `serveDir` (null when the source must be built first). Measures disk; PROMETHEUS.md prose can be wrong.
- 7 `web_process` over `server/processes.js`: start only an existing package.json script (tool builds the command), script body screened, install verbs refused, max 3 alive, 1 per (folder, script), readiness by first `http://127.0.0.1:PORT` in stdout, output head 4 KB + tail 60 KB with an absolute cursor, stop = SIGINT then SIGKILL, pidfile `~/.config/qwen-cockpit/managed-processes.json` + orphan reap on startup (Linux verifies `/proc` start time). `processes.js` is the explicit exception to the "no spawn/signals" portability rule.
- 8 `web_mock`: per-tab registry (≤10) via CDP Fetch, glob patterns (regex metacharacters refused), fulfill/fail, hits counter, interception survives reload, non-matching requests pass through, an apply error continues the request and logs a console marker.

### 11.6 Lessons worth keeping
- Test-first caught: `replMode:true` made Chrome ignore `awaitPromise` (`web_eval` returned `{}`; async `expect` passed vacuously) — removed; let/const redeclaration across calls no longer works (use var/globalThis).
- Negative tests must assert the REASON text. Cleanup in tests must use `call`, not `ok`, inside `finally` (mocks are keyed by tabId and `web_open` reuses tabs).
- Viewport: `mobile:true` without a viewport meta falls back to a 980 px layout; `web_layout` reports viewport/layout/visual separately.
- Memory checkpoints can make memory WORSE (wrong gotchas recorded in a Phase 5 scratch run: "audit fails on console errors", "always hard reload"); a Phase 8 run learned a correct one. Watch real projects.
- Not covered by tests: `web_open dir`, `AUTORELOAD/AUTOPRESENT/AUTOTRAP=0`, audit/responsive `screenshots:true`, patch+audit batching race.
- Observed once, not reproduced (20/20 probe): a click lost when `web_reload {hard:true}` and `web_scenario` were batched in one reply. Hypothesis (UNVERIFIED): `waitReady` read `complete` from the old document (`reload:true` on `web_scenario` now avoids the shape). Tool calls in a reply run strictly sequentially (for-of + sleep), so concurrency is ruled out.
- Deliberately NOT doing: Puppeteer, a second browser, content scripts on dev tabs, human-like mouse paths, iframes, 30 fps streaming, in-Forge viewers (the `web_present` window is the watch surface; plugin UI belongs in `plugins/<id>/client.js`, never `main.js`).

---------------------------------------------------------------------------
## 12. Permission system (Phase 18, complete)

Goal: the AI can write/read/patch OUTSIDE the project root without shell tricks.
- Storage: localStorage key `prometheus-permissions` (`permissionMode`, `additionalDirectories`); NOT the bridge key `qwen-cockpit-settings` (tests assert it is untouched).
- Modes: `manual` (default; UI label "Ask me"): an out-of-project write/patch shows a card "Allow & remember folder / Refuse" (allow-once is impossible without weakening the server, so Allow remembers the parent folder). `auto` (UI label "Allowed folders only"): such writes are refused until the folder is added. Dangerous commands are refused in BOTH modes (the server blocklist refuses them anyway). Reads of outside files go to `/read` with the list.
- Client: `core/safety.js` `classifyAction` (commands: dangerous-pattern subset; writes/patches: relative path = inside project, absolute must be under project root or an allowed folder; tools: always allowed), `core/permissions.js` (`getPermissionMode/setPermissionMode/getAdditionalDirs/addDirectory/removeDirectory/getAllowedDirs/isPathAllowed`; `addDirectory` requires an absolute path, refuses `/` and `..`, strips trailing slash), checks inside `loop.js` `checkPermission`. `filesystem.js` `bridgeWrite/bridgeRead` send absolute outside paths as-is plus `additionalDirectories`; `bridge.js fetchFileContent` does the same for `read_files`.
- Server: `validateAdditionalDirs` + `safeWrite`/`safeRead` union project root with allowed dirs and keep every rail (`..`, `.git`, symlinks, size caps, dot files). `/run` is unchanged (commands already reach outside paths through absolute arguments).
- UI: Settings → Permissions (mode switch, folder list, picker or typed path), `/add-dir [path]` slash command (no path = native picker), approval gate shows full paths, the tools section tells the AI the allowed folders.
- Known design wart: in manual mode an outside write is asked twice (approval gate, then the permission card). `classifyAction`'s command blocklist duplicates the server's (server is authoritative; keep in sync). Dir/tool classification is effectively allow-all.

---------------------------------------------------------------------------
## 13. Agent protocol

Headers (markdown or plain text): STATUS, SUMMARY, ASSUMPTIONS / UNVERIFIED, PLAN STEP, FILES, FIND/REPLACE, COMMANDS, MANUAL ACTIONS, VERIFICATION, MACHINE BLOCK, QUESTIONS, FILE AWARENESS, AUTOMATED TESTING. Parser header matching is exact, or a known header followed by `(`, `/`, `-`, a digit or " TO ".
- STATUS: READY = a step to execute (including read_files and tool calls). NEED_INFO = ONLY when an ANSWER FROM THE HUMAN is needed (never for files or tools). BLOCKED. DONE.
- Commands: `# COMMAND: label (expect <code>|failure|success) (verify "substring")`; metadata applies to the NEXT command only. If no fenced commands exist, commands listed only in the machine block are used (they still pass the bridge checks).
- MACHINE BLOCK keys: status, next_action, files, commands, questions, expected_verification, read_files, tool_calls, memory. Recovery: if fences were lost, the parser finds a JSON object around `"status":`. File and command blocks that lose fences are NOT recovered (root cause of fence loss UNVERIFIED).
- File paths: first-line comment hint inside a fence (`// FILE: x`, `# FILE:`, `<!-- FILE: -->`, `/* FILE: */`; the hint line is stripped from the written content) or a `FILE: path` line before the fence. A block with no path gets a generic `code-N.ext` name and is flagged `isFallback` (the loop never writes it; the manual "Write files" button now skips it too). GUARD: inferred names containing `( ) { } [ ] ' " \`` or spaces are refused and become fallbacks (stops junk files when the AI hallucinates code in the hint). Blocks inside narrative sections (SUMMARY, ASSUMPTIONS, VERIFICATION, MANUAL ACTIONS, QUESTIONS) are examples, not files; shell blocks there run only with a `# COMMAND:` marker.
- Memory checkpoints (item 13): in the first reply AFTER a report confirms a feature finished / bug fixed / restructure done, the AI adds `memory:{project,manifest,decisions,gotchas,state}`; only changed fields, each the COMPLETE new text; `state` = done / in progress / exact next step.
- Tool contract: use `tool_calls` instead of shell when a tool exists; filesystem tools need ABSOLUTE paths, code tools project-relative; reading uses `read_files`. A separate `### PROMETHEUS_PAYLOAD` envelope is deferred; do not add a second envelope without migrating the MACHINE BLOCK.

---------------------------------------------------------------------------
## 14. Plugins

Layout `plugins/<id>/`: `plugin.json` (required: id, name, version, description, dependencies[], environments{bridge:{entry}, ui:{entry}}, capabilities{provides,requires}, config), `package.json` (if deps; install INSIDE the plugin dir), `server.js` (bridge env: `init(app, registry, config)`, may be async), `client.js` (UI env). Registry: `registerTool(pluginId, {name,description,parameters,annotations}, async (args)=>…)` (validate args: AI output is untrusted; tool names are global, a duplicate is ignored with a warning; a plugin with a missing dependency is skipped with its dependents), `registerService/getService`. Plugin routes are protected by the token hook unless they look like static files. A plugin may add Fastify hooks.
UI env: `CockpitAPI`: `on(fileWritten|patchApplied|promptBuilt|responseParsed|commandExecuted|toolExecuted|pluginLoaded|projectSwitched)`, `runCommand(cmd,{cwd,silent,noEvent,hideTerminal})` (emits commandExecuted unless `noEvent`; refuses with no project path), `getField/setField`, `readFile`, `log`, `registerTemplate`, `getPluginSettings/setPluginSettings`, `toast`, `getState`, `getSettings` (token redacted).
Tool metadata: `plugin` (manifest NAME, used for grouping), `pluginId`, `readOnly` (from `readOnlyHint`; otherwise a name-based GUESS used only as a label).
- mcp-filesystem: MCP client (`StdioClientTransport`, `listTools`, one forwarding handler per tool) for `@modelcontextprotocol/server-filesystem`; `config.allowedDirs` (absolute, must exist, must cover every project root the AI should reach; the shipped config points at ONE folder, `/home/David/prometheus-r4-test`: make it match real projects). Non-text content reported as "[type content not shown]". UNVERIFIED: `npx -y` fetches an unpinned version every start; the MCP child may be orphaned on a hard kill.
- git-auto-commit (UI plugin): commits after writes using `runCommand`. The user reported commits now happen after a task, but the supplied rev 29 `client.js` still subscribed to fileWritten/patchApplied; the plugin source was not supplied in rev 40, so this is UNRESOLVED. The chat rows "git commit… (exit undefined)" were a Forge display bug (§18): a blocked/rejected command (e.g. a commit message containing `& ; < >`) returned `{error}` with no `code`.

---------------------------------------------------------------------------
## 15. Compatibility identifiers — do not mass-rename

Legacy "qwen"/"cockpit" names are load-bearing for user data:
- localStorage: `qwen-cockpit-settings`, `qwen-prompt-cockpit-v1`, `qwen-prompt-cockpit-global-v1`, `cockpit-plugin-<id>`, `prometheus-ui-layout`, `prometheus:landing-url:<project>` (written in the AI page's origin), `prometheus-theme`, `prometheus-prefs`, `prometheus-prompt-history`, `prometheus-draft:<project>`, `prometheus-drawer-h`, `prometheus-context`, `prometheus-permissions`.
- IndexedDB: `cockpit-fs` (handles `projectDir:<workspace>`); idb-keyval default store keys `prometheus-idb-<project>-<field>` and the chat history (entries have role user/assistant/event).
- Bridge token `~/.config/qwen-cockpit/bridge-token`; env `QWEN_BRIDGE_PORT`; Chrome profile `~/.prometheus-chrome`; managed-process pidfile in `~/.config/qwen-cockpit/`.
- Forge↔driver contract FROM_COCKPIT / TO_COCKPIT; actions PING(_RESULT), SEND_PROMPT/SEND_RESULT, SELECT_TARGET/RESULT, CANCEL_CAPTURE/RESULT, NEW_CHAT(_RESULT), CONNECT_PROVIDER(_RESULT), CLOSE_AGENT, DOCK_ENSURE(_AND_SYNC), DOCK_STATE, DOCK_RESULT, SESSION_STATE_CHANGED, SESSION_INFO, SESSION_PROBE, RESPONSE_PROGRESS, RESPONSE_SCRAPED, RECEIVE_RESPONSE, TARGET_CHANGED, TRANSPORT_READY, TRANSPORT_DOWN (new, rev 40).
- Extension-internal: OPEN_TAB, CLOSE_TAB, TAB_OPENED, TAB_OPEN_FAILED, TAB_CLOSED, EXT_HELLO, CMD_RESULT, INJECT_PROMPT, DOCK_SETUP/PROGRESS/HELLO, TRUSTED_INPUT, READ_CLIPBOARD, PROMETHEUS_TICK, DIAG_*, WS_HELLO, CDP_TABS/OPEN/ATTACH/SEND/DETACH/CLOSE/PRESENT/RESULT/EVENT/HELLO/SURFACE_CLOSED. Port `prometheus-diag`, alarm `prometheus-keepalive`, storage key `diagCfg`.
- Globals: `CockpitAPI, CockpitDOM, CockpitAdapters, window.loopState, window.workspaceStore, __prometheusTick, __cockpitChatLoaded, __cockpitDomUtils, __promDiagProbe`. Agent id == "tabId" in every message to Forge.

---------------------------------------------------------------------------
## 16. Setup, testing, debugging, definition of done

Setup once: `systemctl --user disable --now qwen-bridge`; install real Chrome (`yay -S google-chrome`); `npm install && (cd server && npm install)`; `chrome://extensions` → Developer mode → Load unpacked → `extension/`; Memory Saver OFF for the profile. Every run: quit EVERY Chrome window first (an existing instance swallows the flags; the launcher warns when Chrome exits within 4 s; check `pgrep -af prometheus-chrome`), then `node scripts/launch-chrome.js`. In Forge: Settings → paste the token → Test; sidebar "Open folder…"; connect a provider from the pill.
What needs what: `forge/**` Ctrl+R; `agent-page/**` or `providers/**` rebuild the bundle (`node scripts/build-extension.js`, launcher does it) + extension reload; `background.js/manifest/offscreen/diagnostics` extension reload; `server/**` and plugin server code launcher restart; `plugins/*/client.js` Ctrl+R; after moving files under `forge/` run `node scripts/check-forge-imports.js`.
Tests: `node tests/bridge.test.js` (33, server running), `forge/tests.html` (41, parser/state/permissions only; no UI tests), `node plugins/web-dev/test/run.js` (79, app + extension running, Node 18+), `node scripts/ws-probe.js` (WS end to end). No chrome-driver test yet.
Debugging protocol: follow §2F; ask for real output from the right place (Forge DevTools console, launcher terminal, AI page console `[Prometheus]`/`[Prometheus Dock]` lines, service-worker console, diagnostics dashboard); "the fix did nothing" is often a stale bundle (confirm "[launch] built extension/ai-bundle.js (N bytes)" and an extension reload). Provider-DOM bugs: get real element/class evidence before editing adapters.
Definition of done: expected + failure behaviour defined; relevant regression tests pass and a new test exists when logic changed; the user verified it in the running app; this handoff updated; no unrelated changes.
Path rules for file moves (from the restructure): `chrome.runtime.getURL()` resolves from the extension ROOT; HTML src/href resolve from the HTML file; manifest paths are extension-root relative; the diag worker must stay web-accessible; move shared code out first, update references, verify, only then delete the old shell.

---------------------------------------------------------------------------
## 17. Roadmap

DONE: foundation, push infrastructure, plugin/MCP architecture, Chrome migration and restructure, throttling, web-dev phases 0-9, permission system (phase 18), capture-loss code.
NEXT, in order (finish and verify one step before the next):
1. Apply and test the rev 40 fixes (§18): add tests for processes `output` cursor after tail truncation, `stop` escalation, alive-count cap, `||` blocked, secret-path blocked, trailing-slash project path in `isPathAllowed`, `TRANSPORT_DOWN`/SEND failure when the socket is closed.
2. Verify leftovers: PROMETHEUS.md save after a Chrome restart; a reply ending without a closing fence; project rename keeps its folder; capture-loss detection end to end (reload an AI tab mid-reply; Forge should fail within ~3 s).
3. Resolve git-auto-commit (get `client.js`; confirm commit-per-task vs per-write).
4. 30-minute regression: covered window, hidden AI tab, long reply, memory turn; then update the README.
5. Verify DeepSeek on the Chrome driver (throwaway account only).
6. `tests/chrome-driver.test.js` (timeouts, CMD_RESULT routing, probe).
7. Qwen `startNewChat` hook, then swarm (§19).
8. More MCP servers (SQLite, GitHub, Puppeteer, Blender); API driver for ban-proof DeepSeek (limits/prices UNVERIFIED); Android remote viewer (needs real authentication first).
9. Evidence-gated cleanups and the housekeeping list (§18.3). Packaging undecided (plain Node app + unpacked extension, or a store-listed extension).

---------------------------------------------------------------------------
## 18. Issues, review log, housekeeping

### 18.1 Rev 40 review — fixes (apply with the patch list; each is small and independent)
- `processes.js`: `stop()` deleted the Map entry before its 2 s timer, so the SIGKILL escalation never ran (and the pid left the pidfile); the 3-process cap counted dead entries; `output()` cursor broke once the 60 KB tail window slid.
- Approval gate CSS: `.action-list li {display:flex}` and `max-height:160px` from `style.css` made each gate item lay out sideways and squeezed the diff viewer; the gate CSS existed twice in `codex.css`; diff colours were hard-coded (unreadable on the light theme).
- `permissions.js`: a project path with a trailing slash made every absolute in-project path look "outside"; dead `requestPermission`; `getAdditionalDirs` leaked the live array.
- `ws-transport.js`: SEND_PROMPT was dropped silently when the socket was not open (UI stuck "generating" until the watchdog); no signal when the socket died; stale Electron check.
- `main.js`: commandExecuted handler printed "exit undefined" and threw for blocked commands (root cause of the git-commit rows); an empty Enter resent a stale prompt; stale "Main tab at the very top" wording (Electron-era); modal had no Esc; `lastUserDisplayText` survived a failed send; stale approval gate survived a new manual prompt; Enter during IME composition sent; dead `scrollIntoView` on a hidden element; unused folder-panel import; file-tree indentation was pushed right of the emoji.
- `server.js`: `||` chaining slipped through the chaining block; `cat ~/.ssh/…` and the Prometheus profile/token were readable through whitelisted `cat`/`grep`; `runningJobs` leaked on spawn error.
- `filesystem.js`: manual "Write files" wrote fallback-named blocks (`code-1.txt`). `retrieval.js`: `read_files` of an outside absolute path went to a tool that refuses it. `sections.js`: the AI was never told which outside folders are allowed. `dom.js`: a second `askUser` left the first promise pending forever. `settings.js`: "Link folder" copy still described pre-bridge behaviour; mode labels were confusing. `index.html`: ask dialog ignored themes.

### 18.2 Open issues
P2 Captured replies may lose ``` fences (seen once; suspect `dom-utils.js toMarkdown`, evidence = "FENCE-LOSS evidence" line). Fence loss stops files/commands from running.
P2 `NOISE_CLASS` in `dom-utils.js` uses SUBSTRING matching ("rating" matches "operating"); do not change without evidence (one-liner to collect it is in the old notes: list classes matching action|toolbar|feedback|operate|footer|thinking|reasoning|rating|menu-trigger|dropdown|collapse inside `.response-message-content *, .ds-markdown *`).
P2 Qwen "stuck at generating" after picking one of two replies: if `document.querySelectorAll('.response-choice,.qwen-chat-message-select-turn-message,[class*="response-choice"],[class*="select-turn-message"]').length` > 0 after picking, the comparison selectors are too broad; if 0 get the "Entering SETTLING"/PROBE_DOM lines.
P2 Update-only prompts can make a weak model drift from the output format (mitigations: reminder each turn, full resend every 8, Settings → AI context).
P2 "Tool read_code does not exists." once appeared in chat (not our wording; Qwen's UI may have tried a native function call; the tools text now forbids built-in calling).
P2 `forceComplete` may finish a truncated reply (§8.1). Memory checkpoints can replace a field with a worse one.
P2 SSE/WS tokens in query strings (fine on loopback; revisit before any non-loopback use). Server command whitelist includes interpreters (guardrail only).
P3 `renderChatHistory` rebuilds everything on each message (slow near the 300-message cap). The stall watchdog logic lives inside the 200 ms UI sync loop (`setupComposerState`): move it to its own timer when touching it.
P3 First dock attempt can fail "Could not open sidebar" (proper fix: wait for a sidebar-ready signal). NEW-SESSION detection runs only after connect/dock.
P3 Ctrl+Shift+D is reserved by Chrome, so the `open-diagnostics` command never fires (toolbar icon works); delete or rebind. `send-test-prompt` manifest binding UNVERIFIED.
P3 CAPTCHA detection is a best guess (diagnostic: `[...document.querySelectorAll('iframe')].map(f => f.src)`).
P3 "Load project tree" runs before every typed send and writes a tree into the manifest (stripped from prompts; wasted work when `repo_map` exists). Repo map shows non-code files as "0 lines".
P3 The context builder asks `/api/tools` before the token loads (one harmless 401 at startup). Files over 800 KB cannot be written.
P3 `background.js` `READ_CLIPBOARD` handler is unused (content-chat reads in-page). Stale Electron wording in `dom-utils.js` comments. DeepSeek class-hash fragility (§10).
P3 `web_scenario` has no step/runtime cap; `web_audit/web_responsive` lack the auto-reload settle gate (add only if the race is observed); a bare `wait` step is not a sleep (clarify the description or make it sleep, bounded). Models sometimes pass `{action:'expect', selector, text}` (needs `expression`) or assert absolute counts on a page that already has state; candidate guidance NOT applied.
P3 Drawer opens on every command (including git auto-commits) because `showWorkspaceTerminal` calls `open()`; consider skipping it for `hideTerminal`/background commands once the plugin source is available.
P3 Manual mode double prompt for outside writes (§12). `safety.js` duplicates the server blocklist.

### 18.3 Housekeeping (low risk, between features)
Delete `forge/js/ui/folder-panel.js` and `forge/js/ui/registries/` (not imported), then run `check-forge-imports.js`; delete the `.folder-panel/.fp-*` rules from `panels.css`; delete the dead `#toast` div and its CSS (`toast()` uses `#toastStack`); delete `wire('resizerRight','right')`/`--right-sidebar-width` (no right sidebar), the unused `liveChatPanel` card in `index.html`, and the hidden tool-card rendering + "Run Tool" wiring inside `loadPlugins` (Tools modal replaced it; keep the UI-plugin loading); remove/rebind `open-diagnostics`; move or delete the stray root `Funding.yml`; refresh `docs/STRUCTURE.md`; replace `your-username` placeholders in the README; make `mcp-filesystem` `allowedDirs` match real projects and pin the MCP server version; move `AI_HOSTS` into provider metadata; verify `code-intel check_syntax` uses plain `node` (not `ELECTRON_RUN_AS_NODE`); add a `test:webdev` script and a `web_open dir` test; the codex.css "polish" block at the end fights earlier rules (e.g. `.project-item.active` blue fill vs the inset-line style); pick one when theming is next touched.

---------------------------------------------------------------------------
## 19. Target architecture: agents (not built)

Wanted: provider picker (done); two rows (active agents; what the selected agent operates on = "surfaces", the browser-control plane is the first); a MAIN agent that works alone or coordinates others. Mode 1 (default): same account, extra agents dock to the SAME project but each starts its OWN new chat, the main agent collects replies. Mode 2: account pooling, one Chrome profile per account (own `--user-data-dir`, window, flags, extension; each background must identify its account); several accounts from one IP raise ban risk (opt-in, throwaway first).
Build order: steps 1-4b DONE (registry keyed by agent id, picker, capabilities, auto-dock, per-agent close, `dockStates` Map by tabId, `freshSessionTabs` Set). Step 5 NEXT: relax `closeAll()` in CONNECT_PROVIDER; let a second agent attach to an already-connected provider; Qwen `startNewChat` hook; make Forge's `pendingRequestId/lastCaptureStatus/watch*` per-agent maps; agent list in the UI. Then orchestration tool calls (`spawn_agent/send_to_agent/read_agent_reply` handled in `loop.js`; the driver stays dumb) and a worker prompt template, the surface row, multi-account mode, account pooling (last, highest risk).

---------------------------------------------------------------------------
## 20. History (one line per era)

Phases 0-7 single-file prompt helper → ES-module Forge + MV3 transport + Node bridge. Phase 8 agentic loop. Phase 9 reliability (expect codes, verification, requestId, phase machine, structural completion). Phase 10 nanostores, marked parser, SSE, Qwen dock. Phase 11 IndexedDB, Fastify, adapters as data. Phase 12-13 plugins, tool_calls, MCP. Phase 14 Electron (superseded). 2026-10-31 DeepSeek provider, length-limit recovery, auto-compact. 2026-11-01 code review, provider folders, license. 2026-11-04/06 Forge UI overhaul. 2026-11-07/08 prompt pipeline rebuilt; DeepSeek ban; decision to migrate to real Chrome. 2026-11-14/15 Chrome driver, throttling solved, Electron deleted, restructure. 2026-11-20 TUI handling, bridge file access. 2026-11-21→28 browser control + web-dev phases 0-9. 2026-11-29 permission system (phase 18), approval-gate edit viewer, rev 40 review.