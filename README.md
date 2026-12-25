<div align="center">
  <img src="public/macrocode-logo.svg" width="110" alt="MacroCode logo" />
  <h1>MacroCode</h1>
  <p><strong>Open source coding agent.</strong></p>
  <p>
    <a href="https://github.com/Geblkc/MacroCode/releases"><img src="https://img.shields.io/github/v/release/Geblkc/MacroCode?label=release&color=0a7ea4" alt="Release" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-0a7ea4" alt="Platform" />
    <img src="https://img.shields.io/badge/Tauri-v2-24c8db" alt="Tauri v2" />
    <a href="https://github.com/Geblkc/macrocode-action"><img src="https://img.shields.io/badge/GitHub%20Action-MacroCode%20Review-0a7ea4?logo=githubactions&logoColor=white" alt="GitHub Action: MacroCode Review" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--only-blue.svg" alt="License: GPL-2.0-only" /></a>
  </p>
  <p><strong>English</strong> · <a href="README.tr.md">Türkçe</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <a href="README.ru.md">Русский</a></p>
</div>

<img width="960" height="540" alt="MacroCode demo — an agent run writing tests and reading files" src="design/macrocode-en.gif" />

<p align="center">
  <strong>Demo</strong> (21 seconds) ·
  <a href="https://github.com/Geblkc/MacroCode/releases/download/v1.3.5/macrocode-en.gif">English</a> ·
  <a href="https://github.com/Geblkc/MacroCode/releases/download/v1.3.5/macrocode-tr.gif">Turkish</a> ·
  <a href="https://github.com/Geblkc/MacroCode/releases">all releases</a>
</p>

## What is MacroCode?

MacroCode is an open-source coding agent app. You point it at a project folder,
describe the task in plain text, and the agent reads your code, makes changes and
runs commands — with your approval before anything is written or executed.

## What can it do?

- **Work on your project:** read files, search the codebase, edit files and run shell commands.
- **Start read-only:** `ask` just answers questions; `plan` analyses without changing anything.
- **Use your own AI provider and model:** Anthropic, OpenAI, Google Gemini, Ollama, OpenRouter, DeepSeek, xAI, MiniMax, Kimi (Moonshot AI), GLM (Zhipu AI), NVIDIA and EVREN LLM.
- **Undo mistakes:** take a project snapshot before risky work and restore it later.
- **Git built in:** see status and diffs, stage files, commit and sync from inside the app.
- **Keep sessions:** export, back up or copy a conversation whenever you need it.

## Installation

Download the package for your platform from the
[Releases](https://github.com/Geblkc/MacroCode/releases) page
(Linux `.deb` / `.rpm` / `.AppImage`, Windows `.msi` / `.exe`, macOS `.dmg`).

Or build from source:

```bash
npm install
npm run tauri dev    # the full desktop app (Rust + Tauri toolchain required)
npm run build        # type-check + web build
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
| Change provider / model | `/provider <name>`, `/model` |
| Open a project folder / list its files | `/root`, `/files` |
| Switch coding mode | `/mode`, `/build`, `/plan`, `/ask` |
| Limit shell commands | `/permissions [off\|readonly\|ask\|auto]` |
| Save a restore point / go back | `/snapshot`, `/snapshots`, `/restore <id>` |
| Undo / apply a pending change | `/undo`, `/apply` |
| Git status, diff, commit… | `/git` |
| See token use and cost | `/tokens` |
| Save or copy the conversation | `/export`, `/backup`, `/copy` |
| Clear the screen / start over | `/clear`, `/reset` |
| See every command | `/help` |

### Keyboard shortcuts

| Keys | Action |
|---|---|
| `Enter` | Send the message |
| `↑` `↓` in the input box | Command history |
| `Shift+Tab` (in the input box) | Cycle `ask → plan → build` |
| `Ctrl+N` | New session |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Switch session |
| `Ctrl+F` | Search in the conversation |

## GitHub Actions — MacroCode Review

MacroCode also ships as a GitHub Action for AI pull request reviews. Pass your
own provider key as a repository secret; the action reads the PR diff through the
GitHub API, asks your model for concrete findings and posts them as inline review
comments. It never checks out or executes PR code, and there is no MacroCode
server or telemetry in between.

The action lives in its own repository:
**[Geblkc/macrocode-action](https://github.com/Geblkc/macrocode-action)** (GPL-2.0-only).

1. Add a provider key as a repository secret, for example `ANTHROPIC_API_KEY`.
2. Create `.github/workflows/review.yml` — see
   [`examples/macrocode-review.yml`](examples/macrocode-review.yml):

```yaml
name: review

on:
  pull_request:

permissions:
  contents: read
  pull-requests: write

jobs:
  macrocode:
    runs-on: ubuntu-latest
    steps:
      - uses: Geblkc/macrocode-action@v1
        with:
          api-key: ${{ secrets.ANTHROPIC_API_KEY }}
          provider: anthropic
          model: claude-sonnet-4-5
```

Supported providers: Anthropic, OpenAI, OpenRouter, DeepSeek, xAI, Gemini and any
OpenAI-compatible endpoint (`custom` + `base-url`). Fork PRs receive a read-only
token; use `comment-mode: annotations` or trigger on `pull_request_target` as
described in the action README. Full inputs, outputs and cost controls are
documented there.

## License

MacroCode is licensed under the **GNU General Public License v2.0 only**
(`GPL-2.0-only`) — see [`LICENSE`](LICENSE) for the full text.
