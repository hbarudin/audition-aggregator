import { Audition } from '@/lib/types';

// The table sorts on audition_date_start, but used to display only the
// free-text audition_dates. A row like "video submission by July 26;
// callbacks through October" then sat at the top of an ascending sort looking
// stale, because the reader was comparing against a column the sort never
// read (#150). This renders the parsed dates the sort and the expiry rules
// actually use, so the order is legible.

const MONTH_DAY = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
const MONTH_DAY_YEAR = new Intl.DateTimeFormat('en-US', {
  month: 'short',
  day: 'numeric',
  year: 'numeric',
  timeZone: 'UTC',
});

// The columns are plain YYYY-MM-DD dates. Read and formatted in UTC so a
// reader west of Greenwich does not see every date one day early.
function parse(iso: string): Date | null {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * A short label for the parsed audition dates -- "Apr 13", "Apr 13 – Oct 2",
 * "by Jul 26" -- or null when the parser found no date. The year is shown only
 * when a date falls outside the current year.
 */
export function auditionDateLabel(
  a: Pick<Audition, 'audition_date_start' | 'audition_date_end'>,
  now: Date = new Date()
): string | null {
  const start = a.audition_date_start ? parse(a.audition_date_start) : null;
  const end = a.audition_date_end ? parse(a.audition_date_end) : null;
  if (!start && !end) return null;

  const thisYear = now.getUTCFullYear();
  const fmt = (d: Date) => (d.getUTCFullYear() === thisYear ? MONTH_DAY : MONTH_DAY_YEAR).format(d);

  if (start && end && a.audition_date_start !== a.audition_date_end) {
    // Within one year the year is said once, at the end: "Jan 3 – Jan 9, 2027".
    const sameYear = start.getUTCFullYear() === end.getUTCFullYear();
    return `${sameYear ? MONTH_DAY.format(start) : fmt(start)} – ${fmt(end)}`;
  }
  if (start) return fmt(start);
  // Only an end date: a deadline. Sorts with the undated rows, since the
  // sort reads the start date.
  return `by ${fmt(end!)}`;
}
