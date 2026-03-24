import type { App } from '@slack/bolt';
import { extractJiraIssueKey, fetchJiraIssue } from '../../services/jira.js';
import { searchRelevantCode } from '../../services/github.js';
import { identifyRelevantKeywords, analyzeIssue } from '../../services/copilot.js';
import { buildAnalysisBlocks, buildErrorBlocks } from '../../services/slack-formatter.js';
import { resolveUserRole } from '../../services/slack-profile.js';
import type { ParsedMessage } from '../../types/index.js';

function parseMessage(text: string): ParsedMessage {
  // Remove the @bot mention (e.g., <@U12345>)
  const cleanText = text.replace(/<@[A-Z0-9]+>/g, '').trim();
  const jiraKey = extractJiraIssueKey(cleanText);
  return {
    text: cleanText,
    jiraUrl: jiraKey,
    imageUrls: [], // populated separately from event files
  };
}

async function downloadImageAsBase64(url: string, botToken: string): Promise<string | null> {
  try {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${botToken}` },
    });
    if (!response.ok) return null;
    const buffer = await response.arrayBuffer();
    return Buffer.from(buffer).toString('base64');
  } catch {
    return null;
  }
}

export function registerMentionHandler(app: App): void {
  app.event('app_mention', async ({ event, say, client }) => {
    const threadTs = 'thread_ts' in event && event.thread_ts ? event.thread_ts : event.ts;
    const channelId = event.channel;

    // Acknowledge immediately with a loading message
    await say({
      thread_ts: threadTs,
      text: '⏳ Analyse en cours… Je consulte le code et génère une réponse avec Claude.',
    });

    try {
      const rawText = 'text' in event && event.text ? event.text : '';
      const parsed = parseMessage(rawText);

      if (!parsed.text) {
        await say({
          thread_ts: threadTs,
          text: '👋 Mentionne-moi avec une description du problème. Ex: `@bot La page panier plante quand on ajoute un produit épuisé`',
        });
        return;
      }

      // Download images if any files were shared
      const images: string[] = [];
      const eventFiles = 'files' in event ? (event.files as Array<{ url_private?: string; mimetype?: string }>) : [];
      const botToken = process.env.SLACK_BOT_TOKEN ?? '';

      for (const file of eventFiles) {
        if (file.mimetype?.startsWith('image/') && file.url_private) {
          const base64 = await downloadImageAsBase64(file.url_private, botToken);
          if (base64) images.push(base64);
        } else if (file.mimetype?.startsWith('video/')) {
          await client.chat.postMessage({
            channel: channelId,
            thread_ts: threadTs,
            text: '⚠️ Les vidéos ne peuvent pas être analysées directement. Partage plutôt des screenshots si possible.',
          });
        }
      }

      // Fetch Jira issue if URL found
      const jiraIssue = parsed.jiraUrl ? await fetchJiraIssue(parsed.jiraUrl) : null;

      // Resolve user role from Slack profile
      const userRole = await resolveUserRole(client, event.user ?? '');

      // Build full problem description (include Jira context in keywords search)
      const fullDescription = jiraIssue
        ? `${parsed.text}\n\nJira ${jiraIssue.key}: ${jiraIssue.summary}\n${jiraIssue.description}`
        : parsed.text;

      // Step 1: Ask Claude which keywords to search in GitHub
      const keywords = await identifyRelevantKeywords(fullDescription);

      // Step 2: Search GitHub repos for relevant code
      const codeSnippets = keywords.length > 0 ? await searchRelevantCode(keywords) : [];

      // Step 3: Full Claude analysis
      const analysis = await analyzeIssue({
        problemDescription: parsed.text,
        jiraIssue,
        codeSnippets,
        images,
        userRole,
      });

      // Step 4: Reply with formatted Block Kit message
      const blocks = buildAnalysisBlocks(analysis, jiraIssue, parsed.text);
      await client.chat.postMessage({
        channel: channelId,
        thread_ts: threadTs,
        text: '🔍 Analyse du problème',
        blocks,
      });
    } catch (err) {
      console.error('[mention handler] Error:', err);
      const errorMessage = err instanceof Error ? err.message : String(err);
      await client.chat.postMessage({
        channel: channelId,
        thread_ts: threadTs,
        text: '❌ Erreur lors de l\'analyse',
        blocks: buildErrorBlocks(errorMessage),
      });
    }
  });
}
