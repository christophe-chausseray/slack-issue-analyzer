import type { WebClient } from '@slack/web-api';
import type { UserRole } from '../types/index.js';

const DEV_KEYWORDS = [
  'dev', 'developer', 'développeur', 'développeuse',
  'engineer', 'ingénieur', 'ingénieure',
  'frontend', 'backend', 'fullstack', 'full-stack', 'full stack',
  'software', 'sre', 'devops', 'tech lead', 'lead dev',
  'cto', 'architecte', 'architect',
  'mobile', 'ios', 'android', 'react', 'node',
];

const PRODUCT_KEYWORDS = [
  'product', 'produit',
  'pm', 'product manager', 'product owner', 'po',
  'chef de produit', 'responsable produit',
  'ux', 'designer', 'design',
  'cpo', 'head of product',
  'business', 'qa', 'quality', 'testeur', 'testeuse',
];

function classifyRole(title: string): UserRole {
  const normalized = title.toLowerCase().trim();
  if (!normalized) return 'unknown';

  const isDev = DEV_KEYWORDS.some((kw) => normalized.includes(kw));
  const isProduct = PRODUCT_KEYWORDS.some((kw) => normalized.includes(kw));

  if (isDev && !isProduct) return 'developer';
  if (isProduct && !isDev) return 'product';
  // If both match (e.g. "Product Engineer"), prefer developer
  if (isDev && isProduct) return 'developer';
  return 'unknown';
}

export async function resolveUserRole(client: WebClient, userId: string): Promise<UserRole> {
  try {
    const result = await client.users.profile.get({ user: userId });
    const title = result.profile?.title ?? '';
    const role = classifyRole(title);
    console.log(`[slack-profile] User ${userId} title="${title}" → role=${role}`);
    return role;
  } catch (err) {
    console.warn('[slack-profile] Failed to fetch user profile:', err);
    return 'unknown';
  }
}
