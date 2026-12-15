'use client';

import { useSyncExternalStore } from 'react';

// The page around this is cached for up to an hour, so "3 hours ago" worked
// out on the server could be an hour wrong by the time anyone reads it. The
// clock is read in the browser instead, through an external store rather
// than an effect: the server snapshot is null, so the first render matches
// the HTML exactly, and the phrase appears once the browser takes over.

const MINUTE = 60_000;

function subscribe(onChange: () => void) {
  const timer = setInterval(onChange, MINUTE);
  return () => clearInterval(timer);
}

// Whole minutes, so the snapshot holds still between ticks; a raw Date.now()
// would differ on every read and React would re-render without end.
const getMinute = () => Math.floor(Date.now() / MINUTE);
const getServerMinute = () => null;

const relative = new Intl.RelativeTimeFormat('en-US', { numeric: 'auto' });

function phrase(updated: Date, nowMinute: number): string {
  const minutes = Math.max(0, nowMinute - Math.floor(updated.getTime() / MINUTE));
  if (minutes < 60) return 'within the last hour';
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return relative.format(-hours, 'hour');
  // "yesterday", then "2 days ago", from numeric: 'auto'.
  return relative.format(-Math.floor(hours / 24), 'day');
}

export default function UpdatedAgo({ iso }: { iso: string }) {
  const nowMinute = useSyncExternalStore(subscribe, getMinute, getServerMinute);
  if (nowMinute === null) return null;

  const updated = new Date(iso);
  return (
    <span className="text-muted-foreground/80">
      {' · '}Listings updated{' '}
      <time dateTime={iso} title={updated.toLocaleString()}>
        {phrase(updated, nowMinute)}
      </time>
    </span>
  );
}
