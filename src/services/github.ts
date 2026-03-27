import { execSync } from 'child_process';
import * as fs from 'fs';
import * as path from 'path';
import { Octokit } from '@octokit/rest';
import type { RepoConfig } from '../config.js';
import { getRepos } from '../config.js';
import type { GitHubCodeSnippet } from '../types/index.js';
import { getRepoDir } from './repo-manager.js';

const octokit = new Octokit({ auth: process.env.GITHUB_TOKEN });

// Extensions to search in (source code only)
const SOURCE_GLOBS = ['*.ts', '*.tsx', '*.js', '*.jsx', '*.vue', '*.py', '*.rb', '*.go', '*.java', '*.kt', '*.swift'];

export async function searchRelevantCode(keywords: string[], repos?: RepoConfig[]): Promise<GitHubCodeSnippet[]> {
  const targetRepos = repos ?? getRepos();
  const snippets: GitHubCodeSnippet[] = [];

  console.log(`[github] Searching code for keywords: [${keywords.slice(0, 3).join(', ')}]`);

  for (const keyword of keywords.slice(0, 3)) {
    for (const { owner, repo } of targetRepos) {
      const repoDir = getRepoDir(owner, repo);
      if (!fs.existsSync(repoDir)) {
        console.warn(`[github] Repo dir not found for ${owner}/${repo}, skipping search`);
        continue;
      }

      try {
        // Build include flags for source extensions
        const includes = SOURCE_GLOBS.map((g) => `--include="${g}"`).join(' ');
        // grep -rl: list files containing the keyword (case-insensitive)
        const output = execSync(
          `grep -ril ${includes} -- "${keyword}" "${repoDir}" 2>/dev/null | head -3`,
          { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
        ).trim();

        if (!output) {
          console.log(`[github] "${keyword}" in ${owner}/${repo}: no matches`);
          continue;
        }

        const files = output.split('\n').filter(Boolean);
        console.log(`[github] "${keyword}" in ${owner}/${repo}: ${files.length} file(s) matched`);

        for (const filePath of files) {
          try {
            const rawContent = fs.readFileSync(filePath, 'utf-8');
            const relPath = path.relative(repoDir, filePath);
            const htmlUrl = `https://github.com/${owner}/${repo}/blob/HEAD/${relPath}`;
            snippets.push({
              repo: `${owner}/${repo}`,
              path: relPath,
              content: rawContent.slice(0, 3000),
              url: htmlUrl,
            });
          } catch { /* unreadable file, skip */ }
        }
      } catch { /* grep found no matches or failed, continue */ }
    }
  }

  const unique = deduplicateSnippets(snippets);
  console.log(`[github] Code search complete — ${unique.length} unique snippet(s) found`);
  return unique;
}

function deduplicateSnippets(snippets: GitHubCodeSnippet[]): GitHubCodeSnippet[] {
  const seen = new Set<string>();
  return snippets.filter((s) => {
    const key = `${s.repo}:${s.path}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export interface RepoContext {
  fullName: string;
  description: string;
  markdownDocs: string; // combined content of all .md files in the repo
  topLevelDirs: string[];
}

export async function fetchRepoContext(config: RepoConfig): Promise<RepoContext> {
  const { owner, repo } = config;
  const repoDir = getRepoDir(owner, repo);

  // Repo metadata — still fetched via API (single lightweight call, not rate-limited like search)
  let description = '';
  try {
    const { data } = await octokit.rest.repos.get({ owner, repo });
    description = data.description ?? '';
  } catch { /* ignore */ }

  // All markdown docs — read from local clone
  const markdownDocs = collectMarkdownDocs(repoDir);
  const mdFileCount = (markdownDocs.match(/^### /gm) ?? []).length;

  // Top-level directories — read from local clone
  let topLevelDirs: string[] = [];
  try {
    if (fs.existsSync(repoDir)) {
      topLevelDirs = fs.readdirSync(repoDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name);
    }
  } catch { /* ignore */ }

  console.log(`[github] Context loaded for ${owner}/${repo} — ${mdFileCount} .md file(s), ${markdownDocs.length} chars, dirs: [${topLevelDirs.join(', ')}]`);

  return {
    fullName: `${owner}/${repo}`,
    description,
    markdownDocs,
    topLevelDirs,
  };
}

const IGNORED_DIRS = new Set(['.git', 'node_modules', 'dist', 'build', '.next', 'coverage', 'vendor']);
const MAX_MD_CHARS = 12000; // total cap across all .md files per repo

function collectMarkdownDocs(repoDir: string): string {
  if (!fs.existsSync(repoDir)) return '';

  const parts: string[] = [];
  let totalChars = 0;

  function walk(dir: string): void {
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }

    // README.md first so it appears at the top
    const sorted = entries.sort((a, b) => {
      if (a.name.toLowerCase() === 'readme.md') return -1;
      if (b.name.toLowerCase() === 'readme.md') return 1;
      return a.name.localeCompare(b.name);
    });

    for (const entry of sorted) {
      if (totalChars >= MAX_MD_CHARS) return;
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) walk(path.join(dir, entry.name));
      } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) {
        try {
          const filePath = path.join(dir, entry.name);
          const relPath = path.relative(repoDir, filePath);
          const content = fs.readFileSync(filePath, 'utf-8');
          const allowed = Math.min(content.length, MAX_MD_CHARS - totalChars);
          if (allowed <= 0) return;
          parts.push(`### ${relPath}\n${content.slice(0, allowed)}`);
          totalChars += allowed;
        } catch { /* unreadable, skip */ }
      }
    }
  }

  walk(repoDir);
  return parts.join('\n\n').trim();
}

export async function fetchAllRepoContexts(): Promise<RepoContext[]> {
  const repos = getRepos();
  return Promise.all(repos.map(fetchRepoContext));
}

