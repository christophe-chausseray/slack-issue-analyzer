import type { WebClient } from '@slack/web-api';
import type { SayFn } from '@slack/bolt';
import { randomUUID } from 'node:crypto';
import { analyzeIssue, identifyRelevantKeywords } from '../../services/copilot.js';
import { searchRelevantCode } from '../../services/github.js';
import { extractJiraIssueKey, fetchJiraIssue } from '../../services/jira.js';
import { pullAllRepos } from '../../services/repo-manager.js';
import { extractSentryIssueId, fetchSentryIssue } from '../../services/sentry.js';
import { buildAnalysisBlocks, buildErrorBlocks } from '../../services/slack-formatter.js';
import { resolveUserRole } from '../../services/slack-profile.js';
import { getRepos, resolveReposForMessage } from '../../config.js';

export interface RunAnalysisParams {
  channelId: string;
  threadTs: string;
  originalText: string;
  files?: Array<{ url_private?: string; mimetype?: string }>;
  userId: string;
  client: WebClient;
  say: SayFn;
  focusAspect?: string;
  requestId?: string;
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

export async function runAnalysis(params: RunAnalysisParams): Promise<void> {
  const { channelId, threadTs, originalText, files = [], userId, client, say, focusAspect } = params;
  const requestId = params.requestId ?? randomUUID().slice(0, 8);

  try {
    // Remove @mentions and trim
    const cleanText = originalText.replace(/<@[A-Z0-9]+>/g, '').trim();

    if (!cleanText) {
      await say({
        thread_ts: threadTs,
        text: '👋 Mentionne-moi avec une description du problème. Ex: `@bot La page panier plante quand on ajoute un produit épuisé`',
      });
      return;
    }

    const jiraKey = extractJiraIssueKey(cleanText);
    const sentryRef = extractSentryIssueId(cleanText);

    await pullAllRepos();
    console.log(`[mention:${requestId}] 🔄 repos up to date`);

    // Download images from Slack files
    const images: string[] = [];
    const botToken = process.env.SLACK_BOT_TOKEN ?? '';

    for (const file of files) {
      if (images.length >= 3) break;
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

    const jiraIssue = jiraKey ? await fetchJiraIssue(jiraKey) : null;
    if (!jiraKey) console.log(`[mention:${requestId}] ⏭️  no Jira URL`);

    const sentryIssue = sentryRef
      ? await fetchSentryIssue(sentryRef.org, sentryRef.issueId)
      : null;
    if (!sentryRef) console.log(`[mention:${requestId}] ⏭️  no Sentry URL`);

    const userRole = await resolveUserRole(client, userId);

    let fullDescription = cleanText;
    if (jiraIssue) {
      fullDescription += `\n\nJira ${jiraIssue.key}: ${jiraIssue.summary}\n${jiraIssue.description}`;
      if (jiraIssue.videoAttachmentNames.length > 0) {
        fullDescription += `\n\nNote: ${jiraIssue.videoAttachmentNames.length} vidéo(s) attachée(s) au ticket Jira (non analysables): ${jiraIssue.videoAttachmentNames.join(', ')}`;
      }
    }
    if (sentryIssue) {
      fullDescription += `\n\nSentry: ${sentryIssue.title}\n${sentryIssue.errorType}: ${sentryIssue.errorValue}\n${sentryIssue.culprit}`;
    }

    // Merge Jira images (cap at 3 total)
    const allImages = [...images];
    if (jiraIssue) {
      for (const img of jiraIssue.images) {
        if (allImages.length >= 3) break;
        allImages.push(img);
      }
      if (jiraIssue.images.length > 0) console.log(`[mention:${requestId}] 🖼️  ${jiraIssue.images.length} Jira image(s) added (total: ${allImages.length})`);
    }

    const keywords = await identifyRelevantKeywords(fullDescription, requestId);
    console.log(`[mention:${requestId}] 🔑 keywords: [${keywords.join(', ')}]`);

    const targetRepos = resolveReposForMessage(cleanText, getRepos());
    const codeSnippets = keywords.length > 0 ? await searchRelevantCode(keywords, targetRepos) : [];
    console.log(`[mention:${requestId}] 📄 ${codeSnippets.length} code snippet(s) found`);

    const analysis = await analyzeIssue({
      problemDescription: cleanText,
      jiraIssue,
      sentryIssue,
      codeSnippets,
      images: allImages,
      userRole,
      focusAspect,
    }, requestId);

    const blocks = buildAnalysisBlocks(analysis, jiraIssue, sentryIssue, cleanText);
    await client.chat.postMessage({
      channel: channelId,
      thread_ts: threadTs,
      text: focusAspect ? `🔬 Analyse approfondie : ${focusAspect}` : '🔍 Analyse du problème',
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
}
