import Anthropic from '@anthropic-ai/sdk';

export const PARSE_MODEL = 'claude-haiku-4-5-20251001';

// List price for PARSE_MODEL in USD per million tokens, used only to estimate
// what a run cost (scraper/runs.ts). Kept beside the model so a model change
// updates the estimate in the same edit. The daily scrape goes through the
// Message Batches API, which bills half of this.
export const PARSE_PRICE_PER_MTOK = { input: 1, output: 5 };
export const BATCH_DISCOUNT = 0.5;

// A ceiling, not a reservation, so headroom is free. It needs to be generous
// because the failure is all-or-nothing rather than partial: a response cut
// mid-object leaves unbalanced JSON, JSON.parse throws, and none of the
// page's listings can be read. (The daily run then keeps the theater's
// previous listings rather than wiping them -- see collectBatch.)
const MAX_TOKENS = 8192;

// Created lazily so the API key is read after dotenv has loaded.
let _client: Anthropic | null = null;
export function getParseClient() {
  if (!_client) _client = new Anthropic();
  return _client;
}

export interface ParsedAudition {
  show_name: string | null;
  audition_dates: string | null;
  audition_date_start: string | null;
  audition_date_end: string | null;
  performance_dates: string | null;
  performance_date_end: string | null;
  is_paid: boolean | null;
  non_union_ok: boolean | null;
  housing: 'yes' | 'no' | 'unknown';
  is_expired: boolean;
}

/** One document's text: the audition page itself, or a PDF or detail page it links to. */
export interface Source {
  url: string;
  text: string;
}

/**
 * Join a theater's sources into the text the parser sees. A lone page is
 * passed through exactly as before, so the common case sends the same request
 * it always has; only a page with linked PDFs or detail pages gets labelled
 * sections.
 */
export function formatSources(sources: Source[]): string {
  if (sources.length === 1) return sources[0].text;
  return sources
    .map((s, i) => `[SOURCE ${i + 1}: ${s.url}]\n${s.text}\n[/SOURCE ${i + 1}]`)
    .join('\n\n');
}

/**
 * The exact request body for one page, shared by both callers: the immediate
 * path (parseAuditions, used by the repair tooling) and the batched path the
 * daily scrape submits. Keeping it in one function is the only thing stopping
 * the two from drifting -- a prompt change that reached one and not the other
 * would silently give the nightly run and the repair scripts different
 * extraction behaviour, and nothing would fail to announce it.
 *
 * Note on dates: today is baked in at build time, which for a batch is submit
 * time rather than collect time. A batch collected the next morning therefore
 * evaluated is_expired against the previous day. That is harmless -- the app
 * derives freshness from the date columns, never from is_expired (see the
 * column comment in supabase/schema.sql) -- but it is why is_expired must stay
 * a snapshot and not become load-bearing.
 *
 * `today` is overridable only so scraper/fingerprint.ts can build the request
 * with a fixed date and hash it: everything except the date then counts, so a
 * prompt or model change forces a re-parse with no version string to bump.
 */
export function buildParseRequest(
  pageText: string,
  theaterName: string,
  today = new Date().toISOString().split('T')[0]
): Anthropic.MessageCreateParamsNonStreaming {

  return {
    model: PARSE_MODEL,
    max_tokens: MAX_TOKENS,
    // Instructions are in the system prompt, scraped content is in the user turn.
    // This separation limits prompt injection from malicious page content.
    system: `You are a data extraction assistant for a theater audition aggregator.
Today's date is ${today}.

Extract audition listings from the theater page content provided and return ONLY a JSON object — no prose, no explanation, no markdown.

Return this exact structure:
{
  "auditions": [
    {
      "show_name": string or null,
      "audition_dates": string or null,
      "audition_date_start": "YYYY-MM-DD" or null,
      "audition_date_end": "YYYY-MM-DD" or null,
      "performance_dates": string or null,
      "performance_date_end": "YYYY-MM-DD" or null,
      "is_paid": true | false | null,
      "non_union_ok": true | false | null,
      "housing": "yes" | "no" | "unknown",
      "is_expired": true | false,
      "shows": [
        { "show_name": string, "performance_dates": string or null, "performance_date_end": "YYYY-MM-DD" or null }
      ]
    }
  ]
}

Field rules:
- audition_dates: the human-readable date string exactly as listed (e.g. "January 15–16" or "Rolling through March")
- audition_date_start: the earliest audition date as an ISO 8601 date (YYYY-MM-DD), or null if not determinable (e.g. "TBD", "ongoing", no date given)
- audition_date_end: the latest/last audition date as an ISO 8601 date (YYYY-MM-DD); same as audition_date_start for single-day auditions; null if not determinable
- performance_date_end: the last day of the production/season run as an ISO 8601 date (YYYY-MM-DD), inferred from performance_dates; null if not determinable. If performance_dates names a month or season without a day (e.g. "August 2026", "Summer 2026"), use the last day of that month or season. Only omit the year if the text genuinely gives no way to infer it.
- Dates written without a year, for every YYYY-MM-DD field: if the content gives the year elsewhere (a season name like "2026–27 Season", a nearby date with a year), use it. Otherwise, if the date names a weekday (e.g. "Sunday, November 22"), use the year closest to today in which that date falls on that weekday. Otherwise use the year that puts the date closest to today; a date that has already passed this year stays this year rather than moving to last year or next year.
- is_expired: true if ALL audition dates are before today's date
- is_paid: true if any compensation is mentioned, false if explicitly volunteer/unpaid, null if unknown
- non_union_ok: true if non-union actors can audition (including separate non-equity calls or open calls), false if union/AEA members only, null if not mentioned
- housing: "yes" if housing is offered, "no" if explicitly not offered, "unknown" if not mentioned
- A listing with no date is still a listing. If the page names a specific show, season, or audition event but gives no date — because the date sits behind a signup form, an application link, or a linked breakdown — return it with null dates rather than omitting it.
- shows: only for an audition that casts the roles in several named productions (e.g. "2027 Professional Company auditions for BEAUTIFUL, HAIRSPRAY, ELF"): list each production with its title alone and its own run. Each listed show becomes its own listing titled with that show alone, so any program or season name in show_name is dropped. Therefore NEVER give a shows list to an apprenticeship, internship, youth/teen/pre-show program, ensemble, or other training program, even when it names the shows its members appear in, because its name is what identifies it; put the shows in its performance_dates instead. Also omit shows for a season whose productions are not named. Otherwise omit it or use [].
- Do NOT return an entry for a page that only describes how auditioning works in general ("submit a headshot and resume", "auditions are by appointment", "we hold EPAs each spring") without naming a specific show, season, or audition event.
- The content may hold several sources, each marked [SOURCE n: url]: the theater's audition page and audition documents it links to. Return every listing found in any source; a listing that appears in only one source still counts. Merge two entries only when they are clearly the same show or audition event, and then combine what each source says about it (for example, a date that only the document gives).
- If no auditions are currently listed, return { "auditions": [] }`,
    messages: [
      {
        role: 'user',
        content: `Theater: ${theaterName}

[CONTENT]
${pageText}
[/CONTENT]`,
      },
    ],
  };
}

/**
 * Pull the validated rows out of a model response. Takes the response rather
 * than a page so the batched path, which only ever sees stored results, can
 * use the identical extraction.
 *
 * Returns null when the response could not be read at all -- distinct from an
 * empty array, which means the model read the page and found no auditions.
 * The difference matters to the caller: an empty page replaces a theater's
 * listings, an unreadable answer must leave them alone.
 *
 * Every way of failing gets its own log line plus the full raw response, so a
 * bad parse can be diagnosed from the run's output after the fact. One line
 * covering every failure ("invalid JSON") is how the input-truncation bug went
 * unnoticed for months.
 */
export function extractAuditions(
  content: Anthropic.ContentBlock[],
  stopReason: string | null,
  label: string
): ParsedAudition[] | null {
  if (stopReason === 'max_tokens') {
    console.log(`  → ${label}: response hit the ${MAX_TOKENS}-token ceiling, so its JSON is cut off and none of this page's listings can be read`);
  } else if (stopReason && stopReason !== 'end_turn') {
    console.log(`  → ${label}: response stopped early (stop_reason: ${stopReason})`);
  }

  const first = content[0];
  const raw = first?.type === 'text' ? first.text : '';

  const fail = (why: string): null => {
    console.log(`  → ${label}: unreadable response, ${why}`);
    console.log(`    --- raw response (${raw.length} chars) ---`);
    console.log(raw.replace(/^/gm, '    '));
    console.log(`    --- end raw response ---`);
    return null;
  };

  if (!first) return fail('no content blocks');
  if (first.type !== 'text') return fail(`first block is "${first.type}", not text`);

  // Extract the JSON object even if there's any surrounding text
  const match = raw.match(/\{[\s\S]*\}/);
  if (!match) return fail('no JSON object in it');

  let parsed: unknown;
  try {
    parsed = JSON.parse(match[0]);
  } catch (err) {
    return fail(`invalid JSON (${(err as Error).message})`);
  }

  const items = (parsed as { auditions?: unknown })?.auditions;
  if (!Array.isArray(items)) return fail('JSON has no "auditions" array');

  const expanded = items.flatMap(expandShows);
  const valid = expanded
    .map((a) => validateAudition(a, label))
    .filter((a): a is ParsedAudition => a !== null);

  // Rows the model returned but validation threw out are otherwise invisible:
  // the page would just look like it had fewer listings than it does.
  const dropped = expanded.length - valid.length;
  if (dropped > 0) {
    console.log(`  → ${label}: dropped ${dropped} of ${expanded.length} returned listing(s) with neither a show name nor a date`);
  }

  return valid;
}

/** One line's worth of what a parse cost and how it ended. */
export function describeUsage(usage: Anthropic.Usage, stopReason: string | null): string {
  return `${usage.input_tokens.toLocaleString('en-US')} in / ${usage.output_tokens.toLocaleString('en-US')} out tokens, ${stopReason ?? 'no stop_reason'}`;
}

/**
 * Parse one page immediately. The repair tooling (scripts/repair/*) and
 * scripts/test-scraper.ts use this: they are interactive, work a handful of
 * pages at a time, and need an answer now, so the 50% batch discount is not
 * worth a polling loop to them. The daily scrape goes through scraper/batch.ts
 * instead.
 */
export async function parseAuditions(
  pageText: string,
  theaterName: string
): Promise<ParsedAudition[]> {
  const response = await getParseClient().messages.create(
    buildParseRequest(pageText, theaterName)
  );
  console.log(`  → ${theaterName}: parsed (${describeUsage(response.usage, response.stop_reason)})`);
  // The repair tools only read listings and never overwrite stored rows, so
  // "unreadable" can safely collapse to "none found" here; the failure itself
  // has already been logged.
  return extractAuditions(response.content, response.stop_reason, theaterName) ?? [];
}

/**
 * Fan a season entry out into one entry per show it names. A season audition
 * stored as one row hides every show but the first behind the ellipsis and
 * can't be found by searching for the show. Asking the model to return one
 * entry per show did not work reliably: it kept adding the season entry
 * alongside the per-show ones, so the same audition was listed twice. It does
 * reliably list the shows inside the season entry, so the fan-out is done here.
 * Each show keeps the season's shared fields (dates, pay, union, housing) and
 * gets its own title and run. Shows without a usable title are ignored; if
 * none is usable the entry passes through as it was.
 */
function expandShows(raw: unknown): unknown[] {
  if (!raw || typeof raw !== 'object') return [raw];
  const { shows, ...shared } = raw as Record<string, unknown>;
  if (!Array.isArray(shows)) return [shared];
  const named = shows.filter(
    (s): s is Record<string, unknown> =>
      !!s && typeof s === 'object' &&
      typeof (s as Record<string, unknown>).show_name === 'string' &&
      ((s as Record<string, unknown>).show_name as string).trim() !== ''
  );
  if (named.length === 0) return [shared];
  return named.map((s) => ({
    ...shared,
    show_name: s.show_name,
    performance_dates: s.performance_dates ?? null,
    performance_date_end: s.performance_date_end ?? null,
  }));
}

// Validates and coerces LLM output — never trust raw LLM fields directly.
function validateAudition(raw: unknown, label: string): ParsedAudition | null {
  if (!raw || typeof raw !== 'object') return null;
  const a = raw as Record<string, unknown>;

  const housing =
    a.housing === 'yes' ? 'yes' : a.housing === 'no' ? 'no' : 'unknown';

  const isoDate = (v: unknown) => {
    const s = typeof v === 'string' ? v : null;
    return s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
  };

  const row: ParsedAudition = {
    show_name: typeof a.show_name === 'string' ? a.show_name.slice(0, 500) : null,
    audition_dates: typeof a.audition_dates === 'string' ? a.audition_dates.slice(0, 500) : null,
    audition_date_start: isoDate(a.audition_date_start),
    audition_date_end: isoDate(a.audition_date_end),
    performance_dates: typeof a.performance_dates === 'string' ? a.performance_dates.slice(0, 500) : null,
    performance_date_end: isoDate(a.performance_date_end),
    is_paid: typeof a.is_paid === 'boolean' ? a.is_paid : null,
    non_union_ok: typeof a.non_union_ok === 'boolean' ? a.non_union_ok : null,
    housing,
    is_expired: a.is_expired === true,
  };

  // A row needs to say *something*: either what you would be auditioning for,
  // or when. With neither it renders as a blank line in the app, and because
  // lib/expiry.ts keeps undated rows listed, one with no performance date
  // never ages out either. Six such rows are already live. Telling the model
  // to keep undated listings makes this shape much easier to produce, so the
  // floor is enforced here rather than left to the prompt.
  const named = row.show_name !== null && row.show_name.trim() !== '';
  const dated =
    row.audition_dates !== null ||
    row.audition_date_start !== null ||
    row.audition_date_end !== null;
  if (!named && !dated) return null;

  const mismatch = weekdayMismatch(row.audition_dates, row.audition_date_start);
  if (mismatch) {
    console.log(`  → ${label}: "${row.show_name ?? '(untitled)'}" ${mismatch}; the year may be wrong`);
  }

  return row;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
// Full names and the usual abbreviations, in WEEKDAYS order.
const WEEKDAY_PATTERNS = [
  /\bsun(day)?\b/i,
  /\bmon(day)?\b/i,
  /\btue(s|sday)?\b/i,
  /\bwed(s|nesday)?\b/i,
  /\bthu(r|rs|rsday)?\b/i,
  /\bfri(day)?\b/i,
  /\bsat(urday)?\b/i,
];

/**
 * The model has to supply the year for dates written without one, and has
 * got it wrong (#186): "Sunday, November 22" came back as 2025-11-22, a
 * Saturday, which sent a current listing to /past. When the text names
 * weekdays and no year, the start date should fall on one of them. A mismatch
 * is logged rather than corrected: weekday names also turn up for other
 * reasons ("callbacks Saturday"), so the check can't be sure enough to move a
 * date on its own.
 */
export function weekdayMismatch(text: string | null, isoStart: string | null): string | null {
  if (!text || !isoStart || /\b(19|20)\d{2}\b/.test(text)) return null;
  const named = WEEKDAYS.filter((_, i) => WEEKDAY_PATTERNS[i].test(text));
  if (named.length === 0) return null;
  const actual = WEEKDAYS[new Date(`${isoStart}T00:00:00Z`).getUTCDay()];
  if (named.includes(actual)) return null;
  return `audition_date_start ${isoStart} is a ${actual}, but audition_dates ("${text}") names ${named.join(', ')}`;
}
