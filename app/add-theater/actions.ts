'use server';

import { revalidatePath } from 'next/cache';
import { createClient } from '@supabase/supabase-js';
import { isAdmin } from '@/lib/admin';
import { geocodeCityState } from '@/lib/geo';
import { closeIssue, createIssue, getIssue, updateIssueBody } from '@/lib/github';
import { checkScrapability, type ScrapeCheck } from '@/lib/scrapeCheck';
import { siteUrl } from '@/lib/site';
import {
  approveLink,
  formatSuggestion,
  parseSuggestionNumber,
  SUGGESTION_LABEL,
  suggestionTitle,
  type Suggestion,
} from '@/lib/suggestion';
import { describeOwners, theatersUsingUrl } from '@/lib/theaterUrl';

function serverClient() {
  return createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );
}

export interface SimilarTheater {
  id: string;
  name: string;
  city: string;
  state: string;
  audition_page_url: string | null;
}

export async function findSimilarTheaters(name: string, url: string): Promise<SimilarTheater[]> {
  const sb = serverClient();
  const found: SimilarTheater[] = [];

  if (name.trim().length >= 3) {
    const { data } = await sb
      .from('theaters')
      .select('id, name, city, state, audition_page_url')
      .ilike('name', `%${name.trim()}%`)
      .limit(5);
    if (data) found.push(...data);
  }

  // Matched loosely (www, scheme, trailing slash), so the warning catches the
  // same page typed a slightly different way.
  // Best-effort here, since this runs as the reader types; addTheater repeats
  // the check and refuses on failure.
  if (url.trim()) {
    try {
      found.push(...(await theatersUsingUrl(sb, url)));
    } catch {
      // the warning is a convenience; the save is the gate
    }
  }

  // deduplicate by id
  return [...new Map(found.map((t) => [t.id, t])).values()];
}

// Admin only: it has the server fetch a page, and visitors' URLs are untrusted.
export async function checkAuditionPage(url: string): Promise<ScrapeCheck | null> {
  if (!(await isAdmin())) return null;
  return checkScrapability(url);
}

type FormState =
  | { success: true; theaterName: string; suggested: boolean; warning?: string }
  | { error: string }
  | null;

export async function addTheater(_prevState: FormState, formData: FormData): Promise<FormState> {
  const name = (formData.get('name') as string).trim();
  const city = (formData.get('city') as string).trim();
  const state = (formData.get('state') as string).trim();
  const audition_page_url = (formData.get('audition_page_url') as string).trim();
  const notes = (formData.get('notes') as string).trim() || '';

  if (!name || !city || !state || !audition_page_url) {
    return { error: 'Name, city, state, and audition page URL are required.' };
  }

  // Honeypot: hidden from people, filled in by form-spamming bots. Report
  // success so the bot has nothing to retry against.
  if ((formData.get('website') as string | null)?.trim()) {
    return { success: true, theaterName: name, suggested: true };
  }

  // Null when the city is not in the table. The row is still worth having;
  // scripts/geo/backfill-coordinates.ts picks it up if the city is corrected.
  const coordinates = geocodeCityState(city, state);

  // A similar name is only a warning (two theaters can share one), but a
  // shared audition page is always the same theater twice (#151).
  const sb = serverClient();
  const owners = await theatersUsingUrl(sb, audition_page_url);
  if (owners.length) {
    return { error: `That URL is already the audition page for ${describeOwners(owners)}.` };
  }

  if (!(await isAdmin())) {
    const error = await suggestTheater({ name, city, state, audition_page_url, notes });
    return error ? { error } : { success: true, theaterName: name, suggested: true };
  }

  const { error } = await sb
    .from('theaters')
    .insert({
      name,
      city,
      state,
      latitude: coordinates?.latitude ?? null,
      longitude: coordinates?.longitude ?? null,
      audition_page_url,
      notes,
      is_active: true,
    });

  if (error) return { error: error.message };

  // /theaters is ISR-cached for an hour; show the new theater now.
  revalidatePath('/theaters');

  // Added from a suggestion's approve link: close the issue it came from.
  const issueNumber = parseSuggestionNumber(formData.get('suggestion'));
  if (issueNumber) {
    const warning = await closeSuggestion(issueNumber, name);
    if (warning) return { success: true, theaterName: name, suggested: false, warning };
  }

  return { success: true, theaterName: name, suggested: false };
}

// Only ever closes an open suggestion issue, so a mistyped or stale number
// can't close an unrelated one.
async function closeSuggestion(issueNumber: number, name: string): Promise<string | null> {
  const issue = await getIssue(issueNumber);
  if (!issue || !issue.labels.includes(SUGGESTION_LABEL)) {
    return `Couldn't find suggestion #${issueNumber} to close; close it by hand.`;
  }
  if (issue.state === 'closed') return null;
  const error = await closeIssue(
    issueNumber,
    `Approved and added as “${name}” (active), so it's in the next daily scrape.`
  );
  return error ? `Couldn't close suggestion #${issueNumber} (${error}); close it by hand.` : null;
}

// The approve link needs the issue's own number, so it is added once the
// issue exists. If that edit fails the suggestion is still filed; it can be
// approved through /add-theater?suggestion=N by hand.
async function suggestTheater(s: Suggestion): Promise<string | null> {
  const created = await createIssue(suggestionTitle(s), formatSuggestion(s), ['backlog', SUGGESTION_LABEL]);
  if ('error' in created) return created.error;
  await updateIssueBody(created.number, `${formatSuggestion(s)}\n\n${approveLink(created.number, siteUrl)}`);
  return null;
}
