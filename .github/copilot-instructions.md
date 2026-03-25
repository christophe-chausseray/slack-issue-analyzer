# Copilot Instructions — slack-issue-analyzer

## Commands

```bash
npm run dev        # Start bot locally with hot-reload (tsx watch)
npm run build      # Compile TypeScript → dist/
npm run start      # Run compiled bot (requires npm run build first)
npm run typecheck  # Type-check without emitting (no test suite exists)
```

Requires a `.env` file populated from `.env.example` before running.

## Architecture

Slack bot (Bolt.js Socket Mode) that receives `@mention` events and runs a two-step GitHub Copilot SDK analysis pipeline:

```
@mention (text + optional Jira URL + Sentry URL + images)
  → mention.ts: parse message, download images as base64
  → [optional] jira.ts: fetch Jira issue via REST API
  → [optional] sentry.ts: fetch Sentry issue + latest event (stack trace, breadcrumbs)
  → copilot.ts session 1: identify 3–5 search keywords from problem description
  → github.ts: search code in configured repos (Octokit, read-only)
  → copilot.ts session 2: full analysis with all context → JSON response
  → slack-formatter.ts: render Slack Block Kit message in thread
```

**Entry point:** `src/index.ts` — initializes Bolt app, registers the single mention handler, handles graceful shutdown via `stopClient()`.

**Copilot client** (`src/services/copilot.ts`) is a singleton (`CopilotClient`). Each analysis request creates two short-lived sessions (one for keywords, one for analysis) and calls `session.disconnect()` in `finally` blocks. The system prompt is built once per process from repo READMEs and directory listings, then cached in `cachedContexts`.

**Repo configuration** (`src/config.ts`) is parsed once from `GITHUB_REPOS` (comma-separated `owner/repo` format) and cached. All services call `getRepos()` to get the list.

## Key Conventions

### TypeScript imports use `.js` extensions
Even though source files are `.ts`, all relative imports use `.js` extensions (required for CommonJS output with `moduleResolution: node`):
```ts
import { getRepos } from '../config.js';
```

### Optional integrations silently no-op
Jira, Sentry, and image attachments are optional. If credentials are missing or fetches fail, services return `null` / empty arrays and the pipeline continues without them. Never throw from optional enrichment paths.

### LLM responses are extracted with regex
Both Copilot SDK calls expect structured output. JSON is extracted with a regex before parsing:
```ts
const jsonMatch = text.match(/\[[\s\S]*\]/);   // keywords
const jsonMatch = text.match(/\{[\s\S]*\}/);   // analysis
```
If parsing fails, `analyzeIssue` falls back to returning raw text as `rootCause`.

### `UserRole` drives analysis tone
`slack-profile.ts` classifies the Slack user's profile title as `developer`, `product`, or `unknown`. `copilot.ts` uses this in `buildMissionPrompt()` to produce technical vs. functional responses.

### Slack Block Kit limits
Each `mrkdwn` text block is capped at ~2900 characters to stay within Slack's 3000-char block limit. Apply `.slice(0, 2900)` when building blocks from potentially long strings.

### Error handling in the mention handler
All errors in `mention.ts` are caught at the top level and reported back in-thread via `buildErrorBlocks()`. Never let an unhandled error silently drop the response.

### Environment variables
Required: `SLACK_BOT_TOKEN`, `SLACK_APP_TOKEN`, `GITHUB_TOKEN`, `GITHUB_REPOS`  
Optional: `JIRA_BASE_URL` + `JIRA_EMAIL` + `JIRA_API_TOKEN`, `SENTRY_AUTH_TOKEN` + `SENTRY_BASE_URL` + `SENTRY_ORG`, `COPILOT_MODEL` (default: `claude-sonnet-4.6`)
