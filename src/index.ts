import 'dotenv/config';
import { App } from '@slack/bolt';
import { registerMentionHandler } from './bot/handlers/mention.js';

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
  await app.start();
  console.log('⚡ Slack Issue Analyzer Bot is running (Socket Mode)');
})();
