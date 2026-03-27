import type { JiraIssue } from '../types/index.js';

const JIRA_BASE_URL = process.env.JIRA_BASE_URL?.replace(/\/$/, '');
const JIRA_EMAIL = process.env.JIRA_EMAIL;
const JIRA_API_TOKEN = process.env.JIRA_API_TOKEN;

const JIRA_ISSUE_URL_REGEX = /https?:\/\/[a-z0-9-]+\.atlassian\.net\/browse\/([A-Z]+-\d+)/i;
// Also match bare issue keys like "SC-123" when no full URL is provided
const JIRA_ISSUE_KEY_REGEX = /\b([A-Z]+-\d+)\b/;

export function extractJiraIssueKey(text: string): string | null {
  const urlMatch = text.match(JIRA_ISSUE_URL_REGEX);
  if (urlMatch) return urlMatch[1];
  const keyMatch = text.match(JIRA_ISSUE_KEY_REGEX);
  return keyMatch?.[1] ?? null;
}

export async function fetchJiraIssue(issueKey: string): Promise<JiraIssue | null> {
  if (!JIRA_BASE_URL || !JIRA_EMAIL || !JIRA_API_TOKEN) {
    console.warn('[Jira] Missing credentials, skipping Jira enrichment');
    return null;
  }

  console.log(`[Jira] Fetching ${issueKey}...`);
  try {
    const auth = Buffer.from(`${JIRA_EMAIL}:${JIRA_API_TOKEN}`).toString('base64');
    // Fetch all fields — some Jira instances store description in custom fields
    const response = await fetch(
      `${JIRA_BASE_URL}/rest/api/3/issue/${issueKey}`,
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

    // Extract standard description first, then scan custom ADF fields as fallback
    let description = extractJiraText(fields.description);
    let customAdfCount = 0;
    if (!description) {
      const extras = extractCustomAdfFields(fields);
      description = extras.text;
      customAdfCount = extras.count;
    }

    const comments = (fields.comment?.comments ?? [])
      .slice(-10)
      .map((c) => extractJiraText(c.body));

    // Download image attachments (max 3), collect video filenames
    const attachments = fields.attachment ?? [];
    const images: string[] = [];
    const videoAttachmentNames: string[] = [];
    for (const att of attachments) {
      if (images.length >= 3) break;
      const mime: string = att.mimeType ?? '';
      if (mime.startsWith('image/')) {
        const base64 = await downloadAttachmentAsBase64(att.content, auth);
        if (base64) images.push(base64);
      } else if (mime.startsWith('video/')) {
        videoAttachmentNames.push(att.filename);
      }
    }

    console.log(
      `[Jira] ${issueKey} fetched — description: ${description.length} chars` +
      (customAdfCount > 0 ? ` (from ${customAdfCount} custom ADF field(s))` : '') +
      `, comments: ${comments.length}, images: ${images.length}, videos: ${videoAttachmentNames.length}`
    );

    return {
      key: issueKey,
      summary: fields.summary ?? '',
      description,
      status: fields.status?.name ?? '',
      labels: fields.labels ?? [],
      comments,
      images,
      videoAttachmentNames,
    };
  } catch (err) {
    console.error('[Jira] Error fetching issue:', err);
    return null;
  }
}

async function downloadAttachmentAsBase64(url: string, auth: string): Promise<string | null> {
  try {
    const res = await fetch(url, { headers: { Authorization: `Basic ${auth}` } });
    if (!res.ok) return null;
    const buffer = await res.arrayBuffer();
    return Buffer.from(buffer).toString('base64');
  } catch {
    return null;
  }
}

/**
 * Scans all fields of a Jira issue for ADF document nodes not covered by the
 * standard `description` field. This handles Jira instances that store the
 * actual description in project-specific custom fields.
 */
function extractCustomAdfFields(fields: Record<string, unknown>): { text: string; count: number } {
  const parts: string[] = [];
  let count = 0;
  for (const [key, value] of Object.entries(fields)) {
    if (key === 'description' || key === 'comment') continue;
    if (isAdfDoc(value)) {
      const text = extractJiraText(value as JiraAdfNode);
      if (text.length > 20) { // Skip near-empty templates
        parts.push(text);
        count++;
      }
    }
  }
  return { text: parts.join('\n\n').trim(), count };
}

function isAdfDoc(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as Record<string, unknown>).type === 'doc' &&
    Array.isArray((value as Record<string, unknown>).content)
  );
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

interface JiraAttachment {
  filename: string;
  mimeType: string;
  content: string; // download URL
}

interface JiraApiResponse extends Record<string, unknown> {
  fields: Record<string, unknown> & {
    summary?: string;
    description?: JiraAdfNode | null;
    status?: { name: string };
    labels?: string[];
    comment?: {
      comments: Array<{ body: JiraAdfNode }>;
    };
    attachment?: JiraAttachment[];
  };
}

