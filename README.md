# Slack Issue Analyzer Bot

Bot Slack générique analysant les problèmes remontés sur vos repositories GitHub via GitHub Copilot SDK (modèle configurable, par défaut ` claude-sonnet-4.6`).

Les repositories sont configurables via la variable d'environnement `GITHUB_REPOS`. Le bot récupère automatiquement le README et la structure de chaque repo au démarrage pour contextualiser ses analyses.

## Utilisation

Mentionner le bot dans n'importe quel channel Slack avec une description libre du problème :

```
@issue-analyzer La page panier plante quand on ajoute un produit épuisé au panier depuis la page catégorie
```

Options supplémentaires :
- **Lien Jira** : coller l'URL de l'issue Jira dans le message pour enrichir l'analyse
- **Lien Sentry** : coller l'URL d'une issue Sentry pour inclure la stack trace, les breadcrumbs et les tags
- **Screenshot** : joindre une image au message pour l'inclure dans l'analyse
- **Vidéo** : non supportée (utiliser des screenshots à la place)

Le bot répond dans le thread avec :
- 📋 Résumé du problème
- 🔎 Cause probable
- 💡 Solution proposée (avec snippets de code)
- 📁 Fichiers concernés
- ⚠️ Points de vigilance

---

## Installation et configuration

### 1. Créer l'application Slack

1. Aller sur [api.slack.com/apps](https://api.slack.com/apps) → **Create New App** → **From scratch**
2. Dans **Socket Mode** → Activer Socket Mode → Générer un **App-Level Token** avec le scope `connections:write` → copier le token (`xapp-...`)
3. Dans **OAuth & Permissions** → ajouter les **Bot Token Scopes** :
   - `app_mentions:read`
   - `channels:history`
   - `chat:write`
   - `files:read`
   - `users.profile:read`
4. Dans **Event Subscriptions** → activer → **Subscribe to bot events** → ajouter `app_mention`
5. Installer l'app dans ton workspace → copier le **Bot User OAuth Token** (`xoxb-...`)
6. Inviter le bot dans les channels souhaités : `/invite @issue-analyzer`

### 2. Créer le token GitHub (read-only)

1. Aller sur [github.com/settings/tokens](https://github.com/settings/tokens) → **Generate new token (classic)**
2. Scopes nécessaires : `repo` (read-only suffit si les repos sont privés) ou `public_repo` si publics
3. Copier le token (`ghp_...`)

### 3. Créer le token Jira (optionnel)

1. Aller sur [id.atlassian.com/manage-profile/security/api-tokens](https://id.atlassian.com/manage-profile/security/api-tokens)
2. Créer un token et copier la valeur

### 4. Variables d'environnement

Copier `.env.example` en `.env` et remplir les valeurs :

```bash
cp .env.example .env
```

```env
SLACK_BOT_TOKEN=xoxb-...
SLACK_APP_TOKEN=xapp-...
GITHUB_TOKEN=ghp_...

# Repos à analyser (comma-separated)
GITHUB_REPOS=keplr-team/mon-marche,keplr-team/mon-marche.fr-app

# Optionnel — Jira
JIRA_BASE_URL=https://keplr.atlassian.net
JIRA_EMAIL=ton-email@keplr.com
JIRA_API_TOKEN=...

# Optionnel — Sentry
SENTRY_AUTH_TOKEN=sntrys_...
SENTRY_BASE_URL=https://sentry.io
SENTRY_ORG=your-org

# Optionnel — Modèle LLM (défaut :  claude-sonnet-4.6)
COPILOT_MODEL= claude-sonnet-4.6
```

---

## Lancer le bot en local

```bash
# 1. Installer les dépendances
npm install

# 2. Configurer les variables d'environnement
cp .env.example .env
# Remplir les tokens dans .env (voir section "Installation et configuration")

# 3. Lancer le bot
npm run dev
```

Le bot se connecte immédiatement à Slack via WebSocket. Teste-le en le mentionnant dans un channel :

```
@issue-analyzer La page panier crash quand on ajoute un produit épuisé
```

> **Pré-requis** : Node.js v20+, npm v10+. L'app Slack doit être créée et configurée au préalable (voir étapes ci-dessus).
> Le bot tourne tant que le terminal est ouvert. Pour l'arrêter : `Ctrl+C`.

---

## Déploiement sur Render (free tier)

1. Créer un compte sur [render.com](https://render.com)
2. **New** → **Background Worker**
3. Connecter le repo GitHub
4. Configurer :
   - **Runtime** : Docker
   - **Instance Type** : Free
5. Ajouter toutes les variables d'environnement dans l'onglet **Environment**
6. **Create Background Worker** → le bot démarre automatiquement

> **Note** : Le bot utilise le **Socket Mode** de Slack (connexion WebSocket sortante), donc aucune URL publique n'est nécessaire. Le Background Worker sur Render ne "spin down" pas comme les Web Services.

---

## Architecture

```
Message Slack (@mention)
  → Parsing (texte + Jira URL + images)
  → [Si Jira URL] Fetch issue Jira
  → [Si images] Téléchargement + fichiers temp
  → Copilot SDK #1 : identifier mots-clés de recherche (modèle configurable via COPILOT_MODEL)
  → GitHub API : search code dans les repos configurés (read-only)
  → Copilot SDK #2 : analyse complète + solution (modèle configurable via COPILOT_MODEL)
  → Réponse formatée (Slack Block Kit) dans le thread
```

```
src/
├── index.ts                    # Entry point (Bolt.js Socket Mode)
├── config.ts                   # Configuration (repos from env)
├── bot/handlers/
│   └── mention.ts              # Gestionnaire @mention
├── services/
│   ├── copilot.ts              # GitHub Copilot SDK (2 sessions)
│   ├── github.ts               # GitHub API read-only (Octokit)
│   ├── jira.ts                 # Jira Cloud REST API
│   ├── sentry.ts               # Sentry API (stack traces, breadcrumbs)
│   ├── slack-formatter.ts      # Slack Block Kit formatter
│   └── slack-profile.ts        # Détection du rôle utilisateur
└── types/
    └── index.ts
```
