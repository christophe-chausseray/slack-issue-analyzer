import Anthropic from '@anthropic-ai/sdk';
import type { ContentBlockParam } from '@anthropic-ai/sdk/resources/messages/messages.js';
import type { AnalysisContext, ClaudeAnalysis } from '../types/index.js';

const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });

const PROJECT_CONTEXT = `
Tu es un expert en développement web analysant des problèmes sur les projets suivants :

**keplr-team/mon-marche** — Application web e-commerce française (mon-marche.fr) pour la vente de produits alimentaires.
Stack : Next.js 16, React 19, TypeScript 5.9, React Query v5, CSS Modules (SCSS), Orval (génération client API), Jest + Testing Library.

**keplr-team/mon-marche.fr-app** — Application mobile complémentaire du même projet e-commerce.

Architecture clé de mon-marche :
- Pages : src/pages/ (routing Next.js)
- Composants écrans : src/screens/
- Composants partagés : src/common/components/
- API générée (Orval) : src/queries/api-ecom/generated/ (ne jamais éditer)
- Hooks : src/common/hooks/
- Services : src/common/services/
- Thème / styles : src/common/theme/
- Fetch API : src/queries/services/fetchAPI.ts
- withEnhancedGSSP : HOF wrappant getServerSideProps (prefetch, redirect, notFound)
- Erreurs API : interface ApiEcomError (owner, code, message, statusCode, meta)
- Modales : @ebay/nice-modal-react
- i18n : I18n.t() ou texte direct (migration en cours)
`.trim();

export async function identifyRelevantKeywords(problemDescription: string): Promise<string[]> {
  const response = await client.messages.create({
    model: 'claude-3-5-haiku-20241022',
    max_tokens: 300,
    messages: [
      {
        role: 'user',
        content: `${PROJECT_CONTEXT}

Voici la description d'un problème :
"${problemDescription}"

Identifie 3 à 5 mots-clés techniques (noms de fonctions, composants, hooks, fichiers, concepts) à rechercher dans le code source pour trouver les zones pertinentes. 
Réponds UNIQUEMENT avec une liste JSON de strings, rien d'autre. Exemple : ["CartScreen", "useAddToCart", "fetchAPI"]`,
      },
    ],
  });

  try {
    const content = response.content[0];
    if (content.type !== 'text') return [];
    return JSON.parse(content.text) as string[];
  } catch {
    return [];
  }
}

export async function analyzeIssue(context: AnalysisContext): Promise<ClaudeAnalysis> {
  const parts: ContentBlockParam[] = [];

  let textContent = `${PROJECT_CONTEXT}\n\n`;
  textContent += `## Problème remonté\n${context.problemDescription}\n\n`;

  if (context.jiraIssue) {
    const j = context.jiraIssue;
    textContent += `## Issue Jira : ${j.key} — ${j.summary}\n`;
    textContent += `**Statut :** ${j.status}\n`;
    if (j.labels.length) textContent += `**Labels :** ${j.labels.join(', ')}\n`;
    if (j.description) textContent += `**Description :**\n${j.description}\n`;
    if (j.comments.length) {
      textContent += `**Commentaires récents :**\n${j.comments.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`;
    }
    textContent += '\n';
  }

  if (context.codeSnippets.length > 0) {
    textContent += `## Code pertinent trouvé dans les repos\n`;
    for (const snippet of context.codeSnippets.slice(0, 8)) {
      textContent += `\n### ${snippet.repo} — \`${snippet.path}\`\n`;
      textContent += `URL : ${snippet.url}\n`;
      textContent += `\`\`\`\n${snippet.content}\n\`\`\`\n`;
    }
    textContent += '\n';
  }

  textContent += `## Ta mission
Analyse ce problème en détail et propose une solution concrète.
Réponds en JSON avec exactement cette structure :
{
  "summary": "Résumé concis du problème (2-3 phrases)",
  "rootCause": "Analyse de la cause probable (paragraphe détaillé)",
  "solution": "Solution proposée avec étapes concrètes et snippets de code si applicable",
  "affectedFiles": ["liste des fichiers probablement concernés dans le codebase"],
  "warnings": ["points de vigilance, effets de bord potentiels, tests à faire"]
}`;

  parts.push({ type: 'text', text: textContent });

  // Attach images if any
  for (const base64Image of context.images.slice(0, 3)) {
    parts.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: 'image/png',
        data: base64Image,
      },
    });
  }

  const response = await client.messages.create({
    model: 'claude-3-5-sonnet-20241022',
    max_tokens: 2000,
    messages: [{ role: 'user', content: parts }],
  });

  const content = response.content[0];
  if (content.type !== 'text') throw new Error('Unexpected Claude response type');

  try {
    // Extract JSON from the response (Claude may add prose around it)
    const jsonMatch = content.text.match(/\{[\s\S]*\}/);
    if (!jsonMatch) throw new Error('No JSON found in response');
    return JSON.parse(jsonMatch[0]) as ClaudeAnalysis;
  } catch {
    // Fallback: return raw response as summary
    return {
      summary: 'Analyse disponible ci-dessous',
      rootCause: content.text,
      solution: '',
      affectedFiles: [],
      warnings: [],
    };
  }
}
