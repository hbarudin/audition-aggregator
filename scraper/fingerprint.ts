import { createHash } from 'node:crypto';
import { buildParseRequest, type ParsedAudition } from './parse';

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
 * parse spend; #201 narrowed it to theaters whose current listings contain
 * year-less dates (theaters.has_yearless_dates, set at collect time by
 * hasYearlessDates). Everyone else waits FALLBACK_REPARSE_AFTER_DAYS, since
 * with every date written out in full there is nothing for today's date to
 * re-resolve. Having the model return a year-less flag was considered and
 * rejected: any prompt change invalidates every stored parsed_hash and costs
 * one full re-parse (~$0.72), the very cost this avoids.
 *
 * 29 days for a 30-day cycle because parsed_at is stamped at collect time, an
 * hour or so after the run starts: a 30-day cutoff would land a few minutes
 * short on day 30 and slip every forced re-parse to day 31. The fallback's 89
 * for a 90-day cycle is the same offset.
 */
export const REPARSE_AFTER_DAYS = 29;
export const FALLBACK_REPARSE_AFTER_DAYS = 89;

const MONTH_NAME =
  /\b(jan(uary)?|feb(ruary)?|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sept?(ember)?|oct(ober)?|nov(ember)?|dec(ember)?)\b/i;
const NUMERIC_DATE = /\b\d{1,2}\/\d{1,2}\b/;
const FOUR_DIGIT_YEAR = /\b\d{4}\b/;

/**
 * Whether any listing's as-written date string names a day or month with no
 * year, e.g. "January 15" or "3/14" (#201). Those are the strings the model
 * re-resolves against today's date, so only theaters with them need the
 * shorter forced re-parse. The ISO columns are ignored: they already carry the
 * model's resolved year; the risk is in the text. Show-level performance dates
 * need no separate pass, since expandShows has already copied them onto each
 * listing. Deliberately over-inclusive ("may" the verb, "3/14/27"): a false
 * positive costs one extra re-parse a month, a false negative a stale date.
 */
export function hasYearlessDates(
  auditions: Pick<ParsedAudition, 'audition_dates' | 'performance_dates'>[]
): boolean {
  const yearless = (s: string | null) =>
    !!s && (MONTH_NAME.test(s) || NUMERIC_DATE.test(s)) && !FOUR_DIGIT_YEAR.test(s);
  return auditions.some((a) => yearless(a.audition_dates) || yearless(a.performance_dates));
}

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
  // has_yearless_dates is optional so this works before the #201 migration
  // has run; missing counts as false.
  stored: { parsed_hash: string | null; parsed_at: string | null; has_yearless_dates?: boolean | null },
  hash: string,
  now = Date.now()
): string | null {
  if (!stored.parsed_hash || !stored.parsed_at) return 'no previous parse on record';
  if (stored.parsed_hash !== hash) return 'content changed';
  const age = now - new Date(stored.parsed_at).getTime();
  const limit = stored.has_yearless_dates ? REPARSE_AFTER_DAYS : FALLBACK_REPARSE_AFTER_DAYS;
  if (!(age < limit * 86_400_000)) return `last parsed ${Math.floor(age / 86_400_000)} days ago`;
  return null;
}
