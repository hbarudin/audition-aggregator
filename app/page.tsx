import type { Metadata } from 'next';
import Link from 'next/link';
import { siteDescription, siteUrl } from '@/lib/site';
import { Audition } from '@/lib/types';
import { fetchAuditions, VALID_SORTS } from '@/lib/auditionQuery';
import { newestScrape, upcomingFilter } from '@/lib/expiry';
import SearchableAuditionTable from '@/components/SearchableAuditionTable';
import { parseFilters, RawSearchParams } from '@/lib/filterParams';
import UpdatedAgo from '@/components/UpdatedAgo';

export const metadata: Metadata = {
  description:
    'Browse upcoming auditions for actors, singers, and dancers at theaters across the US. Search by show or theater, filter by location, and sort by date.',
};

export const revalidate = 3600;

// Structured data telling search engines the site's name and what it covers.
const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'WebSite',
  name: 'Audition Aggregator',
  url: `${siteUrl}/`,
  description: siteDescription,
};

export default async function Home({
  searchParams,
}: {
  searchParams: Promise<RawSearchParams>;
}) {
  const params = await searchParams;
  const sortParam = typeof params.sort === 'string' ? params.sort : '';
  const sort = VALID_SORTS.includes(sortParam) ? sortParam : 'audition_dates';
  const direction = params.dir === 'desc' ? 'desc' : ('asc' as const);

  // Read first: it is both the "updated" line and the reference point for
  // dropping undated rows the scraper stopped refreshing (lib/expiry.ts).
  const lastScrape = await newestScrape();
  const { data: auditions, error } = await fetchAuditions(upcomingFilter(lastScrape), sort, direction);

  return (
    <main className="max-w-6xl mx-auto px-4 py-10">
      <script
        type="application/ld+json"
        // Escaping "<" keeps a value from closing the script tag early.
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd).replace(/</g, '\\u003c') }}
      />
      <header className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">Audition Aggregator</h1>
          <p className="text-muted-foreground text-sm mt-1">
            Theater auditions, updated daily
            {lastScrape && <UpdatedAgo iso={lastScrape} />}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 sm:mt-1 sm:shrink-0">
          <Link href="/add-theater" className="py-1.5 sm:py-0 text-sm text-muted-foreground hover:text-foreground transition-colors">
            + Add theater
          </Link>
          <Link href="/theaters" className="py-1.5 sm:py-0 text-sm text-muted-foreground hover:text-foreground transition-colors">
            All theaters
          </Link>
          <Link href="/past" className="py-1.5 sm:py-0 text-sm text-muted-foreground hover:text-foreground transition-colors">
            Past auditions →
          </Link>
        </div>
      </header>

      {error && (
        <p className="mt-8 text-destructive text-sm">Could not load auditions: {error.message}</p>
      )}

      {!error && (!auditions || auditions.length === 0) && (
        <div className="mt-16 text-center text-muted-foreground">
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
          groupUndated
        />
      )}
    </main>
  );
}
