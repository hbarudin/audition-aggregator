import { quoteUntrusted } from './github';

/**
 * A visitor's theater suggestion, as filed in a GitHub issue labeled
 * SUGGESTION_LABEL. The site writes the issue body and later reads it back to
 * prefill the admin form, so formatSuggestion and parseSuggestion must agree.
 */
export interface Suggestion {
  name: string;
  city: string;
  state: string;
  audition_page_url: string;
  notes: string;
}

export const SUGGESTION_LABEL = 'new-theater';

const FIELDS: [keyof Suggestion, string][] = [
  ['name', 'Name'],
  ['city', 'City'],
  ['state', 'State'],
  ['audition_page_url', 'Audition page URL'],
  ['notes', 'Notes'],
];

export function suggestionTitle(s: Suggestion): string {
  return `New theater: ${s.name} (${s.city}, ${s.state})`.replace(/\s+/g, ' ').slice(0, 120);
}

// Every field is visitor-typed, so each goes in a fenced block.
export function formatSuggestion(s: Suggestion): string {
  return [
    'A visitor suggested this theater for the daily scrape.',
    ...FIELDS.map(([key, label]) => `**${label}**\n${s[key] ? quoteUntrusted(s[key]) : '_(none)_'}`),
  ].join('\n\n');
}

export function approveLink(issueNumber: number, siteUrl: string): string {
  return `**[Review and add this theater →](${siteUrl}/add-theater?suggestion=${issueNumber})**`;
}

/**
 * Reads the fields back out of an issue body, strictly in order: the first
 * label is searched for, and each later one must follow the previous field
 * directly. A visitor who types a fake `**City**` block inside their Name is
 * still inside Name's fence, which is longer than any backtick run they typed,
 * so it is read as part of Name and never as a field.
 */
export function parseSuggestion(body: string): Suggestion | null {
  // An issue edited in GitHub's web editor comes back with CRLF line endings.
  body = body.replace(/\r\n/g, '\n');
  const out: Partial<Suggestion> = {};
  const start = body.indexOf(`**${FIELDS[0][1]}**\n`);
  if (start === -1) return null;
  let rest = body.slice(start);
  for (const [key, label] of FIELDS) {
    const heading = `**${label}**\n`;
    if (!rest.startsWith(heading)) return null;
    rest = rest.slice(heading.length);
    if (rest.startsWith('_(none)_')) {
      out[key] = '';
      rest = rest.slice('_(none)_'.length);
    } else {
      const m = rest.match(/^(`{3,})text\n([\s\S]*?)\n\1(?=\n|$)/);
      if (!m) return null;
      out[key] = m[2];
      rest = rest.slice(m[0].length);
    }
    rest = rest.replace(/^\n+/, '');
  }
  return out as Suggestion;
}

/** The issue number from a ?suggestion= param or form field, or null if it isn't one. */
export function parseSuggestionNumber(raw: unknown): number | null {
  if (typeof raw !== 'string' || !/^[1-9]\d{0,6}$/.test(raw)) return null;
  return Number(raw);
}
