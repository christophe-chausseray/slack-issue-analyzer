import { CopilotClient, type CopilotSession } from '@github/copilot-sdk';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { randomUUID } from 'node:crypto';
import { getRepos } from '../config.js';
import type { AnalysisContext, ClaudeAnalysis, UserRole } from '../types/index.js';
import { fetchAllRepoContexts, type RepoContext } from './github.js';
import { AsyncQueue } from '../utils/async-queue.js';

// Serializes all Copilot session calls to prevent context bleed on the shared client
const copilotQueue = new AsyncQueue();

let clientInstance: CopilotClient | null = null;
// Promise-level caching prevents concurrent callers from each triggering a fetch
let clientStartPromise: Promise<CopilotClient> | null = null;

async function getClient(): Promise<CopilotClient> {
  if (!clientStartPromise) {
    const githubToken = process.env.COPILOT_GITHUB_TOKEN;
    if (!githubToken) throw new Error('COPILOT_GITHUB_TOKEN environment variable is required for Copilot SDK authentication');
    clientStartPromise = (async () => {
      const instance = new CopilotClient({ githubToken });
      await instance.start();
      clientInstance = instance;
      return instance;
    })();
  }
  return clientStartPromise;
}

export async function stopClient(): Promise<void> {
  if (clientInstance) {
    await clientInstance.stop();
    clientInstance = null;
    clientStartPromise = null;
  }
}

const MODEL = (process.env.COPILOT_MODEL ?? 'claude-sonnet-4.6').trim();
const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

function attachSessionLogger(session: CopilotSession, label: string): void {
  session.on((event) => {
    switch (event.type) {
      case 'assistant.intent':
        console.log(`[copilot:${label}] 🧠 intent: ${event.data.intent}`);
        break;
      case 'tool.execution_start':
        console.log(`[copilot:${label}] 🔧 tool: ${event.data.toolName}`, event.data.arguments ?? '');
        break;
      case 'tool.execution_complete':
        console.log(`[copilot:${label}] ✅ tool done (${event.data.success ? 'success' : 'failed'}): ${event.data.toolCallId}`);
        break;
      case 'session.info':
        console.log(`[copilot:${label}] ℹ️  [${event.data.infoType}] ${event.data.message}`);
        break;
      case 'session.warning':
        console.warn(`[copilot:${label}] ⚠️  ${event.data.message}`);
        break;
      case 'session.error':
        console.error(`[copilot:${label}] ❌ error: ${event.data.message}`);
        break;
      case 'assistant.turn_start':
        console.log(`[copilot:${label}] ▶️  turn start`);
        break;
      case 'assistant.turn_end':
        console.log(`[copilot:${label}] ⏹️  turn end`);
        break;
      case 'session.idle':
        console.log(`[copilot:${label}] 💤 session idle`);
        break;
    }
  });
}

// Set DEBUG_PROMPTS_DIR to a directory path to save full prompts as .txt files (disabled by default)
const DEBUG_PROMPTS_DIR = process.env.DEBUG_PROMPTS_DIR?.trim() || null;

function savePromptToFile(label: string, systemPrompt: string, userPrompt: string): void {
  if (!DEBUG_PROMPTS_DIR) return;
  try {
    fs.mkdirSync(DEBUG_PROMPTS_DIR, { recursive: true });
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const safeName = label.replace(/[^a-z0-9_-]/gi, '_');
    const filePath = path.join(DEBUG_PROMPTS_DIR, `${timestamp}_${safeName}.txt`);
    const content = [
      '=== SYSTEM PROMPT ===',
      systemPrompt,
      '',
      '=== USER PROMPT ===',
      userPrompt,
    ].join('\n');
    fs.writeFileSync(filePath, content, 'utf-8');
    console.log(`[copilot:${label}] 📁 prompt saved to ${filePath}`);
  } catch (err) {
    console.warn(`[copilot:${label}] ⚠️  failed to save prompt to file:`, err);
  }
}


let cachedContextsPromise: Promise<RepoContext[]> | null = null;

async function getRepoContexts(): Promise<RepoContext[]> {
  if (!cachedContextsPromise) {
    cachedContextsPromise = fetchAllRepoContexts();
  }
  return cachedContextsPromise;
}

export function invalidateRepoContextCache(): void {
  cachedContextsPromise = null;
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
    if (ctx.markdownDocs) {
      prompt += `**Documentation (.md) :**\n${ctx.markdownDocs}\n\n`;
    }
    prompt += '---\n\n';
  }

  return prompt.trim();
}

export async function identifyRelevantKeywords(problemDescription: string, requestId?: string): Promise<string[]> {
  return copilotQueue.enqueue(async () => {
    const client = await getClient();
    const systemPrompt = await buildSystemPrompt();
    const label = requestId ? `${requestId}:keywords` : 'keywords';
    console.log(`[copilot:${label}] 🚀 creating session...`);
    const session = await client.createSession({
      model: MODEL,
      systemMessage: {
        mode: 'replace',
        content: systemPrompt,
      },
      onPermissionRequest: async () => ({ kind: 'approved' as const }),
    });
    attachSessionLogger(session, label);

    try {
      const userPrompt = `Voici la description d'un problème :
"${problemDescription}"

Identifie 3 à 5 mots-clés techniques (noms de fonctions, composants, hooks, fichiers, concepts) à rechercher dans le code source pour trouver les zones pertinentes.
Réponds UNIQUEMENT avec une liste JSON de strings, rien d'autre. Exemple : ["CartScreen", "useAddToCart", "fetchAPI"]`;
      console.log(`[copilot:${label}] 📤 sending prompt (${userPrompt.length} chars) — "${problemDescription.slice(0, 200)}${problemDescription.length > 200 ? '...' : ''}"`);
      savePromptToFile(label, systemPrompt, userPrompt);
      const response = await session.sendAndWait({
        prompt: userPrompt,
      }, SESSION_TIMEOUT_MS);

      const text = response?.data.content ?? '';
      const jsonMatch = text.match(/\[[\s\S]*\]/);
      if (!jsonMatch) return [];
      return JSON.parse(jsonMatch[0]) as string[];
    } catch (err) {
      console.error(`[copilot:${label}] ❌ error:`, err);
      return [];
    } finally {
      await session.disconnect();
    }
  });
}

function saveBase64ToTempFile(base64: string, index: number): string {
  const tmpDir = os.tmpdir();
  const filePath = path.join(tmpDir, `slack-analyzer-img-${randomUUID()}-${index}.png`);
  fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));
  return filePath;
}

function buildMissionPrompt(role: UserRole): string {
  const jsonStructure = `{
  "summary": "Résumé concis du problème (2-3 phrases)",
  "rootCause": "Analyse de la cause probable (paragraphe détaillé)",
  "solution": "Solution proposée avec étapes concrètes et snippets de code si applicable",
  "affectedFiles": ["liste des fichiers probablement concernés dans le codebase"],
  "warnings": ["points de vigilance, effets de bord potentiels, tests à faire"]
}`;

  if (role === 'developer') {
    return `## Ta mission
Le demandeur est un **développeur**. Adapte ta réponse en conséquence :
- Sois technique et précis dans l'analyse de la cause racine
- Inclus des snippets de code concrets dans la solution (diff, corrections, exemples)
- Mentionne les fichiers exacts à modifier et les lignes concernées si possible
- Suggère les tests unitaires ou d'intégration à écrire/modifier
- Mentionne les commandes utiles (build, test, lint)

Réponds en JSON avec exactement cette structure :
${jsonStructure}`;
  }

  if (role === 'product') {
    return `## Ta mission
Le demandeur est un **product manager / profil non-technique**. Adapte ta réponse en conséquence :
- Explique le problème de manière claire et accessible, sans jargon technique excessif
- Concentre-toi sur l'impact utilisateur et le comportement attendu vs observé
- Pour la solution, décris les étapes en termes fonctionnels (ce que l'utilisateur verra changer)
- Estime la complexité de la correction (faible / moyenne / élevée)
- Dans les warnings, mentionne les risques de régression côté UX ou parcours utilisateur

Réponds en JSON avec exactement cette structure :
${jsonStructure}`;
  }

  // Unknown role: balanced response
  return `## Ta mission
Analyse ce problème en détail et propose une solution concrète.
Fournis à la fois une explication accessible du problème et les détails techniques nécessaires.

Réponds en JSON avec exactement cette structure :
${jsonStructure}`;
}

export async function analyzeIssue(context: AnalysisContext, requestId?: string): Promise<ClaudeAnalysis> {
  return copilotQueue.enqueue(async () => {
    const client = await getClient();
    const systemPrompt = await buildSystemPrompt();
    const label = requestId ? `${requestId}:analyze` : 'analyze';
    console.log(`[copilot:${label}] 🚀 creating session...`);
    const session = await client.createSession({
      model: MODEL,
      systemMessage: {
        mode: 'replace',
        content: systemPrompt,
      },
      onPermissionRequest: async () => ({ kind: 'approved' as const }),
    });
    attachSessionLogger(session, label);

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

      if (context.sentryIssue) {
        const s = context.sentryIssue;
        prompt += `## Erreur Sentry : ${s.title}\n`;
        prompt += `**Niveau :** ${s.level} · **Statut :** ${s.status} · **Occurrences :** ${s.count}\n`;
        prompt += `**Première vue :** ${s.firstSeen} · **Dernière vue :** ${s.lastSeen}\n`;
        prompt += `**Culprit :** \`${s.culprit}\`\n`;
        if (s.errorType) prompt += `**Type :** ${s.errorType}: ${s.errorValue}\n`;
        if (Object.keys(s.tags).length > 0) {
          prompt += `**Tags :** ${Object.entries(s.tags).map(([k, v]) => `${k}=${v}`).join(', ')}\n`;
        }
        if (s.stackTrace) {
          prompt += `**Stack trace (frames in-app) :**\n\`\`\`\n${s.stackTrace}\n\`\`\`\n`;
        }
        if (s.stackFrames.length > 0) {
          prompt += `**Code source des frames :**\n`;
          for (const frame of s.stackFrames.slice(0, 5)) {
            prompt += `\n\`${frame.filename}:${frame.lineNo}\` — \`${frame.function}\`\n`;
            if (frame.context) prompt += `\`\`\`\n${frame.context}\n\`\`\`\n`;
          }
        }
        if (s.breadcrumbs.length > 0) {
          prompt += `**Breadcrumbs (derniers) :**\n${s.breadcrumbs.map((b) => `- ${b}`).join('\n')}\n`;
        }
        prompt += `**Lien :** ${s.url}\n\n`;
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

      prompt += buildMissionPrompt(context.userRole);

      if (context.focusAspect) {
        prompt += `\n\n⚡ **MODE APPROFONDISSEMENT**\nConcentre-toi particulièrement et en profondeur sur : "${context.focusAspect}".\nFournis des exemples de code détaillés, des explications spécifiques et des recommandations concrètes pour cet aspect. Va au-delà de l'analyse initiale.`;
      }

      const attachments = context.images.slice(0, 3).map((base64, i) => {
        const filePath = saveBase64ToTempFile(base64, i);
        tempFiles.push(filePath);
        return { type: 'file' as const, path: filePath };
      });

      const promptSummary = [
        `jira: ${context.jiraIssue ? context.jiraIssue.key : 'no'}`,
        `sentry: ${context.sentryIssue ? 'yes' : 'no'}`,
        `snippets: ${context.codeSnippets.length}`,
        `images: ${context.images.length}`,
        `role: ${context.userRole}`,
      ].join(', ');
      console.log(`[copilot:${label}] 📤 sending prompt (${prompt.length} chars) — ${promptSummary}`);
      savePromptToFile(label, systemPrompt, prompt);
      const response = await session.sendAndWait({
        prompt,
        ...(attachments.length > 0 ? { attachments } : {}),
      }, SESSION_TIMEOUT_MS);

      const text = response?.data.content ?? '';
      console.log(`[copilot:${label}] 📥 response received (${text.length} chars)`);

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
  });
}
