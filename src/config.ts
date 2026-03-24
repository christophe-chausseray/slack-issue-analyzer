export interface RepoConfig {
  owner: string;
  repo: string;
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
