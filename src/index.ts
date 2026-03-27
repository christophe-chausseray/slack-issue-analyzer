import 'dotenv/config';
import { App } from '@slack/bolt';
import { registerMentionHandler } from './bot/handlers/mention.js';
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
  console.log('⚡ Slack Issue Analyzer Bot is running (Socket Mode)');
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
