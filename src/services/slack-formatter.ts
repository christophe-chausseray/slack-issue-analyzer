import type { KnownBlock } from '@slack/types';
import { getRepos } from '../config.js';
import type { ClaudeAnalysis, JiraIssue, SentryIssue } from '../types/index.js';

export function buildAnalysisBlocks(
  analysis: ClaudeAnalysis,
  jiraIssue: JiraIssue | null,
  sentryIssue: SentryIssue | null,
  problemDescription: string
): KnownBlock[] {
  const blocks: KnownBlock[] = [];

  // Header
  blocks.push({
    type: 'header',
    text: {
      type: 'plain_text',
      text: '🔍 Analyse du problème',
      emoji: true,
    },
  });

  // Problem description (truncated)
  const truncatedProblem = problemDescription.slice(0, 200) + (problemDescription.length > 200 ? '…' : '');
  blocks.push({
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `*Problème décrit :*\n_${truncatedProblem}_`,
    },
  });

  // Jira link if available
  if (jiraIssue) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Jira :* <${process.env.JIRA_BASE_URL}/browse/${jiraIssue.key}|${jiraIssue.key}> — ${jiraIssue.summary} _(${jiraIssue.status})_`,
      },
    });
  }

  // Sentry link if available
  if (sentryIssue) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `*Sentry :* <${sentryIssue.url}|${sentryIssue.title}> · \`${sentryIssue.level}\` · ${sentryIssue.count} occurrences`,
      },
    });
  }

  blocks.push({ type: 'divider' });

  // Summary
  blocks.push({
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `📋 *Résumé*\n${analysis.summary}`,
    },
  });

  // Root cause
  blocks.push({
    type: 'section',
    text: {
      type: 'mrkdwn',
      text: `🔎 *Cause probable*\n${analysis.rootCause.slice(0, 2900)}`,
    },
  });

  // Solution
  if (analysis.solution) {
    blocks.push({ type: 'divider' });
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `💡 *Solution proposée*\n${analysis.solution.slice(0, 2900)}`,
      },
    });
  }

  // Affected files
  if (analysis.affectedFiles.length > 0) {
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `📁 *Fichiers concernés*\n${analysis.affectedFiles.map((f) => `• \`${f}\``).join('\n')}`,
      },
    });
  }

  // Warnings
  if (analysis.warnings.length > 0) {
    blocks.push({ type: 'divider' });
    blocks.push({
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `⚠️ *Points de vigilance*\n${analysis.warnings.map((w) => `• ${w}`).join('\n').slice(0, 2900)}`,
      },
    });
  }

  // Footer
  blocks.push({ type: 'divider' });
  blocks.push({
    type: 'context',
    elements: [
      {
        type: 'mrkdwn',
        text: `_Analyse générée par Copilot ( claude-sonnet-4.6) · Projets : ${getRepos().map((r) => `${r.owner}/${r.repo}`).join(' · ')}_`,
      },
    ],
  });

  return blocks;
}

export function buildErrorBlocks(error: string): KnownBlock[] {
  return [
    {
      type: 'section',
      text: {
        type: 'mrkdwn',
        text: `❌ *Erreur lors de l'analyse*\n${error}`,
      },
    },
  ];
}
