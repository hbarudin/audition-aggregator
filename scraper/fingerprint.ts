import { createHash } from 'node:crypto';
import { buildParseRequest } from './parse';

/**
 * Skipping theaters whose page has not changed since their last good parse
 * (#185). Most audition pages are identical from one day to the next, and the
 * daily run used to send every one of them to the model anyway.
 *
 * The fingerprint covers exactly what would be parsed and how: the request
 * the batch would submit, built with a fixed date, plus the page url. So a
 * change to the page text, a linked PDF, the theater's name, the prompt, the
 * model or max_tokens all force a re-parse, with no version string anyone has
 * to remember to bump. The date is held fixed because the real request embeds
 * today's date in the system prompt and would otherwise never match.
 *
 * The url is included because a skipped theater keeps its old rows, and those
 * carry the source_url they were parsed from; a repaired url must re-parse.
 */

const FIXED_DATE = '2000-01-01';

/** Length of the hash kept in theaters.parsed_hash and in a batch custom_id. */
const HASH_HEX = 16;

/**
 * Re-parse at least this often even if nothing changed: a safety net, so a
 * date the model resolved wrongly on a page that never changes does not stand
 * forever. Year-less dates ("January 15") are resolved against today's date,
 * but under the year rule in parse.ts an unchanged page almost always comes
 * back with the same dates, so this need not be frequent. It was 6 days until
 * 2026-12-28, which made the forced re-parse about two-thirds of the daily
 * parse spend; #201 would narrow it to theaters with year-less listings.
 *
 * 29 days for a 30-day cycle because parsed_at is stamped at collect time, an
 * hour or so after the run starts: a 30-day cutoff would land a few minutes
 * short on day 30 and slip every forced re-parse to day 31.
 */
export const REPARSE_AFTER_DAYS = 29;

export function fingerprint(text: string, theaterName: string, url: string): string {
  const request = buildParseRequest(text, theaterName, FIXED_DATE);
  return createHash('sha256')
    .update(JSON.stringify({ url, request }))
    .digest('hex')
    .slice(0, HASH_HEX);
}

/**
 * Batch custom_id: `<theater uuid>_<hash>`, 53 characters against a limit of
 * 64, from the allowed set [a-zA-Z0-9_-]. A uuid has no underscore, so the
 * split is unambiguous.
 */
export function toCustomId(theaterId: string, hash: string): string {
  return `${theaterId}_${hash}`;
}

/**
 * Batches submitted before #185 carry a bare uuid; those still collect, they
 * just have no hash to record.
 */
export function fromCustomId(customId: string): { theaterId: string; hash: string | null } {
  const i = customId.indexOf('_');
  if (i === -1) return { theaterId: customId, hash: null };
  return { theaterId: customId.slice(0, i), hash: customId.slice(i + 1) || null };
}

/** Why a theater must be parsed this run, or null if it can be skipped. */
export function reparseReason(
  stored: { parsed_hash: string | null; parsed_at: string | null },
  hash: string,
  now = Date.now()
): string | null {
  if (!stored.parsed_hash || !stored.parsed_at) return 'no previous parse on record';
  if (stored.parsed_hash !== hash) return 'content changed';
  const age = now - new Date(stored.parsed_at).getTime();
  if (!(age < REPARSE_AFTER_DAYS * 86_400_000)) return `last parsed ${Math.floor(age / 86_400_000)} days ago`;
  return null;
}
