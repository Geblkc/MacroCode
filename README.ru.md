<div align="center">
  <img src="public/macrocode-logo.svg" width="110" alt="Логотип MacroCode" />
  <h1>MacroCode</h1>
  <p><strong>ИИ-терминал под вашим контролем — свой ключ, свои данные.</strong></p>
  <p>
    <a href="https://github.com/Geblkc/MacroCode/releases"><img src="https://img.shields.io/github/v/release/Geblkc/MacroCode?label=release&color=0a7ea4" alt="Релиз" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-0a7ea4" alt="Платформа" />
    <img src="https://img.shields.io/badge/Tauri-v2-24c8db" alt="Tauri v2" />
    <a href="https://github.com/Geblkc/macrocode-action"><img src="https://img.shields.io/badge/GitHub%20Action-MacroCode%20Review-0a7ea4?logo=githubactions&logoColor=white" alt="GitHub Action: MacroCode Review" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--only-blue.svg" alt="Лицензия: GPL-2.0-only" /></a>
  </p>
  <p><a href="README.md">English</a> · <a href="README.tr.md">Türkçe</a> · <a href="README.de.md">Deutsch</a> · <a href="README.fr.md">Français</a> · <strong>Русский</strong></p>
</div>

<img width="960" height="540" alt="Демо MacroCode — агент запускает тесты и читает файлы" src="design/macrocode-en.gif" />

<p align="center">
  <strong>Демо</strong> (21 секунда) ·
  <a href="https://github.com/Geblkc/MacroCode/releases/download/v1.3.5/macrocode-en.gif">Английский</a> ·
  <a href="https://github.com/Geblkc/MacroCode/releases/download/v1.3.5/macrocode-tr.gif">Турецкий</a> ·
  <a href="https://github.com/Geblkc/MacroCode/releases">все релизы</a>
</p>

## Что такое MacroCode?

MacroCode — приложение с открытым исходным кодом для агентного программирования.
Вы указываете папку проекта, описываете задачу обычным текстом, и агент читает ваш
код, вносит изменения и запускает команды — с вашего одобрения, прежде чем что-то
записать или выполнить.

## Что умеет приложение?

- **Работать над вашим проектом:** читать файлы, искать по коду, редактировать файлы и запускать команды shell.
- **Начинать в режиме только чтения:** `ask` только отвечает на вопросы; `plan` анализирует, ничего не меняя.
- **Использовать вашего провайдера ИИ и вашу модель:** Anthropic, OpenAI, Google Gemini, Ollama, OpenRouter, DeepSeek, xAI, MiniMax, Kimi (Moonshot AI), GLM (Zhipu AI), NVIDIA и EVREN LLM.
- **Отменять ошибки:** создать снимок проекта перед рискованной работой и восстановить его позже.
- **Встроенный Git:** смотреть статус и diff, индексировать файлы, делать commit и синхронизироваться из приложения.
- **Сохранять сессии:** в любой момент экспортировать, сохранять резервную копию или копировать разговор.

## Установка

Скачайте пакет для своей платформы на странице
[Releases](https://github.com/Geblkc/MacroCode/releases)
(Linux `.deb` / `.rpm` / `.AppImage`, Windows `.msi` / `.exe`, macOS `.dmg`).

Или соберите из исходников:

```bash
npm install
npm run tauri dev    # полнофункциональное настольное приложение (нужны Rust и инструментарий Tauri)
npm run build        # проверка типов + веб-сборка
```

## Как пользоваться

1. **Добавьте свой ключ.** Введите `/key` (или откройте **Настройки**), вставьте
   API-ключ вашего провайдера и сохраните. Для [Ollama](https://ollama.com)
   достаточно локального URL, например `http://localhost:11434`.
2. **Выберите модель.** Используйте `/model` или выбор модели. Провайдер появляется
   в списках после сохранения его ключа.
3. **Откройте ваш проект.** Введите `/root`, чтобы выбрать папку (или используйте
   меню рабочей области в заголовке). `/root off` — выйти из проекта.
4. **Выберите режим.** `/mode` — или `Shift+Tab` в поле ввода — циклически переключает:
   `ask` (только ответы) → `plan` (анализ только для чтения) → `build` (может редактировать файлы и запускать команды).
5. **Дайте задачу.** Напишите обычным текстом, что нужно, и нажмите Enter. Агент
   читает и ищет по вашему проекту, а затем показывает каждое изменение файла и
   каждую команду на карточке подтверждения — примите её или отклоните там.
6. **Завершите работу.** Перед рискованной работой создайте `/snapshot`, отмените
   через `/undo` или восстановите через `/restore <id>`, проверьте использование через
   `/tokens` и сохраните сессию через `/export` или `/backup`.

Введите `/`, чтобы увидеть подсказки команд, или `/help` — для полного списка.

### Повседневные команды

| Что вы хотите сделать | Команда |
|---|---|
| Добавить или изменить API-ключ | `/key` |
| Сменить провайдера / модель | `/provider <имя>`, `/model` |
| Открыть папку проекта / показать его файлы | `/root`, `/files` |
| Сменить режим программирования | `/mode`, `/build`, `/plan`, `/ask` |
| Ограничить команды shell | `/permissions [off\|readonly\|ask\|auto]` |
| Сохранить точку восстановления / вернуться назад | `/snapshot`, `/snapshots`, `/restore <id>` |
| Отменить / применить ожидающее изменение | `/undo`, `/apply` |
| Статус Git, diff, commit… | `/git` |
| Посмотреть использование токенов и стоимость | `/tokens` |
| Сохранить или скопировать разговор | `/export`, `/backup`, `/copy` |
| Очистить экран / начать заново | `/clear`, `/reset` |
| Посмотреть все команды | `/help` |

### Сочетания клавиш

| Клавиши | Действие |
|---|---|
| `Enter` | Отправить сообщение |
| `↑` `↓` в поле ввода | История команд |
| `Shift+Tab` (в поле ввода) | Цикл `ask → plan → build` |
| `Ctrl+N` | Новая сессия |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Переключить сессию |
| `Ctrl+F` | Поиск по разговору |

## GitHub Actions — MacroCode Review

MacroCode также доступен в виде GitHub Action для ИИ-ревью pull request'ов.
Укажите ключ вашего провайдера как секрет репозитория; action читает diff PR
через GitHub API, запрашивает у вашей модели конкретные замечания и публикует их
как комментарии к строкам ревью. Он никогда не выгружает и не выполняет код PR;
между ними нет сервера MacroCode и телеметрии.

Action находится в отдельном репозитории:
**[Geblkc/macrocode-action](https://github.com/Geblkc/macrocode-action)** (GPL-2.0-only).

1. Добавьте ключ провайдера как секрет репозитория, например `ANTHROPIC_API_KEY`.
2. Создайте `.github/workflows/review.yml` — см.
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

Поддерживаемые провайдеры: Anthropic, OpenAI, OpenRouter, DeepSeek, xAI, Gemini
и любой OpenAI-совместимый endpoint (`custom` + `base-url`). PR из форков
получают токен только для чтения; используйте `comment-mode: annotations` или
запускайте по `pull_request_target`, как описано в README action. Все входы,
выходы и ограничения стоимости документированы там.

## Лицензия

MacroCode распространяется по лицензии **GNU General Public License, версия 2, только
её** (`GPL-2.0-only`) — полный текст в [`LICENSE`](LICENSE).
