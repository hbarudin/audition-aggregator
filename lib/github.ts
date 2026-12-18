const ISSUES_URL = 'https://api.github.com/repos/hbarudin/audition-aggregator/issues';

/** Opens an issue on the project repo. Returns an error message, or null on success. */
export async function createIssue(title: string, body: string, labels: string[]): Promise<string | null> {
  const res = await fetch(ISSUES_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ title, body, labels }),
  });

  if (res.ok) return null;
  const err = await res.json().catch(() => ({}));
  return (err as { message?: string }).message ?? 'Failed to submit.';
}

/**
 * Wraps visitor-typed text in a fenced block, so it shows verbatim: no
 * @-mentions that notify someone, no links or images, no markdown that
 * dresses it up as part of the issue template.
 */
export function quoteUntrusted(text: string): string {
  const longestRun = Math.max(0, ...(text.match(/`+/g) ?? []).map((r) => r.length));
  const fence = '`'.repeat(Math.max(3, longestRun + 1));
  return `${fence}text\n${text}\n${fence}`;
}
