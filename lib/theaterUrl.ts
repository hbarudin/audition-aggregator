import { SupabaseClient } from '@supabase/supabase-js';

// Two theater rows pointing at one audition page are one theater stored twice
// (#151): the page gets scraped twice a day and every listing on it shows
// twice. Three such pairs existed by 2026-12, all created when the repair
// workflow gave a URL to a theater whose twin already had it. Every path that
// writes audition_page_url checks here first.

/**
 * The form of a URL used to decide whether two theaters share a page:
 * scheme, a leading "www.", letter case in the host, a trailing slash and a
 * #fragment are all ignored. The path and query are kept, since two pages on
 * one site can belong to different theaters.
 *
 * It cannot see redirects: capitalrep.org and attherep.org were the same page
 * and still compare different.
 */
export function normalizeAuditionUrl(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  const host = url.hostname.toLowerCase().replace(/^www\./, '');
  const path = url.pathname.replace(/\/+$/, '');
  return `${host}${path}${url.search}`;
}

export interface UrlOwner {
  id: string;
  name: string;
  city: string;
  state: string;
  audition_page_url: string | null;
}

/**
 * Theaters other than `excludeId` whose audition page is the same as `url`.
 * Reads every URL and compares in code: the variants above cannot be matched
 * in a single query, and at a few hundred theaters the column is one small read.
 */
export async function theatersUsingUrl(
  supabase: SupabaseClient,
  url: string,
  excludeId?: string
): Promise<UrlOwner[]> {
  const target = normalizeAuditionUrl(url);
  if (!target) return [];

  const { data, error } = await supabase
    .from('theaters')
    .select('id, name, city, state, audition_page_url')
    .not('audition_page_url', 'is', null);
  // Failing open would let the duplicate through silently, which is the bug
  // this exists to prevent.
  if (error) throw new Error(`Could not check for duplicate URLs: ${error.message}`);

  return (data ?? []).filter(
    (t) => t.id !== excludeId && normalizeAuditionUrl(t.audition_page_url!) === target
  );
}

/** "Already used by X (City, ST)" for an error message. */
export function describeOwners(owners: UrlOwner[]): string {
  return owners.map((t) => `${t.name} (${t.city}, ${t.state})`).join(', ');
}
