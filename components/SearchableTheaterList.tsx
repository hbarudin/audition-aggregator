'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { Theater } from '@/lib/types';
import { track } from '@/lib/analytics';
import NewTabNote from '@/components/NewTabNote';

interface Props {
  theaters: Theater[];
}

export default function SearchableTheaterList({ theaters }: Props) {
  const [query, setQuery] = useState('');
  const [debouncedQuery, setDebouncedQuery] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);

  // This page is statically cached, so admin status is asked for separately
  // rather than baked into the HTML every visitor shares.
  useEffect(() => {
    fetch('/api/admin/status')
      .then((res) => (res.ok ? res.json() : { admin: false }))
      .then((data: { admin: boolean }) => setIsAdmin(data.admin))
      .catch(() => setIsAdmin(false));
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => setDebouncedQuery(query), 250);
    return () => clearTimeout(timer);
  }, [query]);

  const filtered = debouncedQuery
    ? theaters.filter((t) => {
        const needle = debouncedQuery.toLowerCase();
        return (
          t.name.toLowerCase().includes(needle) ||
          t.city.toLowerCase().includes(needle)
        );
      })
    : theaters;

  const byState = filtered.reduce<Record<string, Theater[]>>((acc, t) => {
    const key = t.state || '?';
    if (!acc[key]) acc[key] = [];
    acc[key].push(t);
    return acc;
  }, {});

  const states = Object.keys(byState).sort();

  return (
    <div>
      <input
        type="search"
        aria-label="Search theaters or cities"
        placeholder="Search theaters or cities…"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        className="w-full rounded-md border border-input px-3 py-1.5 text-sm placeholder:text-muted-foreground focus:outline-none focus:ring-2 focus:ring-ring focus:border-transparent mb-6"
      />

      {!debouncedQuery && (
        <div className="flex flex-wrap gap-2 mb-8">
          {states.map((state) => (
            <a
              key={state}
              href={`#${state}`}
              className="text-xs font-medium text-muted-foreground hover:text-foreground border border-border rounded px-2 py-1 hover:border-ring transition-colors"
            >
              {state} <span className="text-muted-foreground">({byState[state].length})</span>
            </a>
          ))}
        </div>
      )}

      <p role="status" className="sr-only">
        {filtered.length === 1 ? '1 theater' : `${filtered.length} theaters`}
      </p>

      {filtered.length === 0 ? (
        <div className="mt-16 text-center text-muted-foreground">
          <p>No theaters match &ldquo;{debouncedQuery}&rdquo;</p>
          <p className="mt-2 text-sm">
            Know one we&rsquo;re missing?{' '}
            <Link href="/add-theater" className="text-link hover:underline">
              Add a theater
            </Link>
          </p>
        </div>
      ) : (
        <div className="space-y-10">
          {states.map((state) => (
            <section key={state} id={state}>
              <h2 className="text-xs font-semibold uppercase tracking-widest text-muted-foreground mb-3 pb-2 border-b border-border/60">
                {state}
              </h2>
              <ul className="space-y-2">
                {byState[state].map((t) => (
                  <li key={t.id} className="flex items-baseline gap-2">
                    {t.audition_page_url ? (
                      <a
                        href={t.audition_page_url}
                        target="_blank"
                        rel="noreferrer"
                        onClick={() =>
                          track('listing_click', { theater: t.name, from: 'theater_list' })
                        }
                        className="text-sm font-medium text-foreground hover:text-link hover:underline transition-colors"
                      >
                        {t.name}
                        <NewTabNote />
                      </a>
                    ) : (
                      <span className="text-sm font-medium text-foreground">{t.name}</span>
                    )}
                    <span className="text-xs text-muted-foreground">{t.city}</span>
                    {isAdmin && (
                      <a
                        href={`/admin/theaters/${t.id}`}
                        className="text-xs text-muted-foreground hover:text-link transition-colors ml-1"
                      >
                        edit
                      </a>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
