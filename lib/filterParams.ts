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

export interface Filters {
  query: string;
  state: string;
  fromDate: string;
  near: string;
  radius: number;
}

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
  return params;
}
