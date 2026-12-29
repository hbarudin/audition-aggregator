import type { Metadata } from 'next';
import Link from 'next/link';
import { supabase } from '@/lib/supabase';
import { Theater } from '@/lib/types';
import SearchableTheaterList from '@/components/SearchableTheaterList';

export const metadata: Metadata = {
  title: 'All theaters',
  description:
    'Browse the theaters Audition Aggregator follows across the US, from regional and community stages to summer stock and opera companies, listed by state.',
};

export const revalidate = 3600;

export default async function TheatersPage() {
  const { data: theaters, error } = await supabase
    .from('theaters')
    .select('*')
    .eq('is_active', true)
    .order('state', { ascending: true })
    .order('name', { ascending: true });

  if (error) {
    return (
      <main className="max-w-4xl mx-auto px-4 py-10">
        <p className="text-destructive text-sm">Could not load theaters: {error.message}</p>
      </main>
    );
  }

  const stateCount = new Set(theaters.map((t) => t.state)).size;

  return (
    <main className="max-w-4xl mx-auto px-4 py-10">
      <header className="mb-8 flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-2xl font-bold tracking-tight">All theaters</h1>
          <p className="text-muted-foreground text-sm mt-1">
            {theaters.length} theaters across {stateCount} states
          </p>
        </div>
        <Link href="/" className="text-sm text-muted-foreground hover:text-foreground transition-colors mt-1">
          ← Back
        </Link>
      </header>

      <SearchableTheaterList theaters={theaters as Theater[]} />
    </main>
  );
}
