<div align="center">
  <img src="public/macrocode-logo.svg" width="110" alt="MacroCode logo" />
  <h1>MacroCode</h1>
  <p><strong>Quelloffener Coding-Agent — bring deinen eigenen Schlüssel mit, deine Daten bleiben bei dir.</strong></p>
  <p>
    <a href="https://github.com/Geblkc/MacroCode/releases"><img src="https://img.shields.io/github/v/release/Geblkc/MacroCode?label=release&color=0a7ea4" alt="Release" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-0a7ea4" alt="Plattform" />
    <img src="https://img.shields.io/badge/Tauri-v2-24c8db" alt="Tauri v2" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--only-blue.svg" alt="Lizenz: GPL-2.0-only" /></a>
  </p>
  <p><a href="README.md">English</a> · <a href="README.tr.md">Türkçe</a> · <strong>Deutsch</strong> · <a href="README.fr.md">Français</a> · <a href="README.ru.md">Русский</a></p>
</div>

<img width="800" alt="MacroCode-Demo — ein Agent liest ein Projekt, bearbeitet Dateien und führt Befehle aus" src="design/macrocode-demo.gif" />

<p align="center"><em>Demo (32 Sekunden) · <a href="design/MacroCode.mp4">als MP4 ansehen</a></em></p>

<img width="960" alt="MacroCode-Desktop-App — neuer Session-Bildschirm in v1.4.6" src="design/MacroCode.png" />

## Was ist MacroCode?

MacroCode ist ein quelloffener Desktop-Coding-Agent. Du zeigst auf einen Projektordner,
beschreibst die Aufgabe in normalem Text, und der Agent liest deinen Code, nimmt
Änderungen vor und führt Befehle aus — mit deiner Freigabe, bevor etwas geschrieben oder
ausgeführt wird. Die App läuft lokal als native Tauri-Anwendung, bewahrt deine API-Schlüssel
im Schlüsselbund des Betriebssystems auf und spricht direkt mit dem von dir gewählten Anbieter.

## Was kann die App?

- **An deinem Projekt arbeiten:** Dateien lesen und durchsuchen, Code bearbeiten, Shell-Befehle ausführen und mit `exec_readonly` sicher nur lesend im Terminal nachsehen.
- **Zuerst nur lesend starten:** `ask` beantwortet nur Fragen; `plan` analysiert, ohne etwas zu verändern; `build` darf Dateien bearbeiten und Befehle ausführen. Wechsel mit `Shift+Tab`.
- **Eigenen Anbieter und eigenes Modell nutzen:** 25 eingebaute Anbieter — Anthropic, OpenAI, Google Gemini, Ollama, OpenRouter, DeepSeek, xAI Grok, MiniMax, Kimi (Moonshot AI), GLM (Zhipu AI), NVIDIA, EVREN LLM, GitHub Copilot, Abacus.AI, Alibaba (Qwen), Amazon Bedrock, Cloudflare AI Gateway, Command Code, DeepInfra, Hugging Face, Kilo Gateway, Meta (Llama API), Mistral, Vercel AI Gateway und OpenCode Zen — plus jeder OpenAI-kompatible Endpunkt oder eine eigene Basis-URL.
- **Mehrere Arbeitsbereiche:** Die Seitenleiste gruppiert Sessions nach Projektordner; das Öffnen einer Session wechselt in deren Arbeitsbereich.
- **Agent-Teams:** Mit `/team` Teammitglieder hinzufügen und parallele Arbeit delegieren — optional mit Schreibrechten und Token-/Kostenbudget pro Lauf.
- **MCP-Server:** Externe Werkzeuge über HTTP/SSE oder stdio anbinden; jeder MCP-Werkzeugaufruf fragt um Freigabe.
- **Skills und Notizen:** Wiederverwendbare Skills aus `~/.macrocode/skills/<name>/SKILL.md` laden und mit `/note` dauerhafte Projektnotizen halten.
- **Bilder im Chat:** Mit `Ctrl+V` einfügen oder bis zu 4 Bilder in die Eingabe ziehen.
- **Fehler rückgängig machen:** Mit `/snapshot` eine Momentaufnahme des Projekts erstellen und später mit `/restore <id>` wiederherstellen.
- **Git integriert:** Status und Diffs ansehen, Dateien stagen, committen, pullen und pushen über `/git`.
- **Anpassbar:** 5 Oberflächensprachen (TR/EN/DE/FR/ES), Hochkontrastmodus, eigene Schriften, Hintergründe und Themes.
- **Sessions behalten:** Eine Unterhaltung umbenennen, durchsuchen, exportieren, sichern oder kopieren.
- **Privat by Design:** API-Schlüssel liegen im OS-Schlüsselbund; es gibt keinen MacroCode-Server und keine Telemetrie.

## Installation

Lade ein Paket für deine Plattform von der
[Releases-Seite](https://github.com/Geblkc/MacroCode/releases) herunter
(Linux `.deb` / `.rpm` / `.AppImage`, Windows `.msi` / `.exe`, macOS `.dmg`).

Oder aus dem Quellcode bauen:

```bash
npm install
npm run tauri dev    # vollständige Desktop-App (Rust + Tauri-Toolchain nötig)
npm run build        # Typprüfung + Web-Build
npm test             # Unit-Tests
```

## So benutzt du die App

1. **Schlüssel hinterlegen.** Tippe `/key` (oder öffne die **Einstellungen**), füge einen
   API-Schlüssel deines Anbieters ein und speichere. Für [Ollama](https://ollama.com)
   genügt eine lokale URL wie `http://localhost:11434`.
2. **Modell wählen.** Nutze `/model` oder die Modellauswahl. Ein Anbieter erscheint in
   den Listen, sobald sein Schlüssel gespeichert ist.
3. **Projekt öffnen.** Tippe `/root`, um einen Ordner zu wählen (oder nutze das
   Arbeitsbereichsmenü in der Titelleiste). `/root off` verlässt das Projekt wieder.
4. **Modus wählen.** `/mode` — oder `Shift+Tab` im Eingabefeld — wechselt:
   `ask` (nur Antworten) → `plan` (nur-lesende Analyse) → `build` (darf Dateien bearbeiten und Befehle ausführen).
5. **Aufgabe geben.** Schreibe dein Anliegen in normalem Text und drücke Enter. Der Agent
   liest und durchsucht dein Projekt und zeigt jede Dateiänderung und jeden Befehl auf
   einer Freigabekarte — dort akzeptieren oder ablehnen.
6. **Abschließen.** Vor riskanter Arbeit `/snapshot` nehmen, mit `/undo` rückgängig machen
   oder mit `/restore <id>` wiederherstellen, Nutzung mit `/tokens` prüfen und die Session
   mit `/export` oder `/backup` speichern.

Tippe `/`, um Befehlsvorschläge zu sehen, oder `/help` für die ganze Liste.

### Alltagsbefehle

| Was du tun willst | Befehl |
|---|---|
| API-Schlüssel hinzufügen oder ändern | `/key` |
| Anbieter / Modell / Aufwand wechseln | `/provider <name>`, `/model`, `/effort` |
| Projektordner öffnen / Dateien und Kontext sehen | `/root`, `/files`, `/context` |
| Coding-Modus wechseln | `/mode`, `/build`, `/plan`, `/ask` |
| Shell-Befehle einschränken | `/permissions [off\|readonly\|ask\|auto]`, `/approval [modus]` |
| Teammitglieder verwalten | `/team [add\|remove\|clear\|delegate]` |
| Skills laden / Projektnotiz | `/skill`, `/skill refresh`, `/note <text>` |
| Wiederherstellungspunkt / zurückgehen | `/snapshot`, `/snapshots`, `/restore <id>` |
| Ausstehende Änderung zurücknehmen / anwenden | `/undo`, `/apply` |
| Git-Status, Diff, Commit… | `/git` |
| Kontext verdichten | `/compact [force]` |
| Token-Nutzung und Kosten sehen | `/tokens` |
| Unterhaltung speichern oder kopieren | `/export`, `/backup`, `/copy` |
| Diagnose | `/log`, `/audit`, `/report`, `/perf` |
| Bildschirm leeren / neu starten | `/clear`, `/reset`, `/session` |
| Alle Befehle sehen | `/help` |

### Tastaturkürzel

| Tasten | Aktion |
|---|---|
| `Enter` | Nachricht senden |
| `Shift+Enter` | Neue Zeile |
| `↑` `↓` im Eingabefeld | Befehlsverlauf |
| `Shift+Tab` (im Eingabefeld) | `ask → plan → build` durchschalten (rückwärts: `Alt+Shift+Tab`) |
| `Ctrl+V` / Drag & Drop | Bild anhängen |
| `Ctrl+C` (während des Streams) | Lauf abbrechen |
| `Ctrl+N` | Neue Session |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Session wechseln |
| `Ctrl+F` | In der Unterhaltung suchen |

## Konfiguration & Datenschutz

- **Einstellungen:** Anbieter, Modelle, MCP-Server, Chat-Verhalten, Team-Budgets, Erscheinungsbild und Sprache liegen im tabellarischen **Einstellungen**-Fenster.
- **Schlüsselspeicher:** API-Schlüssel werden im OS-Schlüsselbund gehalten (lokaler Fallback nur ohne Schlüsselbund) und verlassen deinen Rechner nur Richtung deines konfigurierten Anbieters.
- **Freigaben:** Dateischreibvorgänge und Shell-Befehle sind freigabepflichtig; `/approval` und `/permissions` erlauben strengere oder lockerere Regeln.
- **Mobil:** Eine separate, unabhängige mobile Begleit-App liegt in [`mobile/`](mobile/README.md).

## Mitwirken

Entwicklungs-Setup, Code-Regeln und die Pull-Request-Checkliste stehen in
[`CONTRIBUTING.md`](CONTRIBUTING.md). Für Sicherheitsmeldungen folge [`SECURITY.md`](SECURITY.md).

## Lizenz

MacroCode steht unter der **GNU General Public License v2.0 only**
(`GPL-2.0-only`) — den vollständigen Text findest du in [`LICENSE`](LICENSE).
