export interface RepoConfig {
  owner: string;
  repo: string;
}

/**
 * Maps repo names to the alias keywords users can type in Slack messages (case-insensitive).
 * Add keywords to a repo's array to expand its trigger words.
 * Add a new entry to support a new repo without touching any other code.
 */
export const PROJECT_ALIASES: Record<string, string[]> = {
  'mon-marche': ['ecom'],
  'mon-marche.fr-app': ['mcom'],
};

/**
 * Returns repos to search based on aliases found in the message text (case-insensitive).
 * Falls back to all configured repos when no alias is detected.
 */
export function resolveReposForMessage(text: string, allRepos: RepoConfig[]): RepoConfig[] {
  const matchedRepoNames = new Set<string>();

  for (const [repoName, aliases] of Object.entries(PROJECT_ALIASES)) {
    for (const alias of aliases) {
      const pattern = new RegExp(`\\b${alias}\\b`, 'i');
      if (pattern.test(text)) {
        matchedRepoNames.add(repoName);
        break;
      }
    }
  }

  if (matchedRepoNames.size === 0) return allRepos;

  const filtered = allRepos.filter((r) => matchedRepoNames.has(r.repo));
  if (filtered.length === 0) return allRepos; // alias matched but repos not configured — fallback

  console.log(`[config] Alias match → restricting search to: ${filtered.map((r) => r.repo).join(', ')}`);
  return filtered;
}

function parseRepos(): RepoConfig[] {
  const envRepos = process.env.GITHUB_REPOS;
  if (!envRepos) return [];

  return envRepos.split(',').map((entry) => {
    const trimmed = entry.trim();
    const [owner, repo] = trimmed.split('/');
    if (!owner || !repo) {
      throw new Error(`Invalid repo format: "${trimmed}". Expected "owner/repo".`);
    }
    return { owner, repo };
  });
}

let cachedRepos: RepoConfig[] | null = null;

export function getRepos(): RepoConfig[] {
  if (!cachedRepos) {
    cachedRepos = parseRepos();
    if (cachedRepos.length === 0) {
      throw new Error(
        'No repositories configured. Set GITHUB_REPOS env var (e.g. "keplr-team/mon-marche,keplr-team/mon-marche.fr-app").'
      );
    }
    console.log(`[config] Monitoring ${cachedRepos.length} repo(s): ${cachedRepos.map((r) => `${r.owner}/${r.repo}`).join(', ')}`);
  }
  return cachedRepos;
}
