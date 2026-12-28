import { sendGAEvent } from '@next/third-parties/google';

// The ID is only set in Vercel's Production environment, so local dev and
// preview deploys load no tag and send nothing -- the numbers stay the real
// site's. It is not a secret: it ships in every page's source either way.
export const GA_ID = process.env.NEXT_PUBLIC_GA_ID;

// The event names are the ones the GA reports are built on, so they live here
// rather than as strings scattered through the components.
type Events = {
  // Someone left for a theater's own posting: the clearest sign the site did
  // its job. `from` says which list they found it in.
  listing_click: { theater: string; show?: string; from: 'table' | 'card' | 'theater_list' };
  // GA's recommended event name, so it lands in the built-in search reports.
  search: { search_term: string; results: number };
  // Filters that left nothing on screen: the demand the listings don't meet.
  // `flags` is the yes/no filters that were on, comma-separated (paid,housing).
  no_results: { search_term?: string; state?: string; radius?: number; flags?: string };
  // Deliberately carries no place. A ZIP is too close to an address to send,
  // and GA already reports visitors' approximate location on its own.
  location_set: { radius: number };
  feedback_submit: Record<string, never>;
  tip_click: Record<string, never>;
  theater_suggest: Record<string, never>;
};

// sendGAEvent warns on every call when the tag never loaded, which is every
// call in dev and on /admin, so those are dropped here instead.
export function track<E extends keyof Events>(event: E, params: Events[E]) {
  if (!GA_ID || typeof window === 'undefined' || !window.dataLayer) return;
  sendGAEvent('event', event, params);
}
