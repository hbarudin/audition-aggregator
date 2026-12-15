import { supabase } from '@/lib/supabase';
import { Audition } from '@/lib/types';

export const VALID_SORTS = ['audition_dates', 'is_paid', 'show_name', 'theater_name', 'non_union_ok', 'housing'];

// Supabase's API returns at most 1,000 rows per request and says nothing when
// it stops there. At 462 listings that is not biting yet, but it would fail
// silently -- the list would just look shorter -- so every page is read.
const PAGE = 1_000;

/**
 * Every audition matching `filter` (an `or()` expression from lib/expiry.ts),
 * in the order the table asked for.
 */
export async function fetchAuditions(
  filter: string,
  sort: string,
  direction: 'asc' | 'desc',
  pageSize = PAGE
): Promise<{ data: Audition[] | null; error: { message: string } | null }> {
  const ascending = direction === 'asc';

  // Built fresh per page: query builders are mutable, and reusing one across
  // range() calls is not something to depend on.
  const build = () => {
    let query = supabase
      .from('auditions')
      .select('*, theater:theaters(name, city, state, latitude, longitude)')
      .or(filter);

    if (sort === 'theater_name') {
      query = query.order('name', { referencedTable: 'theaters', ascending, nullsFirst: false });
    } else if (sort === 'audition_dates') {
      query = query.order('audition_date_start', { ascending, nullsFirst: false });
    } else {
      query = query.order(sort, { ascending, nullsFirst: false });
    }
    // Most sort columns are full of ties (is_paid, housing), and Postgres does
    // not promise a stable order among them between requests. Without a unique
    // tiebreaker, paging by offset can repeat a row or skip one.
    return query.order('id');
  };

  const rows: Audition[] = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await build().range(from, from + pageSize - 1);
    if (error) return { data: null, error };
    rows.push(...((data ?? []) as Audition[]));
    if (!data || data.length < pageSize) break;
  }
  return { data: rows, error: null };
}
