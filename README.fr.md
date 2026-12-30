<div align="center">
  <img src="public/macrocode-logo.svg" width="110" alt="MacroCode logo" />
  <h1>MacroCode</h1>
  <p><strong>Agent de codage open source — apportez votre propre clé, gardez vos données.</strong></p>
  <p>
    <a href="https://github.com/Geblkc/MacroCode/releases"><img src="https://img.shields.io/github/v/release/Geblkc/MacroCode?label=release&color=0a7ea4" alt="Version" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-0a7ea4" alt="Plateforme" />
    <img src="https://img.shields.io/badge/Tauri-v2-24c8db" alt="Tauri v2" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--only-blue.svg" alt="Licence : GPL-2.0-only" /></a>
  </p>
  <p><a href="README.md">English</a> · <a href="README.tr.md">Türkçe</a> · <a href="README.de.md">Deutsch</a> · <strong>Français</strong> · <a href="README.ru.md">Русский</a></p>
</div>

<img width="800" alt="Démo MacroCode — un agent lit un projet, modifie des fichiers et exécute des commandes" src="design/macrocode-demo.gif" />

<p align="center"><em>Démo (32 secondes) · <a href="design/MacroCode.mp4">voir la vidéo MP4</a></em></p>

<img width="960" alt="Application de bureau MacroCode — écran de nouvelle session en v1.4.6" src="design/MacroCode.png" />

## Qu'est-ce que MacroCode ?

MacroCode est un agent de codage de bureau open source. Vous désignez un dossier de
projet, décrivez la tâche en texte clair, et l'agent lit votre code, effectue des
modifications et exécute des commandes — avec votre accord avant toute écriture ou
exécution. L'application tourne en local comme app native Tauri, conserve vos clés API
dans le trousseau du système et dialogue directement avec le fournisseur que vous choisissez.

## Que sait-il faire ?

- **Travailler sur votre projet :** lire et chercher les fichiers, modifier le code, exécuter des commandes shell et inspecter le terminal en lecture seule avec `exec_readonly`.
- **Commencer en lecture seule :** `ask` répond simplement aux questions ; `plan` analyse sans rien changer ; `build` peut modifier des fichiers et exécuter des commandes. Basculez avec `Shift+Tab`.
- **Votre fournisseur et votre modèle :** 25 fournisseurs intégrés — Anthropic, OpenAI, Google Gemini, Ollama, OpenRouter, DeepSeek, xAI Grok, MiniMax, Kimi (Moonshot AI), GLM (Zhipu AI), NVIDIA, EVREN LLM, GitHub Copilot, Abacus.AI, Alibaba (Qwen), Amazon Bedrock, Cloudflare AI Gateway, Command Code, DeepInfra, Hugging Face, Kilo Gateway, Meta (Llama API), Mistral, Vercel AI Gateway et OpenCode Zen — plus tout point de terminaison compatible OpenAI ou URL de base personnalisée.
- **Plusieurs espaces de travail :** la barre latérale regroupe les sessions par dossier de projet ; ouvrir une session bascule vers son espace de travail.
- **Équipes d'agents :** ajoutez des coéquipiers avec `/team` et déléguez du travail en parallèle, avec droit d'écriture optionnel et budgets jetons/coût par exécution.
- **Serveurs MCP :** connectez des outils externes via HTTP/SSE ou stdio ; chaque appel d'outil MCP demande votre accord.
- **Skills et notes :** chargez des compétences réutilisables depuis `~/.macrocode/skills/<nom>/SKILL.md` et gardez des notes de projet persistantes avec `/note`.
- **Images dans le chat :** collez avec `Ctrl+V` ou glissez jusqu'à 4 images dans l'invite.
- **Annuler les erreurs :** créez un instantané du projet avec `/snapshot` et restaurez-le plus tard avec `/restore <id>`.
- **Git intégré :** statut et diffs, indexation, commit, pull et push depuis `/git`.
- **Personnalisable :** 5 langues d'interface (TR/EN/DE/FR/ES), mode contraste élevé, polices, arrière-plans et thèmes personnalisés.
- **Conserver les sessions :** renommer, rechercher, exporter, sauvegarder ou copier une conversation.
- **Privé par conception :** les clés API restent dans le trousseau du système ; pas de serveur MacroCode, pas de télémétrie.

## Installation

Téléchargez le paquet pour votre plateforme depuis la page
[Releases](https://github.com/Geblkc/MacroCode/releases)
(Linux `.deb` / `.rpm` / `.AppImage`, Windows `.msi` / `.exe`, macOS `.dmg`).

Ou compilez depuis les sources :

```bash
npm install
npm run tauri dev    # l'application de bureau complète (chaîne Rust + Tauri requise)
npm run build        # vérification des types + build web
npm test             # tests unitaires
```

## Mode d'emploi

1. **Ajoutez votre clé.** Tapez `/key` (ou ouvrez les **Paramètres**), collez une clé API
   pour votre fournisseur et enregistrez. Pour [Ollama](https://ollama.com), une URL
   locale comme `http://localhost:11434` suffit.
2. **Choisissez un modèle.** Utilisez `/model` ou le sélecteur de modèle. Un fournisseur
   apparaît dans les listes dès que sa clé est enregistrée.
3. **Ouvrez votre projet.** Tapez `/root` pour choisir un dossier (ou utilisez le menu
   d'espace de travail dans la barre de titre). `/root off` quitte le projet.
4. **Choisissez un mode.** `/mode` — ou `Shift+Tab` dans la zone de saisie — fait tourner :
   `ask` (réponses uniquement) → `plan` (analyse en lecture seule) → `build` (peut modifier les fichiers et exécuter des commandes).
5. **Donnez la tâche.** Écrivez ce que vous voulez en texte clair et appuyez sur Entrée.
   L'agent lit et parcourt votre projet, puis montre chaque modification de fichier et
   chaque commande sur une carte d'approbation — acceptez ou refusez-y.
6. **Terminez.** Prenez un `/snapshot` avant un travail risqué, annulez avec `/undo` ou
   restaurez avec `/restore <id>`, consultez l'usage avec `/tokens` et enregistrez la
   session avec `/export` ou `/backup`.

Tapez `/` pour voir les suggestions de commandes, ou `/help` pour la liste complète.

### Commandes courantes

| Ce que vous voulez faire | Commande |
|---|---|
| Ajouter ou modifier une clé API | `/key` |
| Changer de fournisseur / modèle / effort | `/provider <nom>`, `/model`, `/effort` |
| Ouvrir un dossier / voir les fichiers et le contexte | `/root`, `/files`, `/context` |
| Changer de mode de codage | `/mode`, `/build`, `/plan`, `/ask` |
| Limiter les commandes shell | `/permissions [off\|readonly\|ask\|auto]`, `/approval [mode]` |
| Gérer les coéquipiers | `/team [add\|remove\|clear\|delegate]` |
| Charger des skills / note de projet | `/skill`, `/skill refresh`, `/note <texte>` |
| Point de restauration / revenir en arrière | `/snapshot`, `/snapshots`, `/restore <id>` |
| Annuler / appliquer une modification en attente | `/undo`, `/apply` |
| Statut Git, diff, commit… | `/git` |
| Compacter le contexte | `/compact [force]` |
| Voir l'usage des jetons et le coût | `/tokens` |
| Enregistrer ou copier la conversation | `/export`, `/backup`, `/copy` |
| Diagnostic | `/log`, `/audit`, `/report`, `/perf` |
| Effacer l'écran / recommencer | `/clear`, `/reset`, `/session` |
| Voir toutes les commandes | `/help` |

### Raccourcis clavier

| Touches | Action |
|---|---|
| `Enter` | Envoyer le message |
| `Shift+Enter` | Nouvelle ligne |
| `↑` `↓` dans la zone de saisie | Historique des commandes |
| `Shift+Tab` (dans la zone de saisie) | Cycler `ask → plan → build` (inverse : `Alt+Shift+Tab`) |
| `Ctrl+V` / glisser-déposer | Joindre une image |
| `Ctrl+C` (pendant le streaming) | Annuler l'exécution |
| `Ctrl+N` | Nouvelle session |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Changer de session |
| `Ctrl+F` | Rechercher dans la conversation |

## Configuration et confidentialité

- **Paramètres :** fournisseurs, modèles, serveurs MCP, comportement du chat, budgets d'équipe, apparence et langue se trouvent dans la fenêtre **Paramètres** à onglets.
- **Stockage des clés :** les clés API sont conservées dans le trousseau du système (repli local uniquement sans trousseau) et ne quittent votre machine que vers le fournisseur configuré.
- **Approbations :** les écritures de fichiers et commandes shell requièrent une approbation ; `/approval` et `/permissions` permettent de durcir ou d'assouplir la politique.
- **Mobile :** une application mobile compagnon, séparée et indépendante, vit dans [`mobile/`](mobile/README.md).

## Contribuer

Voir [`CONTRIBUTING.md`](CONTRIBUTING.md) pour l'installation de développement, les
règles de code et la liste de vérification des pull requests. Pour les signalements de
sécurité, suivez [`SECURITY.md`](SECURITY.md).

## Licence

MacroCode est distribué sous **GNU General Public License v2.0 only**
(`GPL-2.0-only`) — voir [`LICENSE`](LICENSE) pour le texte complet.
