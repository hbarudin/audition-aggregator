export interface Theater {
  id: string;
  name: string;
  city: string;
  state: string;
  // City centroid; null when the city could not be geocoded. See lib/geo.
  latitude: number | null;
  longitude: number | null;
  audition_page_url: string | null;
  notes: string;
  is_active: boolean;
  created_at: string;
  // Scraper bookkeeping (#185): fingerprint of the last successfully written
  // parse, and when. Null until a parse has been written. See scraper/fingerprint.ts.
  parsed_hash: string | null;
  parsed_at: string | null;
  // #201: the last written parse had as-written dates with no year, which is
  // what earns the shorter forced re-parse interval.
  has_yearless_dates: boolean;
}

export interface Audition {
  id: string;
  theater_id: string;
  theater?: Theater;
  show_name: string | null;
  audition_dates: string | null;
  audition_date_start: string | null;
  audition_date_end: string | null;
  performance_dates: string | null;
  performance_date_end: string | null;
  is_paid: boolean | null;
  non_union_ok: boolean | null;
  housing: 'yes' | 'no' | 'unknown';
  source_url: string | null;
  scraped_at: string | null;
  is_expired: boolean;
  created_at: string;
}

export type SortField = 'audition_dates' | 'is_paid' | 'theater_name';
export type SortDirection = 'asc' | 'desc';

export interface AuditionFilters {
  sort: SortField;
  direction: SortDirection;
  showExpired: boolean;
}
