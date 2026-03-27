import type { SentryIssue } from '../types/index.js';

const SENTRY_AUTH_TOKEN = process.env.SENTRY_AUTH_TOKEN;
const SENTRY_BASE_URL = process.env.SENTRY_BASE_URL ?? 'https://sentry.io';

// Supports URLs like:
// https://sentry.io/organizations/{org}/issues/{issueId}/
// https://sentry.io/issues/{issueId}/
// https://{org}.sentry.io/issues/{issueId}/
const SENTRY_URL_REGEX = /https?:\/\/(?:([a-z0-9-]+)\.)?sentry\.io\/(?:organizations\/([a-z0-9-]+)\/)?issues\/(\d+)/i;

export function extractSentryIssueId(text: string): { org: string; issueId: string } | null {
  const match = text.match(SENTRY_URL_REGEX);
  if (!match) return null;

  const subdomain = match[1]; // e.g. "keplr" from keplr.sentry.io
  const pathOrg = match[2]; // e.g. "keplr" from /organizations/keplr/
  const issueId = match[3];

  const org = pathOrg ?? subdomain ?? process.env.SENTRY_ORG ?? '';
  if (!org || !issueId) return null;

  return { org, issueId };
}

async function sentryFetch<T>(endpoint: string): Promise<T | null> {
  if (!SENTRY_AUTH_TOKEN) {
    console.warn('[Sentry] Missing SENTRY_AUTH_TOKEN, skipping Sentry enrichment');
    return null;
  }

  try {
    const response = await fetch(`${SENTRY_BASE_URL}/api/0/${endpoint}`, {
      headers: {
        Authorization: `Bearer ${SENTRY_AUTH_TOKEN}`,
        'Content-Type': 'application/json',
      },
    });

    if (!response.ok) {
      console.error(`[Sentry] ${endpoint} → ${response.status}`);
      return null;
    }

    return await response.json() as T;
  } catch (err) {
    console.error('[Sentry] Fetch error:', err);
    return null;
  }
}

interface SentryApiIssue {
  id: string;
  title: string;
  culprit: string;
  level: string;
  status: string;
  count: string;
  firstSeen: string;
  lastSeen: string;
  platform: string;
  metadata: {
    type?: string;
    value?: string;
    filename?: string;
    function?: string;
  };
  tags: Array<{ key: string; value: string }>;
}

interface SentryExceptionEntry {
  type: 'exception';
  data: {
    values: Array<{
      type: string;
      value: string;
      stacktrace?: {
        frames: Array<{
          filename: string;
          function: string;
          lineNo: number | null;
          colNo: number | null;
          absPath: string;
          context: Array<[number, string]>;
          inApp: boolean;
        }>;
      };
    }>;
  };
}

interface SentryBreadcrumbEntry {
  type: 'breadcrumbs';
  data: {
    values: Array<{
      message?: string;
      category?: string;
      data?: Record<string, unknown>;
      timestamp?: string;
    }>;
  };
}

interface SentryGenericEntry {
  type: string;
  data: Record<string, unknown>;
}

type SentryEntry = SentryExceptionEntry | SentryBreadcrumbEntry | SentryGenericEntry;

interface SentryApiEvent {
  eventID: string;
  title: string;
  entries: SentryEntry[];
  tags: Array<{ key: string; value: string }>;
  contexts: Record<string, Record<string, unknown>>;
}

export async function fetchSentryIssue(org: string, issueId: string): Promise<SentryIssue | null> {
  console.log(`[Sentry] Fetching issue ${issueId} (org: ${org})...`);

  // Fetch issue metadata
  const issue = await sentryFetch<SentryApiIssue>(`issues/${issueId}/`);
  if (!issue) return null;

  // Fetch latest event for stack trace and breadcrumbs
  const latestEvent = await sentryFetch<SentryApiEvent>(`issues/${issueId}/events/latest/`);

  // Extract stack trace
  let stackTrace = '';
  const exceptionFrames: SentryIssue['stackFrames'] = [];
  if (latestEvent) {
    const exceptionEntry = latestEvent.entries.find(
      (e): e is SentryExceptionEntry => e.type === 'exception'
    );
    if (exceptionEntry) {
      for (const exc of exceptionEntry.data.values) {
        stackTrace += `${exc.type}: ${exc.value}\n`;
        if (exc.stacktrace?.frames) {
          const appFrames = exc.stacktrace.frames
            .filter((f) => f.inApp)
            .reverse()
            .slice(0, 10);
          for (const frame of appFrames) {
            exceptionFrames.push({
              filename: frame.filename,
              function: frame.function,
              lineNo: frame.lineNo,
              absPath: frame.absPath,
              context: frame.context.map(([lineNo, code]) => `${lineNo}: ${code}`).join('\n'),
            });
            stackTrace += `  at ${frame.function} (${frame.filename}:${frame.lineNo})\n`;
          }
        }
      }
    }
  }

  // Extract breadcrumbs (last 15)
  let breadcrumbs: string[] = [];
  if (latestEvent) {
    const breadcrumbEntry = latestEvent.entries.find(
      (e): e is SentryBreadcrumbEntry => e.type === 'breadcrumbs'
    );
    if (breadcrumbEntry) {
      breadcrumbs = breadcrumbEntry.data.values
        .slice(-15)
        .map((b) => {
          const msg = b.message ?? '';
          const cat = b.category ?? '';
          return `[${cat}] ${msg}`.trim();
        })
        .filter(Boolean);
    }
  }

  // Extract relevant tags
  const relevantTagKeys = ['browser', 'os', 'url', 'environment', 'release', 'transaction'];
  const tags = (issue.tags ?? [])
    .filter((t) => relevantTagKeys.includes(t.key))
    .reduce<Record<string, string>>((acc, t) => {
      acc[t.key] = t.value;
      return acc;
    }, {});

  const result: SentryIssue = {
    id: issue.id,
    title: issue.title,
    culprit: issue.culprit,
    level: issue.level,
    status: issue.status,
    count: parseInt(issue.count, 10),
    firstSeen: issue.firstSeen,
    lastSeen: issue.lastSeen,
    platform: issue.platform,
    errorType: issue.metadata.type ?? '',
    errorValue: issue.metadata.value ?? '',
    stackTrace,
    stackFrames: exceptionFrames,
    breadcrumbs,
    tags,
    url: `${SENTRY_BASE_URL}/organizations/${org}/issues/${issueId}/`,
  };

  console.log(
    `[Sentry] ${issueId} fetched — "${result.title}" · level=${result.level} · occurrences=${result.count}` +
    `, stackFrames=${result.stackFrames.length}, breadcrumbs=${result.breadcrumbs.length}`
  );

  return result;
}
