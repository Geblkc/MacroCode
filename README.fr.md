<div align="center">
  <img src="public/macrocode-logo.svg" width="110" alt="Logo MacroCode" />
  <h1>MacroCode</h1>
  <p><strong>Un terminal IA sous votre contrôle — apportez votre clé, gardez vos données.</strong></p>
  <p>
    <a href="https://github.com/Geblkc/MacroCode/releases"><img src="https://img.shields.io/github/v/release/Geblkc/MacroCode?label=release&color=0a7ea4" alt="Version" /></a>
    <img src="https://img.shields.io/badge/platform-Linux%20%7C%20Windows%20%7C%20macOS-0a7ea4" alt="Plateforme" />
    <img src="https://img.shields.io/badge/Tauri-v2-24c8db" alt="Tauri v2" />
    <a href="https://github.com/Geblkc/macrocode-action"><img src="https://img.shields.io/badge/GitHub%20Action-MacroCode%20Review-0a7ea4?logo=githubactions&logoColor=white" alt="GitHub Action: MacroCode Review" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-GPL--2.0--only-blue.svg" alt="Licence : GPL-2.0-only" /></a>
  </p>
  <p><a href="README.md">English</a> · <a href="README.tr.md">Türkçe</a> · <a href="README.de.md">Deutsch</a> · <strong>Français</strong> · <a href="README.ru.md">Русский</a></p>
</div>

<img width="960" height="540" alt="Démo de MacroCode — un agent exécute des tests et lit des fichiers" src="design/macrocode-en.gif" />

<p align="center">
  <strong>Démo</strong> (21 secondes) ·
  <a href="https://github.com/Geblkc/MacroCode/releases/download/v1.3.5/macrocode-en.gif">Anglais</a> ·
  <a href="https://github.com/Geblkc/MacroCode/releases/download/v1.3.5/macrocode-tr.gif">Turc</a> ·
  <a href="https://github.com/Geblkc/MacroCode/releases">toutes les versions</a>
</p>

## Qu'est-ce que MacroCode ?

MacroCode est une application open source d'agent de code. Vous désignez un dossier de
projet, décrivez la tâche en texte libre, et l'agent lit votre code, fait des
modifications et exécute des commandes — avec votre approbation avant toute écriture
ou exécution.

## Que peut faire l'application ?

- **Travailler sur votre projet :** lire des fichiers, chercher dans le code, modifier des fichiers et exécuter des commandes shell.
- **Commencer en lecture seule :** `ask` répond simplement aux questions ; `plan` analyse sans rien modifier.
- **Utiliser votre propre fournisseur IA et modèle :** Anthropic, OpenAI, Google Gemini, Ollama, OpenRouter, DeepSeek, xAI, MiniMax, Kimi (Moonshot AI), GLM (Zhipu AI), NVIDIA et EVREN LLM.
- **Annuler les erreurs :** créez un instantané du projet avant un travail risqué et restaurez-le plus tard.
- **Git intégré :** consultez le statut et les diffs, indexez des fichiers, commitez et synchronisez depuis l'application.
- **Conserver vos sessions :** exportez, sauvegardez ou copiez une conversation à tout moment.

## Installation

Téléchargez le paquet correspondant à votre plateforme sur la page
[Releases](https://github.com/Geblkc/MacroCode/releases)
(Linux `.deb` / `.rpm` / `.AppImage`, Windows `.msi` / `.exe`, macOS `.dmg`).

Ou compilez depuis les sources :

```bash
npm install
npm run tauri dev    # application de bureau complète (chaîne Rust + Tauri requise)
npm run build        # vérification des types + build web
```

## Comment l'utiliser

1. **Ajoutez votre clé.** Tapez `/key` (ou ouvrez les **Paramètres**), collez une clé API
   de votre fournisseur et enregistrez. Pour [Ollama](https://ollama.com), une URL locale
   comme `http://localhost:11434` suffit.
2. **Choisissez un modèle.** Utilisez `/model` ou le sélecteur de modèle. Un fournisseur
   apparaît dans les listes une fois sa clé enregistrée.
3. **Ouvrez votre projet.** Tapez `/root` pour choisir un dossier (ou utilisez le menu
   d'espace de travail dans la barre de titre). `/root off` quitte le projet.
4. **Choisissez un mode.** `/mode` — ou `Shift+Tab` dans le champ de saisie — fait défiler :
   `ask` (réponses uniquement) → `plan` (analyse en lecture seule) → `build` (peut modifier des fichiers et exécuter des commandes).
5. **Donnez la tâche.** Écrivez ce que vous voulez en texte libre et appuyez sur Entrée.
   L'agent lit et parcourt votre projet, puis affiche chaque modification de fichier et
   chaque commande sur une carte d'approbation — acceptez-la ou refusez-la là.
6. **Terminez.** Créez un `/snapshot` avant un travail risqué, annulez avec `/undo` ou
   restaurez avec `/restore <id>`, vérifiez l'usage avec `/tokens`, et enregistrez la
   session avec `/export` ou `/backup`.

Tapez `/` pour voir les suggestions de commandes, ou `/help` pour la liste complète.

### Commandes du quotidien

| Ce que vous voulez faire | Commande |
|---|---|
| Ajouter ou changer une clé API | `/key` |
| Changer de fournisseur / modèle | `/provider <nom>`, `/model` |
| Ouvrir un dossier de projet / lister ses fichiers | `/root`, `/files` |
| Changer de mode de code | `/mode`, `/build`, `/plan`, `/ask` |
| Limiter les commandes shell | `/permissions [off\|readonly\|ask\|auto]` |
| Enregistrer un point de restauration / revenir en arrière | `/snapshot`, `/snapshots`, `/restore <id>` |
| Annuler / appliquer une modification en attente | `/undo`, `/apply` |
| Statut Git, diff, commit… | `/git` |
| Voir l'usage des tokens et le coût | `/tokens` |
| Enregistrer ou copier la conversation | `/export`, `/backup`, `/copy` |
| Effacer l'écran / tout recommencer | `/clear`, `/reset` |
| Voir toutes les commandes | `/help` |

### Raccourcis clavier

| Touches | Action |
|---|---|
| `Entrée` | Envoyer le message |
| `↑` `↓` dans le champ de saisie | Historique des commandes |
| `Shift+Tab` (dans le champ de saisie) | Faire défiler `ask → plan → build` |
| `Ctrl+N` | Nouvelle session |
| `Ctrl+Tab` / `Ctrl+Shift+Tab` | Changer de session |
| `Ctrl+F` | Rechercher dans la conversation |

## GitHub Actions — MacroCode Review

MacroCode existe aussi sous forme de GitHub Action pour les revues de pull
requests assistées par IA. Ajoutez votre propre clé de fournisseur comme secret
du dépôt ; l'action lit le diff de la PR via l'API GitHub, demande à votre modèle
des constats concrets et les publie en commentaires de revue en ligne. Elle ne
fait jamais de checkout du code de la PR et ne l'exécute jamais ; aucun serveur
MacroCode ni télémétrie ne s'interpose.

L'action vit dans son propre dépôt :
**[Geblkc/macrocode-action](https://github.com/Geblkc/macrocode-action)** (GPL-2.0-only).

1. Ajoutez une clé de fournisseur comme secret du dépôt, par exemple `ANTHROPIC_API_KEY`.
2. Créez `.github/workflows/review.yml` — voir
   [`examples/macrocode-review.yml`](examples/macrocode-review.yml) :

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

Fournisseurs pris en charge : Anthropic, OpenAI, OpenRouter, DeepSeek, xAI,
Gemini et tout endpoint compatible OpenAI (`custom` + `base-url`). Les PR de forks
reçoivent un jeton en lecture seule ; utilisez `comment-mode: annotations` ou
déclenchez sur `pull_request_target` comme décrit dans le README de l'action.
Toutes les entrées, sorties et limites de coût y sont documentées.

## Licence

MacroCode est publié sous licence **GNU General Public License version 2 uniquement**
(`GPL-2.0-only`) — voir le texte intégral dans [`LICENSE`](LICENSE).
