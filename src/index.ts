import 'dotenv/config';
import { App } from '@slack/bolt';
import { registerMentionHandler } from './bot/handlers/mention.js';
import { registerThreadReplyHandler } from './bot/handlers/thread-reply.js';
import { stopClient } from './services/copilot.js';
import { initRepos } from './services/repo-manager.js';

function assertEnv(key: string): string {
  const value = process.env[key];
  if (!value) throw new Error(`Missing required environment variable: ${key}`);
  return value;
}

const app = new App({
  token: assertEnv('SLACK_BOT_TOKEN'),
  appToken: assertEnv('SLACK_APP_TOKEN'),
  socketMode: true,
});

registerMentionHandler(app);

(async () => {
  await initRepos();
  await app.start();

  // Resolve bot user ID to filter out the bot's own messages in the thread reply handler
  const authResult = await app.client.auth.test({ token: assertEnv('SLACK_BOT_TOKEN') });
  const botUserId = authResult.user_id as string;
  console.log(`⚡ Slack Issue Analyzer Bot is running (Socket Mode) — bot user ID: ${botUserId}`);

  registerThreadReplyHandler(app, botUserId);
})();

// Graceful shutdown
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    console.log(`\n${signal} received, shutting down…`);
    await stopClient();
    await app.stop();
    process.exit(0);
  });
}

// Graceful shutdown
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    console.log(`\n${signal} received, shutting down…`);
    await stopClient();
    await app.stop();
    process.exit(0);
  });
}
