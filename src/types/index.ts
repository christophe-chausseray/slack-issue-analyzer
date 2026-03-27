export interface ParsedMessage {
  text: string;
  jiraUrl: string | null;
  sentryRef: { org: string; issueId: string } | null;
  imageUrls: string[];
}

export interface JiraIssue {
  key: string;
  summary: string;
  description: string;
  status: string;
  labels: string[];
  comments: string[];
  images: string[]; // base64-encoded image attachments
  videoAttachmentNames: string[]; // filenames of video attachments (not analyzable)
}

export interface SentryIssue {
  id: string;
  title: string;
  culprit: string;
  level: string;
  status: string;
  count: number;
  firstSeen: string;
  lastSeen: string;
  platform: string;
  errorType: string;
  errorValue: string;
  stackTrace: string;
  stackFrames: Array<{
    filename: string;
    function: string;
    lineNo: number | null;
    absPath: string;
    context: string;
  }>;
  breadcrumbs: string[];
  tags: Record<string, string>;
  url: string;
}

export interface GitHubCodeSnippet {
  repo: string;
  path: string;
  content: string;
  url: string;
}

export type UserRole = 'developer' | 'product' | 'unknown';

export interface AnalysisContext {
  problemDescription: string;
  jiraIssue: JiraIssue | null;
  sentryIssue: SentryIssue | null;
  codeSnippets: GitHubCodeSnippet[];
  images: string[]; // base64 encoded
  userRole: UserRole;
  focusAspect?: string; // deepening mode: specific aspect to focus on
}

export interface ClaudeAnalysis {
  summary: string;
  rootCause: string;
  solution: string;
  affectedFiles: string[];
  warnings: string[];
}
