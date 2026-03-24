import type { JiraIssue } from '../types/index.js';

const JIRA_BASE_URL = process.env.JIRA_BASE_URL;
const JIRA_EMAIL = process.env.JIRA_EMAIL;
const JIRA_API_TOKEN = process.env.JIRA_API_TOKEN;

const JIRA_ISSUE_URL_REGEX = /https?:\/\/[a-z0-9-]+\.atlassian\.net\/browse\/([A-Z]+-\d+)/i;

export function extractJiraIssueKey(text: string): string | null {
  const match = text.match(JIRA_ISSUE_URL_REGEX);
  return match?.[1] ?? null;
}

export async function fetchJiraIssue(issueKey: string): Promise<JiraIssue | null> {
  if (!JIRA_BASE_URL || !JIRA_EMAIL || !JIRA_API_TOKEN) {
    console.warn('[Jira] Missing credentials, skipping Jira enrichment');
    return null;
  }

  try {
    const auth = Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64');
    const response = await fetch(
      `${JIRA_BASE_URL}/rest/api/3/issue/${issueKey}?fields=summary,description,status,labels,comment`,
      {
        headers: {
          Authorization: `Basic ${auth}`,
          Accept: 'application/json',
        },
      }
    );

    if (!response.ok) {
      console.error(`[Jira] Failed to fetch issue ${issueKey}: ${response.status}`);
      return null;
    }

    const data = await response.json() as JiraApiResponse;
    const fields = data.fields;

    const description = extractJiraText(fields.description);
    const comments = (fields.comment?.comments ?? [])
      .slice(-10)
      .map((c) => extractJiraText(c.body));

    return {
      key: issueKey,
      summary: fields.summary ?? '',
      description,
      status: fields.status?.name ?? '',
      labels: fields.labels ?? [],
      comments,
    };
  } catch (err) {
    console.error('[Jira] Error fetching issue:', err);
    return null;
  }
}

function extractJiraText(doc: JiraAdfNode | null | undefined): string {
  if (!doc) return '';
  if (typeof doc === 'string') return doc;

  // Traverse Atlassian Document Format (ADF) to extract plain text
  const texts: string[] = [];
  function traverse(node: JiraAdfNode): void {
    if (node.type === 'text' && node.text) {
      texts.push(node.text);
    }
    if (node.content) {
      for (const child of node.content) {
        traverse(child);
      }
    }
  }
  traverse(doc);
  return texts.join(' ').trim();
}

// Minimal Jira API response types
interface JiraAdfNode {
  type?: string;
  text?: string;
  content?: JiraAdfNode[];
}

interface JiraApiResponse {
  fields: {
    summary?: string;
    description?: JiraAdfNode | null;
    status?: { name: string };
    labels?: string[];
    comment?: {
      comments: Array<{ body: JiraAdfNode }>;
    };
  };
}
