# OC-00 — opencode verification report

**Task:** OC-00 (Appendix F, UV-25). **Date:** 2026-12-09. **Method:** live web verification of the official repo and docs, plus one third-party migration guide. All URLs accessed 2026-12-09. This report is the evidence pointer for the Rev53 tags.

## 1. Identity facts

| Claim | Verdict | Evidence |
| --- | --- | --- |
| MIT license | Confirmed (repo About and `LICENSE`) | https://github.com/anomalyco/opencode |
| Repo identity | Corrected: `anomalyco/opencode` (Anomaly; formerly SST). v2.4.5 released 2026-12-04; default branch `dev` | https://github.com/anomalyco/opencode |
| TypeScript/Bun runtime | Confirmed. Languages: TypeScript 63.2%, MDX 22.7%, Rust 11.9%; `bun.lock`, `bunfig.toml` | https://github.com/anomalyco/opencode |
| Go TUI | Outdated. No Go in language stats. Native Rust CLI/TUI client `packages/cli-rs` (OpenTUI Rust crates) added 2026-11-21; it is a client only | repo commit history |
| Desktop and web UI | Confirmed. Desktop BETA (macOS/Windows/Linux). Web UI served by the same server, password-protected, on by default; loopback default (49374 macOS/Linux/WSL, 28894 Windows); remote access only via consented OpenTunnel relay; mobile app exists | https://opencode.ai/desktop ; https://opencode.ai/docs/cli/web/ |
| 200+ API providers | Confirmed as homepage claim; catalog source is models.dev; older "75+" figure superseded | https://opencode.ai/ ; https://opencode.ai/docs/providers/ |
| OpenCode 2 (new fact) | V2 released about 2026-10-12: rewrite of server, plugin API and SDK; config, agents, skills and AGENTS.md keep working | https://kimaki.dev/blog/opencode-v2-migration |

## 2. Register verdicts

| ID | Verdict | Verified detail | Evidence |
| --- | --- | --- | --- |
| OC-01 | Verified (V2 shape) | Markdown agents at `.opencode/agents/<name>.md` and `~/.config/opencode/agents/`; frontmatter `description`, `mode` (primary/subagent/all), `model`, `permissions`, `steps`, `hidden`, `disabled`; body is the system prompt. Built-ins: `build`, `plan` (primary), `general`, `explore` (subagent). `plan` denies edits except plan files; shell stays permission-controlled | https://opencode.ai/docs/agents/ |
| OC-02 | Verified (V2 shape) | Ordered rules `{action, resource, effect}` with `allow`/`deny`/`ask`, last match wins, `*` and `?` wildcards. Actions include `read`, `edit`, `shell`, `subagent`, `skill`, `webfetch`, `external_directory`, `<server>_<tool>`. Saved approvals: once/always/reject; always never overrides a configured deny. Shell scanner covers Bash, Zsh, sh, PowerShell and extracts subcommands; unanalyzable commands fail when a deny rule exists. Default asks on `.env` reads | https://opencode.ai/docs/permissions/ |
| OC-03 | Verified with caveat | `/undo` `/redo` staged rollback; snapshot before and after each model step; separate internal git object database under the data dir; no commits or branch moves. Filesystem restore requires a git repository; non-git projects get conversation-only undo (issue #38672). Untracked files capped at 2 MiB; ignored files excluded; side effects not reversed | https://opencode.ai/docs/snapshots/ ; https://github.com/anomalyco/opencode/issues/38672 |
| OC-04 | Verified (V2 shape) | `SKILL.md` directories or flat `.md`; sources `.opencode/skills/`, global, `.claude`/`.agents` compatibility; advertise ID+name+description only; load via `skill` tool `{id}`; per-skill permission rules; HTTP catalogs with `index.json`; precedence project over global over built-in; `opencode/autoinvoke` metadata | https://opencode.ai/docs/skills/ |
| OC-05 | Verified (V2 shape) | `.opencode/commands/*.md` (legacy `command/` still read); `$ARGUMENTS` and `$1..$n`; fallback appends args; ``!`shell` `` output injection with an explicit untrusted-argument warning; frontmatter `agent`, `model`, `subagent`; JSON commands; hot reload | https://opencode.ai/docs/commands/ |
| OC-06 | Verified with correction | About 34 built-in servers, some auto-installed; LSP disabled by default; purpose is diagnostics feedback, not a tool suite; `lsp` is not a V2 permission action; docs recommend CLI lint/typecheck over LSP in many projects | https://opencode.ai/docs/lsp/ ; https://github.com/anomalyco/opencode/issues/23566 |
| OC-07 | Verified (V2 shape) | `mcp.servers.<name>` with `type` local/remote; local `command[]`, `cwd`, `environment` with `{env:NAME}`; remote `url`, `headers`, OAuth default on; `disabled` key (not `enabled`); per-tool rules match `<server>_<tool>`; timeouts 30 s startup, 30 s catalog, 12 h execution; protocol probe 2026-07-28; `pool` shared connections; Code Mode default (`codemode: false` lists tools natively); server instructions wrapped in `<mcp_instructions>` | https://opencode.ai/docs/mcp-servers/ |
| OC-08 | Verified (V2 shape) | `Plugin.define({id, setup(ctx)})`; hooks `ctx.tool.hook("execute.before"/"execute.after")`, `ctx.session.hook("prompt"/"context"/"model.request"/"compaction")`, `ctx.permission.hook("evaluate")`, `ctx.shell.hook("create.before")`; `ctx.event.subscribe()`; per-domain transforms; cleanup via returned function; parts server/tui/gui/rpc; disable via `-id` wildcards; npm pinning and ranges with keep-previous-on-load-failure; two policy plugins cannot be disabled | https://opencode.ai/docs/build/plugins/ ; https://opencode.ai/docs/build/plugins/migrate-v1/ |
| OC-09 | Partial | Fork verified: `session.fork({sessionID, before?})`, `session.forked` event, `/fork` UI. Compact verified. Share links not re-verified in V2 | https://opencode.ai/docs/build/api ; https://kimaki.dev/blog/opencode-v2-migration |
| OC-10 | Verified | `AGENTS.md` global plus upward discovery; files combined, not overridden; `CLAUDE.md` fallback; nested files load on read; live updates before the next request; `instructions` config array (files, globs, URLs). No size cap documented | https://opencode.ai/docs/instructions/ |
| OC-11 | Verified | OpenAPI 3.1.0 document; 209 operations, 601 schemas; SDKs generated from it; typed `V2Event` union | https://opencode.ai/docs/build/api |
| OC-12 | Verified | `opencode acp` runs as an ACP agent; listed in the Zed ACP registry (legacy id `opencode-v2`) | https://opencode.ai/docs/cli/acp/ ; https://zed.dev/acp/agent/opencode |
| OC-13 | Verified | Command palette in Desktop and TUI (cross-server search, session-ID jump); theme picker with swatches and live preview; keybinds config | https://opencode.ai/desktop ; https://opencode.ai/docs/cli/keybinds/ |
| OC-14 | Verified | `session.compact` API queues a summary that steers before the next model call; hidden `compaction` agent; `session.compaction.*` events; `compactionTrigger` in the context-usage window | https://opencode.ai/docs/build/api |
| OC-15 | Verified | models.dev catalog; custom `providers` config (openai-compatible package plus `baseURL`); `provider.use` policies; local models supported | https://opencode.ai/docs/providers/ ; https://opencode.ai/docs/policies/ |
| OC-16 | New, verified | Binary `policies` layer: `allow`/`deny` only, never prompts, only tightens; managed and Console policy outrank project config; precedence is inverted versus normal settings | https://opencode.ai/docs/policies/ |

## 3. Corrections that change Prometheus decisions

- **REV-01:** opencode's shadow-git snapshots cannot restore files in non-git projects. Prometheus requires non-git support, so the spike must either init a shadow repo for non-git projects or choose the content-addressed store. This is recorded evidence, not preference.
- **TPL 3.5:** opencode's `plan` and `explore` keep shell permission-controlled. Prometheus's zero-shell rule for read-only roles is stricter and stays justified by INV-10.
- **INV-09 evidence:** issue #8832 (2026-01-15) reports a model deliberately bypassing `deny` via bash. Supports central enforcement and treating shell filtering as a guardrail, never a sandbox.
- **CTX-09:** LSP disabled-by-default with diagnostics-as-feedback is a lighter posture than a full `lsp_*` tool suite; consider it for the plugin default.
- **EXT-06/07:** note the `disabled` key semantics and per-tool permission rules. Code Mode (MCP tools behind a code-execution surface) is API-centric and not a borrow target for browser-chat (INV-08).
- **OC-16** maps to TPL-04/TPL-05 and matches the Lab's judge-outside-the-sandbox philosophy.

## 4. License compatibility (INV-06, 11.4)

MIT confirmed at repo root. MIT allows use, modification and sublicensing provided the copyright and permission notice is retained in copies or substantial portions. Borrowing small, clearly identified pieces into the dual PolyForm project is therefore compatible. Requirements at borrow time: per-file header naming source repo, commit and license; an entry in `THIRD_PARTY_NOTICES.md`; a per-file license check because vendored pieces may differ. Prefer designs, formats and schemas. Prometheus's own license is unchanged.

## 5. Still unverified (UV-29)

- V2 share links (V1 had `/share`; not re-confirmed).
- Whether `cli-rs` is the default TUI or an optional native client.
- Exact provider count (homepage claims 200+; not independently counted).
- Per-file license audit of any code actually borrowed.
- Full V2 hook catalogue beyond the migration table (the Server reference page was not fully audited).