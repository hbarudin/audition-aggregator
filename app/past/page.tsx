import type { Metadata } from 'next';
import Link from 'next/link';
import { Audition } from '@/lib/types';
import { fetchAuditions, VALID_SORTS } from '@/lib/auditionQuery';
import { newestScrape, pastFilter } from '@/lib/expiry';
import SearchableAuditionTable from '@/components/SearchableAuditionTable';
import { parseFilters, RawSearchParams } from '@/lib/filterParams';

export const metadata: Metadata = {
  title: 'Past auditions',
  description:
    'Past theater auditions for actors, singers, and dancers across the US. See which shows theaters have been casting and when their auditions were held.',
};

export const revalidate = 3600;

export default async function PastAuditions({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = await searchParams;
  const sortParam = typeof params.sort === 'string' ? params.sort : '';
  const sort = VALID_SORTS.includes(sortParam) ? sortParam : 'audition_dates';
  const direction = params.dir === 'desc' ? 'desc' : ('asc' as const);

  const { data: auditions, error } = await fetchAuditions(pastFilter(await newestScrape()), sort, direction);

  return (
    <main className="max-w-6xl mx-auto px-4 py-10">
      <header className="mb-8 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Past Auditions</h1>
          <p className="text-muted-foreground text-sm mt-1">Auditions whose dates have passed</p>
        </div>
        <Link href="/" className="text-sm text-muted-foreground hover:text-foreground transition-colors mt-1">
          ← Current auditions
        </Link>
      </header>

      {error && (
        <p className="mt-8 text-destructive text-sm">Could not load auditions: {error.message}</p>
      )}

      {!error && (!auditions || auditions.length === 0) && (
        <div className="mt-16 text-center text-muted-foreground">
          <p className="text-lg font-medium">No past auditions</p>
        </div>
      )}

      {auditions && auditions.length > 0 && (
        <SearchableAuditionTable
          auditions={auditions as Audition[]}
          sort={sort}
          direction={direction}
          initialFilters={parseFilters(params)}
          basePath="/past"
        />
      )}
    </main>
  );
}
