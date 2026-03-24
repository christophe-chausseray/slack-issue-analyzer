import { Octokit } from '@octokit/rest';
import type { RepoConfig } from '../config.js';
import { getRepos } from '../config.js';
import type { GitHubCodeSnippet } from '../types/index.js';

const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });

export async function searchRelevantCode(keywords: string[]): Promise<GitHubCodeSnippet[]> {
  const repos = getRepos();
  const snippets: GitHubCodeSnippet[] = [];

  for (const keyword of keywords.slice(0, 5)) {
    for (const { owner, repo } of repos) {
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

export interface RepoContext {
  fullName: string;
  description: string;
  readme: string;
  topLevelDirs: string[];
}

export async function fetchRepoContext(config: RepoConfig): Promise<RepoContext> {
  const { owner, repo } = config;

  // Fetch repo metadata
  let description = '';
  try {
    const { data } = await octokit.rest.repos.get({ owner, repo });
    description = data.description ?? '';
  } catch { /* ignore */ }

  // Fetch README
  let readme = '';
  try {
    const content = await getFileContent(owner, repo, 'README.md');
    if (content) readme = content.slice(0, 4000);
  } catch { /* ignore */ }

  // Fetch top-level directory listing
  let topLevelDirs: string[] = [];
  try {
    const { data } = await octokit.rest.repos.getContent({ owner, repo, path: '' });
    if (Array.isArray(data)) {
      topLevelDirs = data
        .filter((item) => item.type === 'dir')
        .map((item) => item.name);
    }
  } catch { /* ignore */ }

  return {
    fullName: `${owner}/${repo}`,
    description,
    readme,
    topLevelDirs,
  };
}

export async function fetchAllRepoContexts(): Promise<RepoContext[]> {
  const repos = getRepos();
  return Promise.all(repos.map(fetchRepoContext));
}
