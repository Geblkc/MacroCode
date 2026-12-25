<div align="center">
  <img src="public/macrocode-logo.svg" width="110" alt="MacroCode logo" />
  <h1>MacroCode</h1>
  <p><strong>Ein KI-Terminal unter deiner Kontrolle — Bring Your Own Key, deine Daten bleiben bei dir.</strong></p>
  <p>
    <a href="https://github.com/Geblkc/MacroCode/releases"><img src="https://img.shields.io/github/v/release/Geblkc/MacroCode?label=release&color=0a7ea4" alt="Release" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-0a7ea4" alt="Plattform" />
    <img src="https://img.shields.io/badge/Tauri-v2-24c8db" alt="Tauri v2" />
    <a href="https://github.com/Geblkc/macrocode-action"><img src="https://img.shields.io/badge/GitHub%20Action-MacroCode%20Review-0a7ea4?logo=githubactions&logoColor=white" alt="GitHub Action: MacroCode Review" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--only-blue.svg" alt="Lizenz: GPL-2.0-only" /></a>
  </p>
  <p><a href="README.md">English</a> · <a href="README.tr.md">Türkçe</a> · <strong>Deutsch</strong> · <a href="README.fr.md">Français</a> · <a href="README.ru.md">Русский</a></p>
</div>

<img width="960" height="540" alt="MacroCode-Demo — ein Agent führt Tests aus und liest Dateien" src="design/macrocode-en.gif" />

<p align="center">
  <strong>Demo</strong> (21 Sekunden) ·
  <a href="https://github.com/Geblkc/MacroCode/releases/download/v1.3.5/macrocode-en.gif">Englisch</a> ·
  <a href="https://github.com/Geblkc/MacroCode/releases/download/v1.3.5/macrocode-tr.gif">Türkisch</a> ·
  <a href="https://github.com/Geblkc/MacroCode/releases">alle Releases</a>
</p>

## Was ist MacroCode?

MacroCode ist eine quelloffene Anwendung für einen Coding-Agenten. Du zeigst auf einen
Projektordner, beschreibst die Aufgabe in normalem Text, und der Agent liest deinen Code,
nimmt Änderungen vor und führt Befehle aus — mit deiner Freigabe, bevor etwas geschrieben
oder ausgeführt wird.

## Was kann die App?

- **An deinem Projekt arbeiten:** Dateien lesen, im Code suchen, Dateien bearbeiten und Shell-Befehle ausführen.
- **Zuerst nur lesend starten:** `ask` beantwortet nur Fragen; `plan` analysiert, ohne etwas zu verändern.
- **Deinen eigenen KI-Anbieter und dein Modell nutzen:** Anthropic, OpenAI, Google Gemini, Ollama, OpenRouter, DeepSeek, xAI, MiniMax, Kimi (Moonshot AI), GLM (Zhipu AI), NVIDIA und EVREN LLM.
- **Fehler rückgängig machen:** Vor riskanten Arbeiten eine Momentaufnahme des Projekts erstellen und später wiederherstellen.
- **Git integriert:** Status und Diffs ansehen, Dateien stagen, committen und aus der App heraus synchronisieren.
- **Sessions behalten:** Eine Unterhaltung jederzeit exportieren, sichern oder kopieren.

## Installation

Lade ein Paket für deine Plattform von der
[Releases-Seite](https://github.com/Geblkc/MacroCode/releases) herunter
(Linux `.deb` / `.rpm` / `.AppImage`, Windows `.msi` / `.exe`, macOS `.dmg`).

Oder aus dem Quellcode bauen:

```bash
npm install
npm run tauri dev    # vollständige Desktop-App (Rust + Tauri-Toolchain nötig)
npm run build        # Typprüfung + Web-Build
```

## So benutzt du die App

1. **Schlüssel hinterlegen.** Tippe `/key` (oder öffne die **Einstellungen**), füge einen
   API-Schlüssel deines Anbieters ein und speichere. Für [Ollama](https://ollama.com)
   genügt eine lokale URL wie `http://localhost:11434`.
2. **Modell wählen.** Nutze `/model` oder die Modellauswahl. Ein Anbieter erscheint in
   den Listen, sobald sein Schlüssel gespeichert ist.
3. **Projekt öffnen.** Tippe `/root`, um einen Ordner zu wählen (oder nutze das
   Arbeitsbereichsmenü in der Titelleiste). Mit `/root off` verlässt du das Projekt wieder.
4. **Modus wählen.** `/mode` — oder `Shift+Tab` im Eingabefeld — wechselt im Kreis:
   `ask` (nur Antworten) → `plan` (nur lesende Analyse) → `build` (darf Dateien bearbeiten und Befehle ausführen).
5. **Aufgabe geben.** Schreibe in normalem Text, was du möchtest, und drücke Enter. Der
   Agent liest und durchsucht dein Projekt und zeigt jede Dateiänderung und jeden Befehl
   auf einer Freigabekarte — dort bestätigst oder lehnst du ab.
6. **Abschließen.** Vor riskanten Arbeiten `/snapshot` erstellen, mit `/undo` rückgängig
   machen oder mit `/restore <id>` wiederherstellen, die Nutzung mit `/tokens` prüfen
   und die Session mit `/export` oder `/backup` speichern.

Tippe `/`, um Befehlsvorschläge zu sehen, oder `/help` für die vollständige Liste.

### Befehle für den Alltag

| Was du tun möchtest | Befehl |
|---|---|
| API-Schlüssel hinterlegen oder ändern | `/key` |
| Anbieter / Modell wechseln | `/provider <Name>`, `/model` |
| Projektordner öffnen / Dateien auflisten | `/root`, `/files` |
| Coding-Modus wechseln | `/mode`, `/build`, `/plan`, `/ask` |
| Shell-Befehle einschränken | `/permissions [off\|readonly\|ask\|auto]` |
| Wiederherstellungspunkt speichern / zurückkehren | `/snapshot`, `/snapshots`, `/restore <id>` |
| Ausstehende Änderung rückgängig machen / anwenden | `/undo`, `/apply` |
| Git-Status, Diff, Commit … | `/git` |
| Token-Verbrauch und Kosten ansehen | `/tokens` |
| Unterhaltung speichern oder kopieren | `/export`, `/backup`, `/copy` |
| Bildschirm leeren / neu starten | `/clear`, `/reset` |
| Alle Befehle ansehen | `/help` |

### Tastaturkürzel

| Tasten | Aktion |
|---|---|
| `Enter` | Nachricht senden |
| `↑` `↓` im Eingabefeld | Befehlsverlauf |
| `Shift+Tab` (im Eingabefeld) | `ask → plan → build` durchschalten |
| `Ctrl+N` | Neue Session |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Session wechseln |
| `Ctrl+F` | In der Unterhaltung suchen |

## GitHub Actions — MacroCode Review

MacroCode gibt es auch als GitHub Action für KI-gestützte Pull-Request-Reviews.
Hinterlege deinen eigenen Anbieter-Schlüssel als Repository-Secret; die Action
liest den PR-Diff über die GitHub-API, fragt dein Modell nach konkreten Befunden
und veröffentlicht sie als Inline-Review-Kommentare. Sie checkt PR-Code niemals
aus und führt ihn nicht aus; dazwischen gibt es keinen MacroCode-Server und keine
Telemetrie.

Die Action liegt in einem eigenen Repository:
**[Geblkc/macrocode-action](https://github.com/Geblkc/macrocode-action)** (GPL-2.0-only).

1. Hinterlege einen Anbieter-Schlüssel als Repository-Secret, zum Beispiel `ANTHROPIC_API_KEY`.
2. Erstelle `.github/workflows/review.yml` — siehe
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

Unterstützte Anbieter: Anthropic, OpenAI, OpenRouter, DeepSeek, xAI, Gemini und
jeder OpenAI-kompatible Endpunkt (`custom` + `base-url`). Fork-PRs erhalten ein
schreibgeschütztes Token; nutze `comment-mode: annotations` oder starte den
Workflow mit `pull_request_target`, wie im README der Action beschrieben. Alle
Eingaben, Ausgaben und Kostenbegrenzungen sind dort dokumentiert.

## Lizenz

MacroCode steht unter der **GNU General Public License, Version 2, ausschließlich**
(`GPL-2.0-only`) — vollständiger Text in [`LICENSE`](LICENSE).
