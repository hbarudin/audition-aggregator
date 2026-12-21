import { extractText as extractPdfText, getDocumentProxy } from 'unpdf';

const TIMEOUT_MS = 10_000;
// Discovery probes dozens of candidate paths per theater, most of which are
// dead ends. Waiting the full scrape timeout on each one makes a triage batch
// take minutes per theater, so callers can ask for a shorter one.

/**
 * Says what we are rather than claiming to be Chrome (#182). Measured across
 * all 428 theaters on 2026-12-21 against the old Chrome 125 string: 36 pages
 * became readable and 2 stopped. Each shape tried matters:
 * - Claiming to be Chrome without behaving like it at the connection level
 *   is what many sites refuse (403s), and Hillbarn resets the connection.
 * - "(compatible; …)", the usual crawler shape, is also reset by Hillbarn.
 * - A bare "Mozilla/5.0" is refused by ~50 sites (Goodman, Alliance, …).
 * - Moonlight and Middlesex County refuse anything that names a scraper.
 *   They are choosing not to be scraped, so we don't work around it.
 * Shared by the repair tools so they see what the scrape sees.
 */
export const USER_AGENT = 'Mozilla/5.0 AuditionAggregator/1.0 (+https://audition-aggregator.com)';
// Generous safety valve, not a budget: a 21k-char page is only ~6k input
// tokens against the model's 200k context, and the median theater page is
// under 3k chars. The previous 8k cap silently discarded most of the longer
// pages, so the parser only ever saw their first audition.
const MAX_TEXT_LENGTH = 100_000;

// Theaters put their real audition detail in PDFs often enough to matter
// (issue #160). The largest one seen is Alhambra's 4.8 MB packet; past this
// it is far more likely a season brochure full of photos than a breakdown.
const MAX_BODY_BYTES = 10 * 1024 * 1024;
// A season-long casting breakdown runs a few dozen pages. Anything longer is
// not an audition notice, and pdf.js walks every page on extraction.
const MAX_PDF_PAGES = 100;
// Below this many extracted characters per page the PDF is almost certainly a
// scan or an image export: there is no text layer for us to read. Skipped and
// logged rather than OCR'd, until we know how common they are.
const MIN_PDF_CHARS_PER_PAGE = 100;

/** A soft 404: a 200 page whose opening text says the page is gone. */
export const PAGE_NOT_FOUND_RE = /\b(page not found|404 not found|this page (doesn't|does not) exist|we couldn't find this page|page cannot be found)\b/i;

export interface FetchResult {
  text: string | null;
  status: number; // HTTP status, or 0 for network/timeout errors
  /** What the body turned out to be. Absent when nothing was read. */
  kind?: 'html' | 'pdf';
  /** The raw markup, for callers that need the page's links. HTML only. */
  html?: string;
  /** Where redirects ended up. Absent when nothing was read. */
  finalUrl?: string;
}

export async function fetchPage(
  url: string,
  opts: { timeoutMs?: number } = {}
): Promise<FetchResult> {
  const timeoutMs = opts.timeoutMs ?? TIMEOUT_MS;
  const controller = new AbortController();
  // Covers the body as well as the headers: a multi-megabyte PDF on a slow
  // server is exactly the download that would otherwise hang a run.
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      headers: { 'User-Agent': USER_AGENT },
    });

    if (!response.ok) {
      console.log(`  → HTTP ${response.status}`);
      return { text: null, status: response.status };
    }

    const contentType = response.headers.get('content-type') ?? '';
    const declared = Number(response.headers.get('content-length'));
    if (declared > MAX_BODY_BYTES) {
      console.log(`  → Too large: ${formatBytes(declared)} exceeds the ${formatBytes(MAX_BODY_BYTES)} limit`);
      controller.abort();
      return { text: null, status: response.status };
    }

    const body = await readCapped(response);
    if (!body) {
      console.log(`  → Too large: body passed the ${formatBytes(MAX_BODY_BYTES)} limit while downloading`);
      controller.abort();
      return { text: null, status: response.status };
    }

    // The header is not enough on its own: some hosts serve PDFs as
    // application/octet-stream, and some links have no .pdf extension at all
    // (Palm Canyon's). The magic bytes settle it.
    if (/application\/pdf/i.test(contentType) || startsWithPdfMagic(body)) {
      const text = await pdfToText(body);
      return { text, status: response.status, kind: 'pdf', finalUrl: response.url };
    }

    const html = decode(body, contentType);
    const { text, truncated, originalLength } = extractText(html);
    if (truncated) {
      console.log(`  → Page text truncated: ${originalLength} chars reduced to ${MAX_TEXT_LENGTH}`);
    }
    return { text, status: response.status, kind: 'html', html, finalUrl: response.url };
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      console.log(`  → Timeout after ${timeoutMs / 1000}s`);
    } else {
      console.log(`  → Fetch error: ${err}`);
    }
    return { text: null, status: 0 };
  } finally {
    clearTimeout(timeout);
  }
}

/** The whole body, or null if it ran past MAX_BODY_BYTES. */
async function readCapped(response: Response): Promise<Uint8Array | null> {
  if (!response.body) return new Uint8Array(0);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function startsWithPdfMagic(body: Uint8Array): boolean {
  // "%PDF-"
  return body.length >= 5 &&
    body[0] === 0x25 && body[1] === 0x50 && body[2] === 0x44 && body[3] === 0x46 && body[4] === 0x2d;
}

/** Honour the declared charset, as response.text() used to; UTF-8 otherwise. */
function decode(body: Uint8Array, contentType: string): string {
  const charset = contentType.match(/charset=["']?([\w-]+)/i)?.[1];
  if (charset) {
    try {
      return new TextDecoder(charset).decode(body);
    } catch {
      // Unknown label; fall through.
    }
  }
  return new TextDecoder('utf-8').decode(body);
}

/**
 * Text from a PDF's text layer, or null when there is none worth sending:
 * unparseable, too long, or (most likely) a scan.
 */
async function pdfToText(body: Uint8Array): Promise<string | null> {
  let pdf;
  try {
    // maxImageSize: a single declared image cannot make pdf.js allocate
    // gigabytes. We never decode images, but the cap costs nothing.
    // verbosity 0: pdf.js otherwise prints font-program warnings ("TT:
    // undefined function") for ordinary PDFs, burying the run's own log.
    pdf = await getDocumentProxy(body, { maxImageSize: 16_777_216, verbosity: 0 });
  } catch (err) {
    console.log(`  → PDF could not be parsed: ${err}`);
    return null;
  }

  try {
    if (pdf.numPages > MAX_PDF_PAGES) {
      console.log(`  → PDF has ${pdf.numPages} pages, over the ${MAX_PDF_PAGES}-page limit; skipping`);
      return null;
    }

    const { totalPages, text: raw } = await extractPdfText(pdf, { mergePages: true });
    const text = raw.replace(/\s+/g, ' ').trim();

    if (text.length < totalPages * MIN_PDF_CHARS_PER_PAGE) {
      console.log(`  → PDF looks scanned: ${text.length} chars of text across ${totalPages} page(s); skipping`);
      return null;
    }

    console.log(`  → PDF: ${totalPages} page(s), ${text.length} chars`);
    if (text.length > MAX_TEXT_LENGTH) {
      console.log(`  → PDF text truncated: ${text.length} chars reduced to ${MAX_TEXT_LENGTH}`);
    }
    return text.slice(0, MAX_TEXT_LENGTH);
  } catch (err) {
    console.log(`  → PDF text extraction failed: ${err}`);
    return null;
  } finally {
    // Frees pdf.js's per-document caches. Never allowed to throw: losing an
    // extracted page over cleanup would be a strange trade.
    await pdf.cleanup().catch(() => {});
  }
}

function formatBytes(n: number): string {
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}

function extractText(html: string): { text: string; truncated: boolean; originalLength: number } {
  const text = html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    text: text.slice(0, MAX_TEXT_LENGTH),
    truncated: text.length > MAX_TEXT_LENGTH,
    originalLength: text.length,
  };
}
