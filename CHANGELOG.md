# Changelog

All notable changes to MacroCode are documented here.

## [1.4.7] — 2027-01-01

Full notes: [`docs/releases/v1.4.7.md`](docs/releases/v1.4.7.md).

### Added
- Canonical thinking levels (`off|minimal|low|medium|high|xhigh|max`) resolved
  per session → per-model default (`provider/modelId`) → global default, and
  clamped to what the model supports. `/thinking [level]` (with `/effort`
  aliases), composer badge and Settings → Parameters (global default,
  per-model defaults, per-level token budgets).
- Live token speed meter: approximate tok/s in the composer meta reconciled
  with real usage, live speed in the active turn footer, a live input/output/
  speed row in Context → Overview, and average speed on completed turns.
- Stats screen analytics: trend strip with clickable daily bars, token
  composition, per-model reliability and latency table (failure rate, p50/p95
  latency and TTFT), period-over-period deltas, share bars, sortable columns,
  model/agent search and CSV/JSON export. Usage events now record real TTFT,
  latency and tool time.
- Per-session diff summary (`+N −M`) in the composer meta.
- Inline diff panels on file-change tool rows with real `+N −M` statistics.
- Tooling: `read_file` / `read_files` line numbers and version hashes;
  `read_files` per-file entries and total byte budget; `edit_file`
  `mode: "append"`, `mode: "replace_lines"`, `replace_all`, `base_hash`
  stale detection and atomic `edits: [...]`.
- Headless CLI (`npm run build:cli` → `dist-cli/macrocode.js`) and Node-only
  `Dockerfile.headless` / `compose.yaml`; shared Tauri/Node `ToolRuntime`.
- Standalone `mobile/` Tauri v2 + React app.
- Offline mode ("model endpoint only") and "disable catalog refresh" switches
  in Settings.
- Real brand logos for Abacus, Amazon Bedrock, Command Code, DeepInfra and Kilo
  Gateway.
- `full-access` command policy now auto-approves file writes; team workers use
  the global agent max-steps setting.

### Changed
- Rust SSE and proxy preserve UTF-8 across chunk boundaries and enable
  `tcp_nodelay`; Anthropic streaming usage includes cache tokens; OpenAI-
  compatible providers retry once without `stream_options` if rejected.
- Provider requests share the Rust HTTP connection pool; delta batching and
  render cadence tightened; MCP servers listed in parallel; session streaming
  updates avoid full message scans; compaction runs in the background with a
  fast summarizer; Anthropic tool definitions carry a prompt-cache breakpoint.
- ACP terminals forward validated environment variables; ACP file writes
  respect the approval mode.
- Node runtime `read_file` matches Rust for CRLF, trailing newlines, 1 MB and
  binary checks.
- READMEs refreshed with hero image and demo GIF; headless CLI section removed.

### Fixed
- `merge_worker` approvals run through the tool executor.
- Worktree concurrency slots hand off directly to waiting workers.
- Scoped workers must pass an explicit `exec` cwd inside their write scope.
- Atomic writes preserve existing file permissions.
- Search-replace preserves `$` patterns and refuses to patch from a partially
  read file.
- Legacy `reasoningEffort` / `reasoningEnabled` params migrate to the new
  thinking-level defaults on first load.
- Duplicate lightning glyph removed from the turn speed label.

## [1.4.6] — 2026-12-29

Full notes: [`docs/releases/v1.4.6.md`](docs/releases/v1.4.6.md).

### Added
- `/perf` application memory breakdown (sessions, text, tool output, reasoning,
  images, extras, localStorage) and Linux process RSS via `memory_report`.
- Redacted local crash reports and `/report` diagnostics.
- Line-level diff previews for `write_file`, `edit_file` and `propose_patch`
  approval cards, with real base content captured for `propose_patch`.
- Multi-root workspace groups in the sidebar and per-root MCP connection pools.
- Team shared task board, run budget limits (tokens and USD), run-scoped worker
  approvals with a delegation journal, ACP agents as team workers and repo team
  definitions from `.macrocode`.
- Brand logos for additional providers and an app-logo fallback for providers
  without a real brand mark.
- Running and pending-approval state indicators on sidebar session rows.

### Changed
- Attached images use content-addressed disk storage and `img:<hash>`
  references; data URLs are resolved only for display, provider requests and
  exports.
- Archived session bodies are lazy-loaded from SQLite summaries and dropped
  from memory after a successful save.
- Bounded memory use: extras, ACP transcripts, image-id cache, MCP pool entries,
  LSP servers, blocking file tasks and stream accumulators have limits or idle
  sweeps.
- `full-access` command policy now auto-approves file writes and delegation
  (except explicit `auto-read`); loosening the policy requires confirmation and
  applies immediately.
- Agent activity moved to the composer prefix ring with a screen-reader live
  region; tool rows are compact status rows.
- Team workers use the global agent max-steps setting.

### Fixed
- Restoring or purging archived sessions handles lazy-loaded bodies safely.
- Approval, ACP and agent policy checks agree on `full-access` write behavior.

### Removed
- MacroCode Review GitHub Actions section from the README.

## [1.4.5] — 2026-12-25

Full notes: [`docs/releases/v1.4.5.md`](docs/releases/v1.4.5.md).

### Added
- Command policy levels (`/permissions off|readonly|ask|auto`): gate shell
  command execution globally from the composer badge, the Settings → Advanced
  mirror or a slash command. Tightening is always instant; loosening asks for
  confirmation. Pending approvals that no longer satisfy the level are locked in
  the UI and re-verified by the agent, on restore, by the ACP bridge and by the
  Rust exec gate.
- Global provider enable/disable in Settings: disabled providers are hidden
  from model selection and guarded at runtime across streaming, agent
  coordination, summarization and Git AI helpers.
- Titlebar fullscreen/maximize controls and the F11 shortcut.

### Changed
- Shell permission is now a separate axis from the write-approval mode;
  `auto-allowlist` only auto-approves allowlisted commands, hard blocks and
  unlisted-command confirmations never loosen at any level.
- Sidebar redesigned with dedicated session rows, row menus and unified
  workspace navigation.
- Team runs now enforce task file scope in the write gate, cap concurrent
  workers per provider, bound verifier rounds and report worker usage.
- Settings modal edits use a testable draft snapshot so fields such as
  disabled providers and command policy are no longer reset on save.
- ACP terminal and execute permissions respect the command policy.
- Repository-wide Prettier/rustfmt formatting and a clippy allowance on
  `prepare_exec`.

### Fixed
- Settings save no longer overwrites persisted fields missing from the draft.

## [1.4.3] — 2026-12-22

Full notes: [`docs/releases/v1.4.3.md`](docs/releases/v1.4.3.md).

### Added
- Thirteen new providers: GitHub Copilot, Abacus.AI, Alibaba (Qwen), Amazon
  Bedrock, Cloudflare AI Gateway, Command Code, DeepInfra, Hugging Face, Kilo
  Gateway, Meta (Llama API), Mistral, Vercel AI Gateway and OpenCode Zen, with
  logos, key links, model discovery and keystore support.
- Full-screen boot splash on the first frame, dark launch background, and a
  reduced-motion and error-boundary safe dismissal lifecycle.
- Per-session composer drafts, right-dock scroll position memory, and
  visibility-aware background animation pausing.
- MacroCode Review GitHub Action docs in all five READMEs and an example
  workflow at `examples/macrocode-review.yml`.

### Changed
- Attached images move to a content-addressed image depot with an LRU budget
  so large screenshots cannot overflow session storage and drop all sessions.
- Streaming and rendering performance: batched text deltas over IPC,
  incremental block-level markdown rendering, cached turns and syntax
  highlighting, shared session insights, parallel MCP/repo context prep,
  background repo context refresh and partial SQLite session writes.
- Bounded background resources: snapshot retention (20 regular, 3 safety
  copies), idle LSP server shutdown, workspace index LRU with watcher cleanup,
  immediate MCP process pruning, and 90-day retention sweep for usage events
  and audit log.

### Fixed
- Boot flow now reliably opens a fresh empty session on launch while keeping
  a session the user selects during startup.

## [1.4.2] — 2026-12-20

Full notes: [`docs/releases/v1.4.2.md`](docs/releases/v1.4.2.md).

### Added
- External agents over ACP (Agent Client Protocol): a Settings tab for agent
  definitions (command, args, env, secrets in the OS keychain) and a right-dock
  ACP pane streaming thoughts, tool calls and plans with a permission queue.
- Team worktree mode: each writable worker gets its own git worktree and
  branch under `.macrocode/worktrees`, commits its work, and the lead merges
  it with an approval-gated merge tool. Abandoned worktrees are found at boot
  and can be discarded from the Team pane.
- "General" sidebar group for folderless chats; they take part in search,
  rename and Tab cycling.
- Appearance settings: hide right-dock tabs, chat backgrounds (11 patterns or
  a user image with opacity/blur), and a motion profile (full/subtle/off) with
  message entrance animations.
- Provider logos in the settings modal, model dropdown, chat model selector and
  model picker.
- Dedicated update screen: one card shows version, date and notes, then a
  progress ring while installing; boot check, `/update` and About share it.

### Changed
- Every launch opens a fresh empty session instead of resuming the previous
  one; old sessions are kept.
- Tool calls and code blocks are restyled flatter; outputs are syntax
  highlighted and code copy becomes a hover icon.
- Toasts animate out with a progress bar and pause on hover/focus; copy buttons
  confirm with a check icon; the dock tab indicator slides between tabs.
- Lazy-loaded heavy surfaces, per-session composer drafts, safer external
  links, improved keyboard/accessibility across pickers, separators and cards.

### Fixed
- Picking a session is no longer overridden by boot, switching from the Agent
  Manager view returns to chat, and a scoped session no longer appears twice in
  the sidebar.

## [1.4.1] — 2026-12-14

Full notes: [`docs/releases/v1.4.1.md`](docs/releases/v1.4.1.md).

### Added
- Settings search now matches individual fields, opens the right tab and
  sub-panel, scrolls to the field and highlights it.
- "Open with its folder" action in session history switches workspace and
  reopens an out-of-scope session.
- New Advanced settings tab for shell allowlist, exec timeout, agent step
  limit and audit logging.
- Reset button for unsaved settings changes; changed tabs are listed in the
  footer and marked with a dot in the side rail.

### Changed
- Sessions are scoped to the open folder: the sidebar lists only the current
  workspace's chats and switching folders returns to that folder's last
  session or opens a clean one. Nothing is deleted; session history keeps
  out-of-scope chats reachable.
- Appearance became the General tab and opens first; the last used tab is
  remembered, and appearance changes preview live before saving.
- Team writes follow the approval mode: `auto-edit` writes directly, `manual`
  writes after the delegate approval, and `auto-read` silently runs writers
  read-only instead of failing. Manual mode no longer blocks saving.
- Saving settings is protected against double clicks, shows progress, and
  disables the close button while running.
- `Ctrl/Cmd+,` opens settings.

## [1.4.0] — 2026-12-13

Full notes: [`docs/releases/v1.4.0.md`](docs/releases/v1.4.0.md).

### Added
- Multi-agent teams with up to four workers (own provider/model/mode) and a
  read-only verifier role, configured from a persistent Team tab in the right
  dock or via `/team` commands.
- Live team monitor: worker phases, individual and global abort, recent runs
  and write-lock status; approval cards name the requesting agent and show
  companion mascots.
- Husky + lint-staged pre-commit hook for Prettier, ESLint and rustfmt.

### Changed
- Delegation is gated by approval in manual mode; no worker starts before the
  task list is approved and the task list is rendered as readable text.
- Writes are serialized per file instead of per workspace, allowing parallel
  edits to different files; write tasks must declare `files`.
- Proposed patches record a content hash and are refused when the file
  changed before application.
- Snapshot checkpoint banner removed from turns; restore and undo remain
  through `/restore`, the Snapshots window and the Artifacts panel.
- Secure random IDs replace `Math.random` fallbacks; CI/release workflows use
  least-privilege permissions and pinned action SHAs.
- Dependency upgrades: React 19, Tauri 2.12.2, GitHub Actions v7 and Rust
  crate updates.
- All five READMEs play the demo GIF inline; links to unpublished docs were
  removed.

## [1.3.5] — 2026-12-10

Full notes: [`docs/releases/v1.3.5.md`](docs/releases/v1.3.5.md).

### Added
- Demo videos attached to the release (Turkish and English, 1080p).
- Built-in skill set expanded: `repo-guide` (now a full repository
  exploration/change discipline), plus `test-first`, `code-review`, `debug`
  and `commit-msg`. Built-ins live in one source file
  (`src/lib/engine/builtinSkills.ts`) and stay opt-in via `@name`.
- The `@` skill suggestion menu marks built-in skills with a localized
  "default" badge so users can tell them apart from files in
  `~/.macrocode/skills`.
- MCP tool schemas are now measured instead of paid for invisibly. Settings →
  MCP shows the token cost of each server's tool definitions (and per tool in
  a tooltip) right in the discovery result, and a one-line warning appears in
  the conversation when the enabled schemas exceed their share of the context
  window (2% of the window, 500–4000 tokens). Tools filtered out by your
  allowlist are not counted, and the same numbers go to the diagnostics log.
- Command history (↑/↓) is now kept **per folder**. A command typed in one
  project no longer shows up in another, so `rm -rf build` or
  `npm run deploy` cannot surface in the wrong repository. Your existing
  single history is carried over to the first folder you open, once — and
  only if that folder has no history of its own yet. `/reset` now clears just
  the current folder's history instead of everything.
- `/compact` reports why nothing was summarized (below threshold, nothing to
  split, empty summary) with the real context numbers, and accepts
  `/compact force` to bypass the threshold. Compaction is refused while a
  response is streaming.
- A pixel mascot in the composer reacts to the agent state (idle, think, type,
  tool, ok, err) next to the activity strip.

### Changed
- Tool and command outputs are now formatted instead of dumped raw: `exec`
  shows a green/red exit-code chip, stdout and a separately tinted `stderr`
  block, line numbers, line/byte counts, copy, and a "show all" expansion for
  long logs; ANSI escapes are stripped and JSON is pretty-printed. Tool rows
  show compact paths (full path on hover) and readable line counts, and
  system/error/warning lines share one aligned, monospace layout.
- Tool-output artifacts now live in the OS temp directory
  (`<TEMP>/macrocode-artifacts/<workspace-key>/`) instead of the repository's
  `.macrocode/tool-outputs` folder, keeping large command outputs out of the
  project tree. Existing legacy artifacts are migrated on startup, and
  `read_file` accepts both the new absolute paths and old
  `.macrocode/tool-outputs/<file>.log` handles.
- Built-in skill instructions are now written in English (model-facing,
  consistent with tool schemas and agent-mode prompts).
- The `[project]` map now lists what each file contains, not just its path
  (`- src/lib/engine/tokens.ts · approxTokens, contextWindowFor`). Summaries
  come from the head of each file (exported symbols, `pub` items, headings,
  or the leading comment) for the most relevant files, and use at most half of
  the map's character budget — the path list itself is never cut for them.
  `/context` reports how many summaries were used.
- Sub-agents no longer spend a summarizing model call just to shrink the
  coordinator's history. If the history does not fit the sub-agent budget
  (5% of the context window, 2k–12k tokens) the oldest messages are dropped
  with an explicit "N messages omitted" note, and tool call/result pairs are
  kept together. The sub-agent's report is capped too, so it cannot trigger
  compaction in the coordinator; a truncated report says so.
- Compaction is decided with the provider's real token usage instead of a
  `chars/4` estimate, matching what the context indicator and `/compact`
  already reported. This avoids both premature summarization (lost detail)
  and late summarization (context limit errors).

## [1.3.4] — 2026-12-08

Full notes: [`docs/releases/v1.3.4.md`](docs/releases/v1.3.4.md).

### Added
- Global skills: `~/.macrocode/skills/<name>/SKILL.md` files loaded with
  `/skill refresh`, invoked by typing `@name` in the composer (suggestion
  menu with the same keys and visuals as the slash menu). Skills live in the
  home directory, not the project folder, so one set works across workspaces;
  Rust `skills_list` resolves the home directory and keeps `SKILL.md` reads
  inside the skills directory (symlink escape rejected).
- `/skill refresh` now appears in the slash-command menu next to `/skill`
  (separate `COMMAND_SPECS` entry), and the `/skill` listing ends with a
  reload hint line.
- Only the skills a message invokes are injected into the system prompt;
  the built-in `repo-guide` skill is now opt-in via `@repo-guide`.
- Unknown `@name` invocations get a hint line before the turn runs.
- Permanent session deletion next to archiving, with confirmations skipped
  for empty sessions.

### Changed
- Skill registry is global and no longer cleared when the workspace root
  changes.
- Shell redesign: titlebar, sidebar, rail, terminal, input bar, dock and
  agent surfaces follow the desktop design language; native window controls
  and a Linux/Wayland titlebar fix.
- Usage statistics rebuilt as plain tables (no chart library) with local-day
  grouping, provider/model filters and loading/error states.
- Task list moved from the chat column to the dock's Overview tab.
- System lines render a plain gutter marker; the `///` mark is stripped for
  display only (`lib/sysMarks.ts`).
- High contrast is off by default.
- Removed the recharts dependency.

### Fixed
- rustfmt violations in the Rust skills tests that failed the Windows and
  Ubuntu CI check jobs.

## [1.3.1] — 2026-12-05

Full notes: [`docs/releases/v1.3.1.md`](docs/releases/v1.3.1.md).

### Added
- Cached workspace index with ignore-file awareness and automatic refresh.
- LSP tools for hover, definitions, references and diagnostics.
- Batched file reads and tool-call matching.

### Changed
- Context panel and session summary improvements, five-language translations.

## [1.3.0] — 2026-12-03

Full notes: [`docs/releases/v1.3.0.md`](docs/releases/v1.3.0.md).

### Added
- Icon rail and grid shell with dock navigation, session history panel and
  turn-based conversation rendering.
- Artifacts dock and Agent Manager with real session and activity data.
- Keyboard-accessible tabs, reduced-motion support and a 100-turn window.

### Changed
- Terminal renders conversation turns while preserving timeline caching,
  search, approvals and scroll behavior.
- Bottom status bar removed; its information remains in the input bar, rail,
  titlebar and dock tabs.
- Obsolete UI prototype files removed.

## [1.2.5] — 2026-11-30

Full notes: [`docs/releases/v1.2.5.md`](docs/releases/v1.2.5.md).

### Changed
- SSE proxies use connect (10 s) and inter-chunk read (300 s) timeouts instead
  of an overall request timeout; MCP has configurable idle (5–600 s) and
  absolute (10 min) limits with progress-based idle resets.
- Retry buffers are isolated per attempt in summarize and Git AI.

### Fixed
- Proxy errors keep their causal chain and are classified as pre-response or
  mid-stream; `/log` shows the root cause instead of a decode message.
- A WebView SSE idle watchdog cancels stalled streams; proxy `{k:'error'}`
  events no longer queue undefined text.
- Agent logs include elapsed time and cause for network failures.

## [1.2.4] — 2026-11-29

Full notes: [`docs/releases/v1.2.4.md`](docs/releases/v1.2.4.md). Versions
1.2.2 and 1.2.3 were skipped.

### Fixed
- Mid-stream network failures are classified by phase and retried safely after
  rolling back per-attempt stream state; the last partial output is preserved
  when all attempts fail.
- Misleading "check your internet" message replaced with distinct localized
  pre-response / mid-stream errors.
- Rust proxy adds a 10 s connect timeout and one safe initial retry, and
  separates pre-response and mid-stream error prefixes.

## [1.2.1] — 2026-11-29

Full notes: [`docs/releases/v1.2.1.md`](docs/releases/v1.2.1.md).

### Added
- Context panel in a resizable right dock with session insights: per-model
  token/cost breakdown, changed files and the current task list.
- `exec_readonly` tool for Plan and Ask modes with a shared `_readOnly`
  allowlist enforced in the frontend policy and by a Rust gate.
- Per-directory `AGENTS.md` guidance files.

### Changed
- Shift+Tab cycles agent modes (ask → plan → build; Alt reverses), locked
  while streaming or while an approval is pending.
- Independent read-only tool calls run in parallel; Plan/Ask prompts batch
  reads and run logs include mode, steps and duration.

### Security
- Read-only shell commands reject side-effecting flags even with approval;
  allowlisted-but-mutating commands still require user confirmation.

## [1.2.0] — 2026-11-28

Full notes: [`docs/releases/v1.2.0.md`](docs/releases/v1.2.0.md).

### Changed
- `/mode`, `/build`, `/plan` and `/ask` are handled in the pure command layer
  with injected context; mode changes are locked while an approval is pending.
- Agent mode validation is centralized; unknown persisted modes fall back to
  `plan` instead of enabling the full Build tool set. Tool lists are derived
  from a single source.

### Fixed
- Restored runs keep their original mode and approvals are re-checked against
  mode restrictions before execution.
- Subagents are genuinely read-only (ask-filtered tools, dedicated prompt,
  deny list including snapshot/plan/todo).
- Plan step IDs derive from the tool call ID, preventing wrong todo completion
  after a second plan call or a restart.

## [1.1.0] — 2026-11-27

Full notes: [`docs/releases/v1.1.0.md`](docs/releases/v1.1.0.md).

### Added
- Session history: archive/restore/permanent-delete with a searchable dialog;
  archived sessions stay out of the sidebar and navigation.
- Parallel conversations: per-session streaming state and abort controllers.
- `/perf [on|off|reset]` report and terminal render metrics; opt-in
  `content-visibility` experiment for long terminal views.

### Changed
- Streaming deltas are batched (40 ms), session persistence to localStorage is
  deferred, and timeline/view-line caches plus narrow store subscriptions keep
  the UI responsive during long answers.
- Rust: blocking work moved to `spawn_blocking`, exec capture capped at 1 MiB
  per stream, HTTP clients reused, keychain reads parallelized, release builds
  use thin LTO and symbol stripping.

### Security
- Fixed workspace escape via predictable patch temp files (B1), unvalidated
  exec file arguments including `eslint`/`tsc` (B2), IPv6 SSRF bypass (B3),
  Git remote/branch option injection (B4) and snapshot manifest path
  traversal (B6).

### Fixed
- Aborting or showing the typing indicator in one conversation no longer
  affects a different streaming session.

## [1.0.1] — 2026-11-23

Maintenance release: repository URLs, badges and the in-app updater now point
to `Geblkc/MacroCode`. Full notes:
[`docs/releases/v1.0.1.md`](docs/releases/v1.0.1.md).

## [1.0.0] — 2026-11-22

First stable release. Full notes: [`docs/releases/v1.0.0.md`](docs/releases/v1.0.0.md).

### Added
- 12 providers (Anthropic, OpenAI, Gemini, Ollama, OpenRouter, DeepSeek, xAI,
  MiniMax, Kimi, GLM, NVIDIA, EVREN) with live model discovery and models.dev
  metadata.
- Approval-first agent mode with workspace jail, blocked paths, MCP tools,
  sub-agents and plan/todo support.
- Project snapshots with safety restore, plus backup/undo for agent edits.
- Built-in Git panel and `/git` commands.
- Token/cost metering, prompt caching, context meter and auto-compaction.
- Five-language UI (en, tr, de, fr, es).

### Changed
- Agent backups are written with sanitized `.bak` names so project test/lint
  tools never pick them up.
- `.macrocode/` is ignored by git, ESLint, Prettier and Vitest.
- Linux packaging script (`scripts/build-linux.sh`) is restored and documented.
- Release notes are read from tracked `docs/releases/vX.Y.Z.md` files.

### Security
- API keys are stored in the OS keychain (Windows Credential Manager, macOS
  Keychain, Linux Secret Service); plaintext `keys.json` values are migrated on
  first launch and the file is deleted. A `0600` local file remains as fallback
  when no keychain is reachable.
- Signed updates, CSP hardening and approval-gated shell execution.

### Fixed
- Tauri IPC argument casing for stream/proxy commands.
- `apply_patch` failed on file names containing spaces or non-ASCII characters.
- CI formatting/lint regressions in Rust and TypeScript.
