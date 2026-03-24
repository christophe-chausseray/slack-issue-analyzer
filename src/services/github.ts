import { Octokit } from '@octokit/rest';
import type { GitHubCodeSnippet } from '../types/index.js';

const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });

const REPOS = [
  { owner: 'keplr-team', repo: 'mon-marche' },
  { owner: 'keplr-team', repo: 'mon-marche.fr-app' },
] as const;

export async function searchRelevantCode(keywords: string[]): Promise<GitHubCodeSnippet[]> {
  const snippets: GitHubCodeSnippet[] = [];

  for (const keyword of keywords.slice(0, 5)) {
    for (const { owner, repo } of REPOS) {
      try {
        const { data } = await octokit.rest.search.code({
          q: `${keyword} repo:${owner}/${repo}`,
          per_page: 3,
        });

        for (const item of data.items) {
          try {
            const { data: fileData } = await octokit.rest.repos.getContent({
              owner,
              repo,
              path: item.path,
            });

            if ('content' in fileData && typeof fileData.content === 'string') {
              const content = Buffer.from(fileData.content, 'base64').toString('utf-8');
              snippets.push({
                repo: `${owner}/${repo}`,
                path: item.path,
                content: content.slice(0, 3000),
                url: item.html_url,
              });
            }
          } catch {
            // File might not be readable, skip
          }
        }
      } catch {
        // Search might fail for specific keywords, continue
      }
    }
  }

  // Deduplicate by path
  const seen = new Set<string>();
  return snippets.filter((s) => {
    const key = `${s.repo}:${s.path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function getFileContent(
  owner: string,
  repo: string,
  path: string
): Promise<string | null> {
  try {
    const { data } = await octokit.rest.repos.getContent({ owner, repo, path });
    if ('content' in data && typeof data.content === 'string') {
      return Buffer.from(data.content, 'base64').toString('utf-8');
    }
    return null;
  } catch {
    return null;
  }
}
