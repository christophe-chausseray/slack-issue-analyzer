import { CopilotClient } from '@github/copilot-sdk';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { getRepos } from '../config.js';
import { fetchAllRepoContexts, type RepoContext } from './github.js';
import type { AnalysisContext, ClaudeAnalysis } from '../types/index.js';

let clientInstance: CopilotClient | null = null;

async function getClient(): Promise<CopilotClient> {
  if (!clientInstance) {
    clientInstance = new CopilotClient();
    await clientInstance.start();
  }
  return clientInstance;
}

export async function stopClient(): Promise<void> {
  if (clientInstance) {
    await clientInstance.stop();
    clientInstance = null;
  }
}

const MODEL = 'claude-opus-4.6';

let cachedContexts: RepoContext[] | null = null;

async function getRepoContexts(): Promise<RepoContext[]> {
  if (!cachedContexts) {
    cachedContexts = await fetchAllRepoContexts();
  }
  return cachedContexts;
}

export function invalidateRepoContextCache(): void {
  cachedContexts = null;
}

async function buildSystemPrompt(): Promise<string> {
  const repos = getRepos();
  const contexts = await getRepoContexts();
  const repoList = repos.map((r) => `${r.owner}/${r.repo}`).join(', ');

  let prompt = `Tu es un expert en développement logiciel analysant des problèmes sur les projets suivants : ${repoList}.\n\n`;

  for (const ctx of contexts) {
    prompt += `## ${ctx.fullName}\n`;
    if (ctx.description) prompt += `${ctx.description}\n\n`;
    if (ctx.topLevelDirs.length > 0) {
      prompt += `**Structure racine :** ${ctx.topLevelDirs.join(', ')}\n\n`;
    }
    if (ctx.readme) {
      prompt += `**README (extrait) :**\n${ctx.readme}\n\n`;
    }
    prompt += '---\n\n';
  }

  return prompt.trim();
}

export async function identifyRelevantKeywords(problemDescription: string): Promise<string[]> {
  const client = await getClient();
  const systemPrompt = await buildSystemPrompt();
  const session = await client.createSession({
    model: MODEL,
    systemMessage: {
      mode: 'replace',
      content: systemPrompt,
    },
    onPermissionRequest: async () => ({ kind: 'approved' as const }),
  });

  try {
    const response = await session.sendAndWait({
      prompt: `Voici la description d'un problème :
"${problemDescription}"

Identifie 3 à 5 mots-clés techniques (noms de fonctions, composants, hooks, fichiers, concepts) à rechercher dans le code source pour trouver les zones pertinentes.
Réponds UNIQUEMENT avec une liste JSON de strings, rien d'autre. Exemple : ["CartScreen", "useAddToCart", "fetchAPI"]`,
    });

    const text = response?.data.content ?? '';
    const jsonMatch = text.match(/\[[\s\S]*\]/);
    if (!jsonMatch) return [];
    return JSON.parse(jsonMatch[0]) as string[];
  } catch {
    return [];
  } finally {
    await session.disconnect();
  }
}

function saveBase64ToTempFile(base64: string, index: number): string {
  const tmpDir = os.tmpdir();
  const filePath = path.join(tmpDir, `slack-analyzer-img-${Date.now()}-${index}.png`);
  fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
  return filePath;
}

export async function analyzeIssue(context: AnalysisContext): Promise<ClaudeAnalysis> {
  const client = await getClient();
  const systemPrompt = await buildSystemPrompt();
  const session = await client.createSession({
    model: MODEL,
    systemMessage: {
      mode: 'replace',
      content: systemPrompt,
    },
    onPermissionRequest: async () => ({ kind: 'approved' as const }),
  });

  const tempFiles: string[] = [];

  try {
    let prompt = `## Problème remonté\n${context.problemDescription}\n\n`;

    if (context.jiraIssue) {
      const j = context.jiraIssue;
      prompt += `## Issue Jira : ${j.key} — ${j.summary}\n`;
      prompt += `**Statut :** ${j.status}\n`;
      if (j.labels.length) prompt += `**Labels :** ${j.labels.join(', ')}\n`;
      if (j.description) prompt += `**Description :**\n${j.description}\n`;
      if (j.comments.length) {
        prompt += `**Commentaires récents :**\n${j.comments.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`;
      }
      prompt += '\n';
    }

    if (context.codeSnippets.length > 0) {
      prompt += `## Code pertinent trouvé dans les repos\n`;
      for (const snippet of context.codeSnippets.slice(0, 8)) {
        prompt += `\n### ${snippet.repo} — \`${snippet.path}\`\n`;
        prompt += `URL : ${snippet.url}\n`;
        prompt += `\`\`\`\n${snippet.content}\n\`\`\`\n`;
      }
      prompt += '\n';
    }

    prompt += `## Ta mission
Analyse ce problème en détail et propose une solution concrète.
Réponds en JSON avec exactement cette structure :
{
  "summary": "Résumé concis du problème (2-3 phrases)",
  "rootCause": "Analyse de la cause probable (paragraphe détaillé)",
  "solution": "Solution proposée avec étapes concrètes et snippets de code si applicable",
  "affectedFiles": ["liste des fichiers probablement concernés dans le codebase"],
  "warnings": ["points de vigilance, effets de bord potentiels, tests à faire"]
}`;

    const attachments = context.images.slice(0, 3).map((base64, i) => {
      const filePath = saveBase64ToTempFile(base64, i);
      tempFiles.push(filePath);
      return { type: 'file' as const, path: filePath };
    });

    const response = await session.sendAndWait({
      prompt,
      ...(attachments.length > 0 ? { attachments } : {}),
    });

    const text = response?.data.content ?? '';

    try {
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('No JSON found in response');
      return JSON.parse(jsonMatch[0]) as ClaudeAnalysis;
    } catch {
      return {
        summary: 'Analyse disponible ci-dessous',
        rootCause: text,
        solution: '',
        affectedFiles: [],
        warnings: [],
      };
    }
  } finally {
    await session.disconnect();
    for (const f of tempFiles) {
      try { fs.unlinkSync(f); } catch { /* ignore */ }
    }
  }
}
