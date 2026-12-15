import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { Audition } from '@/lib/types';
import { upcomingFilter } from '@/lib/expiry';
import SearchableAuditionTable from '@/components/SearchableAuditionTable';
import { parseFilters, RawSearchParams } from '@/lib/filterParams';
import UpdatedAgo from '@/components/UpdatedAgo';

export const revalidate = 3600;

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = await searchParams;
  const validSorts = ['audition_dates', 'is_paid', 'show_name', 'theater_name', 'non_union_ok', 'housing'];
  const sortParam = typeof params.sort === 'string' ? params.sort : '';
  const sort = validSorts.includes(sortParam) ? sortParam : 'audition_dates';
  const direction = params.dir === 'desc' ? 'desc' : ('asc' as const);

  let query = supabase
    .from('auditions')
    .select('*, theater:theaters(name, city, state, latitude, longitude)')
    .or(upcomingFilter());

  if (sort === 'theater_name') {
    query = query.order('name', { referencedTable: 'theaters', ascending: direction === 'asc', nullsFirst: false });
  } else if (sort === 'audition_dates') {
    query = query.order('audition_date_start', { ascending: direction === 'asc', nullsFirst: false });
  } else {
    query = query.order(sort, { ascending: direction === 'asc', nullsFirst: false });
  }

  const [{ data: auditions, error }, { data: lastScrape }] = await Promise.all([
    query,
    supabase
      .from('auditions')
      .select('scraped_at')
      .not('scraped_at', 'is', null)
      .order('scraped_at', { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  return (
    <main className="max-w-6xl mx-auto px-4 py-10">
      <header className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Audition Aggregator</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Non-union theater auditions, updated daily
            {lastScrape?.scraped_at && <UpdatedAgo iso={lastScrape.scraped_at} />}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:mt-1 sm:shrink-0">
          <Link href="/add-theater" className="py-1.5 sm:py-0 text-sm text-muted-foreground/80 hover:text-muted-foreground transition-colors">
            + Add theater
          </Link>
          <Link href="/theaters" className="py-1.5 sm:py-0 text-sm text-muted-foreground/80 hover:text-muted-foreground transition-colors">
            All theaters
          </Link>
          <Link href="/past" className="py-1.5 sm:py-0 text-sm text-muted-foreground/80 hover:text-muted-foreground transition-colors">
            Past auditions →
          </Link>
        </div>
      </header>

      {error && (
        <p className="mt-8 text-destructive text-sm">Could not load auditions: {error.message}</p>
      )}

      {!error && (!auditions || auditions.length === 0) && (
        <div className="mt-16 text-center text-muted-foreground/80">
          <p className="text-lg font-medium">No auditions yet</p>
          <p className="text-sm mt-2">The scraper will populate this list once it runs.</p>
        </div>
      )}

      {auditions && auditions.length > 0 && (
        <SearchableAuditionTable
          auditions={auditions as Audition[]}
          sort={sort}
          direction={direction}
          initialFilters={parseFilters(params)}
          basePath="/"
        />
      )}
    </main>
  );
}
