export interface ParsedMessage {
  text: string;
  jiraUrl: string | null;
  imageUrls: string[];
}

export interface JiraIssue {
  key: string;
  summary: string;
  description: string;
  status: string;
  labels: string[];
  comments: string[];
}

export interface GitHubCodeSnippet {
  repo: string;
  path: string;
  content: string;
  url: string;
}

export interface AnalysisContext {
  problemDescription: string;
  jiraIssue: JiraIssue | null;
  codeSnippets: GitHubCodeSnippet[];
  images: string[]; // base64 encoded
}

export interface ClaudeAnalysis {
  summary: string;
  rootCause: string;
  solution: string;
  affectedFiles: string[];
  warnings: string[];
}
