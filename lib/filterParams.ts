import type { Audition } from '@/lib/types';

// The table's filters live in the URL so a filtered view can be bookmarked,
// shared, and survives a reload. Sort and direction are read by the server
// page; everything here is read once on load and then only written, by the
// client, as the reader changes the filters.
//
// Parsing is strict on purpose: a hand-edited or stale link with a bad value
// falls back to the default rather than producing a filter the controls cannot
// display (a state the dropdown has no option for, a radius not in the list).

export const US_STATES = [
  'AK','AL','AR','AZ','CA','CO','CT','DC','DE','FL','GA','HI','IA','ID','IL',
  'IN','KS','KY','LA','MA','MD','ME','MI','MN','MO','MS','MT','NC','ND','NE',
  'NH','NJ','NM','NV','NY','OH','OK','OR','PA','RI','SC','SD','TN','TX','UT',
  'VA','VT','WA','WI','WV','WY',
];

// Theaters are placed at their city's centroid, not their street address, so
// the error is roughly "how big is this town" -- a venue in the San Fernando
// Valley is stored as Los Angeles and measures from downtown. That is noise at
// 50 miles and a real distortion at 10, which is why the list starts there
// rather than lower.
export const RADII = [10, 25, 50, 75, 100, 150, 200, 300];
export const DEFAULT_RADIUS = 50;

// The yes/no facts a listing can be narrowed to. Each one has three answers --
// yes, no, and "the posting doesn't say" -- and the third is common: about
// half of upcoming listings never mention pay, and four in five never mention
// housing. So a flag filter shows confirmed yeses, and the ones that don't say
// are hidden but counted, one click from coming back (`includeUnstated`).
export const FLAGS = [
  { key: 'paid', param: 'paid', label: 'Paid', unstated: 'whether they pay' },
  { key: 'nonUnion', param: 'nonunion', label: 'Non-union OK', unstated: 'whether non-union actors can audition' },
  { key: 'housing', param: 'housing', label: 'Housing offered', unstated: 'whether housing is offered' },
] as const;

export type FlagKey = (typeof FLAGS)[number]['key'];

/** What the posting said: true, false, or null for not stated. */
export function flagValue(audition: Audition, key: FlagKey): boolean | null {
  if (key === 'paid') return audition.is_paid;
  if (key === 'nonUnion') return audition.non_union_ok;
  return audition.housing === 'yes' ? true : audition.housing === 'no' ? false : null;
}

/**
 * How a listing fares against the flags that are on: 'yes' if every one is
 * confirmed, 'no' if any is confirmed against, otherwise 'unstated'. A
 * confirmed no outranks a blank -- an unpaid listing that says nothing about
 * housing is out, not merely undecided.
 */
export function flagMatch(audition: Audition, on: FlagKey[]): 'yes' | 'no' | 'unstated' {
  let unstated = false;
  for (const key of on) {
    const value = flagValue(audition, key);
    if (value === false) return 'no';
    if (value === null) unstated = true;
  }
  return unstated ? 'unstated' : 'yes';
}

export interface Filters {
  query: string;
  state: string;
  fromDate: string;
  near: string;
  radius: number;
  flags: FlagKey[];
  includeUnstated: boolean;
  /**
   * Which tab of the upcoming list is open: listings with a parsed audition
   * date, or the ones without ("rolling submissions", "TBD"). See #155.
   */
  view: ListingView;
}

export type ListingView = 'scheduled' | 'ongoing';

export type RawSearchParams = Record<string, string | string[] | undefined>;

function first(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value) ?? '';
}

export function parseFilters(params: RawSearchParams): Filters {
  const state = first(params.state).toUpperCase();
  const fromDate = first(params.from);
  const radius = Number(first(params.radius));
  return {
    query: first(params.q),
    state: US_STATES.includes(state) ? state : '',
    fromDate: /^\d{4}-\d{2}-\d{2}$/.test(fromDate) ? fromDate : '',
    near: first(params.near),
    radius: RADII.includes(radius) ? radius : DEFAULT_RADIUS,
    flags: FLAGS.filter((f) => first(params[f.param]) === 'yes').map((f) => f.key),
    includeUnstated: first(params.unstated) === 'show',
    view: first(params.view) === 'ongoing' ? 'ongoing' : 'scheduled',
  };
}

/**
 * Writes the filters onto `params`, removing any that are at their default so
 * an unfiltered page keeps a clean URL. Other keys (sort, dir) are left alone.
 */
export function applyFilters(params: URLSearchParams, filters: Filters): URLSearchParams {
  const set = (key: string, value: string) =>
    value ? params.set(key, value) : params.delete(key);

  set('q', filters.query.trim());
  set('state', filters.state);
  set('from', filters.fromDate);
  set('near', filters.near.trim());
  // A radius with no location has nothing to measure from, so it is noise.
  set('radius', filters.near.trim() && filters.radius !== DEFAULT_RADIUS ? String(filters.radius) : '');
  for (const flag of FLAGS) set(flag.param, filters.flags.includes(flag.key) ? 'yes' : '');
  // Same reasoning: with no flag on, nothing is unstated.
  set('unstated', filters.flags.length > 0 && filters.includeUnstated ? 'show' : '');
  set('view', filters.view === 'ongoing' ? 'ongoing' : '');
  return params;
}
