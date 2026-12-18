import { supabase } from '@/lib/supabase';

// Freshness is derived from the typed date columns rather than the stored
// is_expired flag: the scraper's LLM sets that flag once at parse time and
// nothing recomputes it, so rows silently rot as their dates pass.
//
// Signals, in order of preference:
//   1. audition_date_end — the last day auditions are held.
//   2. audition_date_start — when the parser only found one date.
//   3. performance_date_end — for listings that give no audition date at all
//      ("rolling submissions"). A season that has already closed cannot still
//      be casting, so the run's end date ages the listing out.
//   4. scraped_at — also only for rows with no audition date (#156). A healthy
//      theater's rows are rewritten every run, so an old scraped_at means the
//      scraper has stopped refreshing them -- the fetch keeps failing (a 403
//      from a bot wall is the common case), the parse comes back unreadable,
//      or the theater was deactivated -- and nothing will ever age the row out.
// A row with an audition date is never hidden by staleness: its date says
// everything the reader needs.
//
// The two filters are exact complements: every row matches exactly one.

const today = () => new Date().toISOString().split('T')[0];

/**
 * How far behind the newest scrape an undated row may fall before it leaves
 * the upcoming list. Measured from the newest scrape, not from today: if the
 * scraper itself stops for two weeks, every row is equally old and none of
 * them is singled out (scraper/freshness.ts files an issue for that instead).
 */
export const UNDATED_STALE_AFTER_DAYS = 14;

/**
 * When the listings were last renewed: the newest scraped_at on the table.
 * Null when nothing has ever been scraped, or the read failed -- in which case
 * the staleness rule is skipped rather than guessed at.
 */
export async function newestScrape(): Promise<string | null> {
  const { data } = await supabase
    .from('auditions')
    .select('scraped_at')
    .not('scraped_at', 'is', null)
    .order('scraped_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data?.scraped_at ?? null;
}

function staleCutoff(newest: string | null): string | null {
  if (!newest) return null;
  const t = new Date(newest).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t - UNDATED_STALE_AFTER_DAYS * 86_400_000).toISOString();
}

const UNDATED = 'audition_date_end.is.null,audition_date_start.is.null';

// Every case is spelled out as a flat and(...) group rather than one group
// wrapping an or(...), so no clause depends on nested boolean parsing. That
// is why "fresh" is two groups each: a recent scraped_at, or none at all
// (never written -- not evidence of staleness).
export function upcomingFilter(newest: string | null): string {
  const t = today();
  const cutoff = staleCutoff(newest);
  const fresh = cutoff ? [`scraped_at.gte.${cutoff}`, 'scraped_at.is.null'] : [null];
  const undated = (season: string) =>
    fresh.map((f) => `and(${[UNDATED, season, f].filter(Boolean).join(',')})`);
  return [
    `audition_date_end.gte.${t}`,
    `and(audition_date_end.is.null,audition_date_start.gte.${t})`,
    ...undated('performance_date_end.is.null'),
    ...undated(`performance_date_end.gte.${t}`),
  ].join(',');
}

export function pastFilter(newest: string | null): string {
  const t = today();
  const cutoff = staleCutoff(newest);
  return [
    `audition_date_end.lt.${t}`,
    `and(audition_date_end.is.null,audition_date_start.lt.${t})`,
    `and(${UNDATED},performance_date_end.lt.${t})`,
    ...(cutoff ? [`and(${UNDATED},scraped_at.lt.${cutoff})`] : []),
  ].join(',');
}
