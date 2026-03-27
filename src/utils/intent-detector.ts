export type ThreadIntent =
  | { type: 'retry' }
  | { type: 'deepen'; focusAspect: string }
  | { type: 'none' };

const RETRY_PATTERNS = [
  /\bretente\b/i,
  /\bretry\b/i,
  /\brelance\b/i,
  /\brecommence\b/i,
  /\bre[-\s]?analyse\b/i,
  /\bre[-\s]?tente\b/i,
];

const DEEPEN_PATTERNS = [
  /\bapprofondi(?:s|r)?\b/i,
  /\bapprofondis\b/i,
  /\bcreuse\b/i,
  /\bdétaille(?:r)?\b/i,
  /\bdetaille(?:r)?\b/i,
  /\bplus de détail(?:s)?\b/i,
  /\bplus de detail(?:s)?\b/i,
  /\bdéveloppe\b/i,
  /\bdeveloppe\b/i,
  /\bfocus sur\b/i,
  /\bexplique plus\b/i,
  /\bexpliquer plus\b/i,
  /\bdive\b/i,
  /\bdeep dive\b/i,
  /\bzoome sur\b/i,
  /\bzoomer sur\b/i,
];

function cleanText(text: string): string {
  // Remove @mentions and extra whitespace
  return text.replace(/<@[A-Z0-9]+>/g, '').trim();
}

function extractFocusAspect(text: string, pattern: RegExp): string {
  const match = text.match(pattern);
  if (!match) return text;
  const afterKeyword = text.slice(match.index! + match[0].length).trim();
  // Remove leading connectors like "sur", ":", "sur la", etc.
  const cleaned = afterKeyword.replace(/^(sur\s+|:\s*|sur\s+la\s+|sur\s+le\s+|sur\s+les\s+)/i, '').trim();
  return cleaned || text;
}

export function detectIntent(rawText: string): ThreadIntent {
  const text = cleanText(rawText);
  if (!text) return { type: 'none' };

  for (const pattern of RETRY_PATTERNS) {
    if (pattern.test(text)) return { type: 'retry' };
  }

  for (const pattern of DEEPEN_PATTERNS) {
    if (pattern.test(text)) {
      const focusAspect = extractFocusAspect(text, pattern);
      return { type: 'deepen', focusAspect };
    }
  }

  return { type: 'none' };
}
