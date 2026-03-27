import type { App } from '@slack/bolt';
import { randomUUID } from 'node:crypto';
import { analyzeIssue, identifyRelevantKeywords } from '../../services/copilot.js';
import { searchRelevantCode } from '../../services/github.js';
import { extractJiraIssueKey, fetchJiraIssue } from '../../services/jira.js';
import { pullAllRepos } from '../../services/repo-manager.js';
import { extractSentryIssueId, fetchSentryIssue } from '../../services/sentry.js';
import { buildAnalysisBlocks, buildErrorBlocks } from '../../services/slack-formatter.js';
import { resolveUserRole } from '../../services/slack-profile.js';
import { getRepos, resolveReposForMessage } from '../../config.js';
import type { ParsedMessage } from '../../types/index.js';

function parseMessage(text: string): ParsedMessage {
  const cleanText = text.replace(/<@[A-Z0-9]+>/g, '').trim();
  const jiraKey = extractJiraIssueKey(cleanText);
  const sentryRef = extractSentryIssueId(cleanText);
  return {
    text: cleanText,
    jiraUrl: jiraKey,
    sentryRef,
    imageUrls: [],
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
    const requestId = randomUUID().slice(0, 8);
    const threadTs = 'thread_ts' in event && event.thread_ts ? event.thread_ts : event.ts;
    const channelId = event.channel;
    console.log(`[mention:${requestId}] 📨 received from user=${event.user} channel=${channelId}`);

    // Acknowledge immediately with a loading message
    await say({
      thread_ts: threadTs,
      text: '⏳ Analyse en cours… Je consulte le code et génère une réponse avec Copilot.',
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

      // Pull latest code before analysis
      await pullAllRepos();
      console.log(`[mention:${requestId}] 🔄 repos up to date`);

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
      if (images.length > 0) console.log(`[mention:${requestId}] 🖼️  ${images.length} Slack image(s) downloaded`);

      // Fetch Jira issue if URL found
      const jiraIssue = parsed.jiraUrl ? await fetchJiraIssue(parsed.jiraUrl) : null;
      if (!parsed.jiraUrl) console.log(`[mention:${requestId}] ⏭️  no Jira URL`);

      // Fetch Sentry issue if URL found
      const sentryIssue = parsed.sentryRef
        ? await fetchSentryIssue(parsed.sentryRef.org, parsed.sentryRef.issueId)
        : null;
      if (!parsed.sentryRef) console.log(`[mention:${requestId}] ⏭️  no Sentry URL`);

      // Resolve user role from Slack profile
      const userRole = await resolveUserRole(client, event.user ?? '');

      // Build full problem description (include Jira + Sentry context in keywords search)
      let fullDescription = parsed.text;
      if (jiraIssue) {
        fullDescription += `\n\nJira ${jiraIssue.key}: ${jiraIssue.summary}\n${jiraIssue.description}`;
        if (jiraIssue.videoAttachmentNames.length > 0) {
          fullDescription += `\n\nNote: ${jiraIssue.videoAttachmentNames.length} vidéo(s) attachée(s) au ticket Jira (non analysables): ${jiraIssue.videoAttachmentNames.join(', ')}`;
        }
      }
      if (sentryIssue) {
        fullDescription += `\n\nSentry: ${sentryIssue.title}\n${sentryIssue.errorType}: ${sentryIssue.errorValue}\n${sentryIssue.culprit}`;
      }

      // Merge Jira image attachments into the images array (cap at 3 total)
      const allImages = [...images];
      if (jiraIssue) {
        for (const img of jiraIssue.images) {
          if (allImages.length >= 3) break;
          allImages.push(img);
        }
        if (jiraIssue.images.length > 0) console.log(`[mention:${requestId}] 🖼️  ${jiraIssue.images.length} Jira image(s) added (total: ${allImages.length})`);
      }

      // Step 1: Ask Claude which keywords to search in GitHub
      const keywords = await identifyRelevantKeywords(fullDescription, requestId);
      console.log(`[mention:${requestId}] 🔑 keywords: [${keywords.join(', ')}]`);

      // Step 2: Search GitHub repos for relevant code (scoped by project alias if detected)
      const targetRepos = resolveReposForMessage(parsed.text, getRepos());
      const codeSnippets = keywords.length > 0 ? await searchRelevantCode(keywords, targetRepos) : [];
      console.log(`[mention:${requestId}] 📄 ${codeSnippets.length} code snippet(s) found`);

      // Step 3: Full Claude analysis
      const analysis = await analyzeIssue({
        problemDescription: parsed.text,
        jiraIssue,
        sentryIssue,
        codeSnippets,
        images: allImages,
        userRole,
      }, requestId);

      // Step 4: Reply with formatted Block Kit message
      const blocks = buildAnalysisBlocks(analysis, jiraIssue, sentryIssue, parsed.text);
      await client.chat.postMessage({
        channel: channelId,
        thread_ts: threadTs,
        text: '🔍 Analyse du problème',
        blocks,
      });
    } catch (err) {
      console.error(`[mention:${requestId}] ❌ Error:`, err);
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
