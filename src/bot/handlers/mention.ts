import type { App } from '@slack/bolt';
import { randomUUID } from 'node:crypto';
import { runAnalysis } from '../pipeline/run-analysis.js';

export function registerMentionHandler(app: App): void {
  app.event('app_mention', async ({ event, say, client }) => {
    const requestId = randomUUID().slice(0, 8);
    const threadTs = 'thread_ts' in event && event.thread_ts ? event.thread_ts : event.ts;
    const channelId = event.channel;
    console.log(`[mention:${requestId}] 📨 received from user=${event.user} channel=${channelId}`);

    await say({
      thread_ts: threadTs,
      text: '⏳ Analyse en cours… Je consulte le code et génère une réponse avec Copilot.',
    });

    const rawText = 'text' in event && event.text ? event.text : '';
    const files = 'files' in event ? (event.files as Array<{ url_private?: string; mimetype?: string }>) : [];

    await runAnalysis({
      channelId,
      threadTs,
      originalText: rawText,
      files,
      userId: event.user ?? '',
      client,
      say,
      requestId,
    });
  });
}

