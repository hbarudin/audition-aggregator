import { redirect } from 'next/navigation';
import { isAdmin } from '@/lib/admin';
import { getIssue } from '@/lib/github';
import { parseSuggestion, parseSuggestionNumber, SUGGESTION_LABEL } from '@/lib/suggestion';
import { checkScrapability } from '@/lib/scrapeCheck';
import { findSimilarTheaters } from './actions';
import AddTheaterForm, { type Prefill } from './AddTheaterForm';

// Anyone can fill this in. An admin's entry is saved straight to the
// theaters table; anyone else's is filed as an issue for review.
//
// ?suggestion=N is the approve link on a suggestion issue: it prefills the
// form from that issue for an admin to check and save. The fields are read
// from GitHub, never from the URL, so a crafted link can't prefill anything.
export default async function AddTheaterPage({
  searchParams,
}: {
  searchParams: Promise<{ suggestion?: string | string[] }>;
}) {
  const admin = await isAdmin();
  const issueNumber = parseSuggestionNumber((await searchParams).suggestion);

  if (issueNumber && !admin) {
    redirect(`/admin/login?next=${encodeURIComponent(`/add-theater?suggestion=${issueNumber}`)}`);
  }
  if (!issueNumber) return <AddTheaterForm isAdmin={admin} />;

  return <AddTheaterForm isAdmin prefill={await loadSuggestion(issueNumber)} />;
}

async function loadSuggestion(issueNumber: number): Promise<Prefill> {
  const issue = await getIssue(issueNumber);
  if (!issue || !issue.labels.includes(SUGGESTION_LABEL)) {
    return { issueNumber, error: `Issue #${issueNumber} isn't a theater suggestion.` };
  }
  if (issue.state === 'closed') {
    return { issueNumber, error: `Suggestion #${issueNumber} is already closed.` };
  }
  const fields = parseSuggestion(issue.body);
  if (!fields) {
    return { issueNumber, error: `Couldn't read the fields in suggestion #${issueNumber}; copy them from the issue.` };
  }
  // Both run here so the form opens with their results already showing.
  const [duplicates, scrapeCheck] = await Promise.all([
    findSimilarTheaters(fields.name, fields.audition_page_url),
    checkScrapability(fields.audition_page_url),
  ]);
  return { issueNumber, fields, duplicates, scrapeCheck };
}
