const ISSUES_URL = 'https://api.github.com/repos/hbarudin/audition-aggregator/issues';

const HEADERS = {
  Authorization: `Bearer ${process.env.GITHUB_TOKEN}`,
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
  'Content-Type': 'application/json',
};

export interface Issue {
  number: number;
  state: 'open' | 'closed';
  body: string;
  labels: string[];
}

async function errorMessage(res: Response): Promise<string> {
  const err = await res.json().catch(() => ({}));
  return (err as { message?: string }).message ?? `GitHub returned ${res.status}.`;
}

/** Opens an issue on the project repo. */
export async function createIssue(
  title: string,
  body: string,
  labels: string[]
): Promise<{ number: number } | { error: string }> {
  const res = await fetch(ISSUES_URL, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ title, body, labels }),
  });
  if (!res.ok) return { error: await errorMessage(res) };
  const { number } = (await res.json()) as { number: number };
  return { number };
}

export async function getIssue(number: number): Promise<Issue | null> {
  const res = await fetch(`${ISSUES_URL}/${number}`, { headers: HEADERS, cache: 'no-store' });
  if (!res.ok) return null;
  const data = (await res.json()) as {
    number: number;
    state: 'open' | 'closed';
    body: string | null;
    labels: { name: string }[];
  };
  return { number: data.number, state: data.state, body: data.body ?? '', labels: data.labels.map((l) => l.name) };
}

export async function updateIssueBody(number: number, body: string): Promise<string | null> {
  const res = await fetch(`${ISSUES_URL}/${number}`, {
    method: 'PATCH',
    headers: HEADERS,
    body: JSON.stringify({ body }),
  });
  return res.ok ? null : errorMessage(res);
}

/** Comments on an issue, then closes it as completed. */
export async function closeIssue(number: number, comment: string): Promise<string | null> {
  const commented = await fetch(`${ISSUES_URL}/${number}/comments`, {
    method: 'POST',
    headers: HEADERS,
    body: JSON.stringify({ body: comment }),
  });
  if (!commented.ok) return errorMessage(commented);
  const res = await fetch(`${ISSUES_URL}/${number}`, {
    method: 'PATCH',
    headers: HEADERS,
    body: JSON.stringify({ state: 'closed', state_reason: 'completed' }),
  });
  return res.ok ? null : errorMessage(res);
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
