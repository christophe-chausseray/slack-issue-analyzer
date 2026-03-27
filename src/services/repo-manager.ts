import { execSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getRepos } from '../config.js';

function getReposDir(): string {
  return process.env.REPOS_DIR ?? path.join(os.homedir(), '.slack-issue-analyzer', 'repos');
}

export function getRepoDir(owner: string, repo: string): string {
  return path.join(getReposDir(), `${owner}-${repo}`);
}

function cloneUrl(owner: string, repo: string): string {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new Error('GITHUB_TOKEN is required to clone repositories');
  return `https://x-access-token:${token}@github.com/${owner}/${repo}.git`;
}

async function cloneOrPullRepo(owner: string, repo: string): Promise<void> {
  const dir = getRepoDir(owner, repo);
  if (fs.existsSync(path.join(dir, '.git'))) {
    console.log(`[repo-manager] Pulling ${owner}/${repo}...`);
    execSync('git pull --ff-only --quiet', { cwd: dir, stdio: 'pipe' });
    console.log(`[repo-manager] ✅ ${owner}/${repo} up to date`);
  } else {
    console.log(`[repo-manager] Cloning ${owner}/${repo}...`);
    fs.mkdirSync(path.dirname(dir), { recursive: true });
    execSync(`git clone --depth=1 --quiet "${cloneUrl(owner, repo)}" "${dir}"`, { stdio: 'pipe' });
    console.log(`[repo-manager] ✅ ${owner}/${repo} cloned`);
  }
}

/**
 * Clone or pull all configured repos. Awaited at startup — bot only starts
 * accepting mentions after this resolves.
 */
export async function initRepos(): Promise<void> {
  const repos = getRepos();
  console.log(`[repo-manager] Initialising ${repos.length} repo(s)...`);
  for (const { owner, repo } of repos) {
    await cloneOrPullRepo(owner, repo);
  }
  console.log('[repo-manager] All repos ready');
}

/**
 * Fast git pull on all repos before each analysis to ensure code is fresh.
 */
export async function pullAllRepos(): Promise<void> {
  const repos = getRepos();
  for (const { owner, repo } of repos) {
    const dir = getRepoDir(owner, repo);
    if (!fs.existsSync(path.join(dir, '.git'))) {
      await cloneOrPullRepo(owner, repo);
      continue;
    }
    try {
      execSync('git pull --ff-only --quiet', { cwd: dir, stdio: 'pipe' });
    } catch {
      console.warn(`[repo-manager] git pull failed for ${owner}/${repo}, using cached version`);
    }
  }
}
