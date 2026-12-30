<div align="center">
  <img src="public/macrocode-logo.svg" width="110" alt="MacroCode logo" />
  <h1>MacroCode</h1>
  <p><strong>Open source coding agent.</strong></p>
  <p>
    <a href="https://github.com/Geblkc/MacroCode/releases"><img src="https://img.shields.io/github/v/release/Geblkc/MacroCode?label=release&color=0a7ea4" alt="Release" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-0a7ea4" alt="Platform" />
    <img src="https://img.shields.io/badge/Tauri-v2-24c8db" alt="Tauri v2" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--only-blue.svg" alt="License: GPL-2.0-only" /></a>
  </p>
  <p><strong>English</strong> · <a href="README.tr.md">Türkçe</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.ru.md">Русский</a></p>
</div>

<img width="800" alt="MacroCode demo — an agent reading a project, editing files and running commands" src="design/macrocode-demo.gif" />

<p align="center"><em>Demo (32 seconds) · <a href="design/MacroCode.mp4">watch the MP4</a></em></p>

<img width="960" alt="MacroCode desktop app — new session screen on v1.4.6" src="design/MacroCode.png" />

## What is MacroCode?

MacroCode is an open-source desktop coding agent. You point it at a project folder,
describe the task in plain text, and the agent reads your code, makes changes and
runs commands — with your approval before anything is written or executed. It runs
locally as a native Tauri app, keeps your API keys in the OS keychain and talks
directly to the AI provider you choose.

## What can it do?

- **Work on your project:** read and search files, edit code, run shell commands and use `exec_readonly` for safe read-only shell inspection.
- **Start read-only:** `ask` just answers questions; `plan` analyses without changing anything; `build` may edit files and run commands. Cycle with `Shift+Tab`.
- **Bring your own provider and model:** Anthropic, OpenAI, Google Gemini, Ollama, OpenRouter, DeepSeek, xAI, MiniMax, Kimi (Moonshot AI), GLM (Zhipu AI), NVIDIA and EVREN LLM — plus any OpenAI-compatible endpoint.
- **Multiple workspaces:** the sidebar groups sessions by project folder; opening a session switches to its workspace.
- **Teams of agents:** add teammates with `/team` and delegate parallel work with optional write access and per-run token/cost budgets.
- **MCP servers:** connect external tools over HTTP/SSE or stdio; every MCP tool call asks for approval.
- **Skills and notes:** register reusable skills from `~/.macrocode/skills/<name>/SKILL.md` and keep persistent project notes with `/note`.
- **Images in chat:** paste with `Ctrl+V` or drag and drop up to 4 images into the prompt.
- **Undo mistakes:** take a project snapshot with `/snapshot` and restore it later with `/restore <id>`.
- **Git built in:** see status and diffs, stage files, commit, pull and push from `/git`.
- **Make it yours:** 5 UI languages (TR/EN/DE/FR/ES), high-contrast mode, custom fonts, backgrounds and themes.
- **Keep sessions:** rename, search, export, back up or copy a conversation whenever you need it.
- **Private by design:** API keys live in the OS keychain; there is no MacroCode server and no telemetry.

## Installation

Download the package for your platform from the
[Releases](https://github.com/Geblkc/MacroCode/releases) page
(Linux `.deb` / `.rpm` / `.AppImage`, Windows `.msi` / `.exe`, macOS `.dmg`).

Or build from source:

```bash
npm install
npm run tauri dev    # the full desktop app (Rust + Tauri toolchain required)
npm run build        # type-check + web build
npm test             # unit tests
```

## How to use it

1. **Add your key.** Type `/key` (or open **Settings**), paste an API key for your
   provider and save. For [Ollama](https://ollama.com), a local URL such as
   `http://localhost:11434` is enough.
2. **Pick a model.** Use `/model` or the model picker. A provider appears in the
   lists once its key is saved.
3. **Open your project.** Type `/root` to choose a folder (or use the workspace
   menu in the titlebar). `/root off` leaves the project again.
4. **Choose a mode.** `/mode` — or press `Shift+Tab` in the input box — cycles:
   `ask` (answers only) → `plan` (read-only analysis) → `build` (may edit files and run commands).
5. **Give the task.** Type what you want in plain text and press Enter. The agent
   reads and searches your project, then shows every file change and command on an
   approval card — accept or reject it there.
6. **Wrap up.** Take a `/snapshot` before risky work, undo with `/undo` or restore
   with `/restore <id>`, check usage with `/tokens`, and save the session with
   `/export` or `/backup`.

Type `/` to see command suggestions, or `/help` for the full list.

### Everyday commands

| What you want to do | Command |
|---|---|
| Add or change an API key | `/key` |
| Change provider / model / effort | `/provider <name>`, `/model`, `/effort` |
| Open a project folder / list its files | `/root`, `/files`, `/context` |
| Switch coding mode | `/mode`, `/build`, `/plan`, `/ask` |
| Limit shell commands | `/permissions [off\|readonly\|ask\|auto]`, `/approval [mode]` |
| Manage teammates | `/team [add\|remove\|clear\|delegate]` |
| Load skills / project note | `/skill`, `/skill refresh`, `/note <text>` |
| Save a restore point / go back | `/snapshot`, `/snapshots`, `/restore <id>` |
| Undo / apply a pending change | `/undo`, `/apply` |
| Git status, diff, commit… | `/git` |
| Compact the context | `/compact [force]` |
| See token use and cost | `/tokens` |
| Save or copy the conversation | `/export`, `/backup`, `/copy` |
| Diagnostics | `/log`, `/audit`, `/report`, `/perf` |
| Clear the screen / start over | `/clear`, `/reset`, `/session` |
| See every command | `/help` |

### Keyboard shortcuts

| Keys | Action |
|---|---|
| `Enter` | Send the message |
| `Shift+Enter` | New line |
| `↑` `↓` in the input box | Command history |
| `Shift+Tab` (in the input box) | Cycle `ask → plan → build` (`Alt+Shift+Tab` backwards) |
| `Ctrl+V` / drag & drop | Attach an image |
| `Ctrl+C` (while streaming) | Cancel the run |
| `Ctrl+N` | New session |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Switch session |
| `Ctrl+F` | Search in the conversation |

## Headless CLI (container)

The same agent engine also runs without a GUI, Tauri or Xvfb as a Node CLI for
benchmarks and containerized automation. It talks only to the model endpoint
you pass, reads the API key from an environment variable and never contacts
models.dev, the updater or any other service.

```bash
npm ci
npm run build:cli                     # → dist-cli/macrocode.js
docker build -f Dockerfile.headless -t macrocode-headless:1.4.6 .
docker run --rm \
  -v "$PWD:/workspace" -w /workspace \
  -e MACROCODE_API_KEY="$MACROCODE_API_KEY" \
  macrocode-headless:1.4.6 \
  --prompt "Complete the task" \
  --provider openai \
  --api-format openai-chat \
  --base-url "$PROXY_URL/v1" \
  --model "$MODEL" \
  --context-window 128000 \
  --max-output-tokens 32768 \
  --auto-approve
```

- **Formats:** `openai-chat`, `anthropic-messages`, `gemini` — each against
  your own `--base-url` proxy.
- **Exit codes:** `0` success, `1` model/API/network/tool error, `2` invalid
  arguments/config, `3` max steps reached, `4` approval required (no
  `--auto-approve`), `130` interrupted.
- **Output:** the final answer goes to stdout, tool logs to stderr; `--json`
  streams JSONL events.
- **Scope:** `read_file`, `list_dir`, `grep`, `glob`, `write_file`,
  `edit_file`, `propose_patch`, `exec`, `exec_readonly`.

Full reference: [`docs/HEADLESS.md`](docs/HEADLESS.md) · install and version
pinning: [`docs/INSTALL.md`](docs/INSTALL.md).

## Configuration & privacy

- **Settings:** providers, models, MCP servers, chat behavior, team budgets, appearance and language live in the tabbed **Settings** window.
- **Key storage:** API keys are kept in the OS keychain (with a local fallback only if no keychain exists) and never leave your machine except to the provider you configured.
- **Approvals:** file writes and shell commands are gated by approval; `/approval` and `/permissions` let you tighten or relax that policy.
- **Mobile:** a separate, independent mobile companion lives in [`mobile/`](mobile/README.md).

## Contributing

See [`CONTRIBUTING.md`](CONTRIBUTING.md) for development setup, coding rules and
the pull request checklist. For security reports, follow [`SECURITY.md`](SECURITY.md).

## License

MacroCode is licensed under the **GNU General Public License v2.0 only**
(`GPL-2.0-only`) — see [`LICENSE`](LICENSE) for the full text. There are no
additional terms restricting benchmark runs or the publication of benchmark
results.
