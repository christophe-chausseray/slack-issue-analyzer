import type { App } from '@slack/bolt';
import { randomUUID } from 'node:crypto';
import { detectIntent } from '../../utils/intent-detector.js';
import { runAnalysis } from '../pipeline/run-analysis.js';

export function registerThreadReplyHandler(app: App, botUserId: string): void {
  app.message(async ({ message, say, client }) => {
    // Only handle threaded messages (replies), not root messages
    if (!('thread_ts' in message) || !message.thread_ts) return;
    // Ignore messages from the bot itself
    if ('user' in message && message.user === botUserId) return;
    // Ignore bot messages (subtype bot_message) to avoid double-processing app_mention
    if ('subtype' in message && message.subtype) return;
    // Only handle plain user messages
    if (!('text' in message) || !message.text) return;

    const text = message.text;
    const intent = detectIntent(text);
    if (intent.type === 'none') return;

    const channelId = message.channel;
    const threadTs = message.thread_ts;
    const userId = 'user' in message ? (message.user ?? '') : '';
    const requestId = randomUUID().slice(0, 8);

    console.log(`[thread:${requestId}] 💬 intent=${intent.type}${intent.type === 'deepen' ? ` focus="${intent.focusAspect}"` : ''} user=${userId} channel=${channelId}`);

    // Acknowledge immediately
    await say({
      thread_ts: threadTs,
      text: intent.type === 'retry'
        ? '⏳ Je relance l\'analyse…'
        : `⏳ J'approfondis l'analyse sur : _${intent.focusAspect}_…`,
    });

    // Fetch the root message of the thread (the original request)
    let originalText = '';
    let originalFiles: Array<{ url_private?: string; mimetype?: string }> = [];
    let originalUserId = userId;

    try {
      const result = await client.conversations.replies({
        channel: channelId,
        ts: threadTs,
        limit: 5,
        inclusive: true,
      });

      const rootMessage = result.messages?.[0];
      if (rootMessage && 'text' in rootMessage && rootMessage.text) {
        originalText = rootMessage.text;
        originalFiles = ('files' in rootMessage ? rootMessage.files : []) as Array<{ url_private?: string; mimetype?: string }>;
        if ('user' in rootMessage && rootMessage.user) {
          originalUserId = rootMessage.user;
        }
      }
    } catch (err) {
      console.error(`[thread:${requestId}] ❌ Failed to fetch thread root:`, err);
    }

    if (!originalText) {
      await client.chat.postMessage({
        channel: channelId,
        thread_ts: threadTs,
        text: '❌ Impossible de retrouver le message original du thread.',
      });
      return;
    }

    await runAnalysis({
      channelId,
      threadTs,
      originalText,
      files: originalFiles,
      userId: originalUserId,
      client,
      say,
      focusAspect: intent.type === 'deepen' ? intent.focusAspect : undefined,
      requestId,
    });
  });
}
