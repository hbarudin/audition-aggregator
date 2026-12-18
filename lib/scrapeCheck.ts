import { fetchPage, PAGE_NOT_FOUND_RE } from '../scraper/fetch';
import { findAuditionPdfLinks } from '../scraper/linked-pdfs';

/**
 * A quick read of whether the daily scrape could use an audition page, for an
 * admin reviewing a theater before adding it. It fetches the page exactly as
 * the scraper does but stops short of the paid parse, so it judges whether
 * there is readable audition text, not whether auditions would be found.
 */

export type Verdict = 'good' | 'doubtful' | 'bad';

export interface Finding {
  verdict: Verdict;
  text: string;
}

export interface ScrapeCheck {
  verdict: Verdict;
  findings: Finding[];
}

// Under this much text a page has nothing to parse; the scraper would send
// the model a menu and a footer.
const THIN_TEXT = 500;
// Little text in very heavy markup means most of the page is drawn by
// JavaScript, which the scraper never runs. Set from 31 live pages on
// 2026-12-18: Garland (996 chars in 605 KB) and Amarillo Opera (907 in
// 656 KB) stood out; every other page under 1,500 chars was under 100 KB.
const LIGHT_TEXT = 1_500;
const HEAVY_HTML = 200_000;
const AUDITION_WORDS_RE = /\b(audition|auditions|casting|callbacks?|breakdowns?)\b/gi;

const RANK: Record<Verdict, number> = { good: 0, doubtful: 1, bad: 2 };

export async function checkScrapability(url: string): Promise<ScrapeCheck> {
  const target = publicHttpUrl(url);
  if (!target) return result([{ verdict: 'bad', text: 'Not a public web address.' }]);

  const page = await fetchPage(target.href);
  const findings: Finding[] = [];

  if (page.status === 0) {
    return result([{ verdict: 'bad', text: 'Couldn’t reach it: the connection failed or took over 10 seconds.' }]);
  }
  if (page.status === 404) {
    return result([{ verdict: 'bad', text: 'The page doesn’t exist (HTTP 404). The scraper would retire this theater.' }]);
  }
  if ([401, 403, 429, 503].includes(page.status)) {
    return result([{
      verdict: 'bad',
      text: `The server refused us (HTTP ${page.status}). That’s usually bot protection such as Cloudflare, which the scraper can’t get past, even if the page opens fine in your browser.`,
    }]);
  }
  if (page.status >= 400) {
    return result([{ verdict: 'bad', text: `The server returned an error (HTTP ${page.status}).` }]);
  }

  if (page.finalUrl) {
    const from = siteOf(target.hostname);
    const to = siteOf(new URL(page.finalUrl).hostname);
    if (from !== to) {
      findings.push({
        verdict: 'doubtful',
        text: `It redirects to ${to}. Make sure that’s still the theater’s site; lapsed domains get taken over.`,
      });
    }
  }

  if (!page.text) {
    findings.push({
      verdict: 'bad',
      text: page.kind === 'pdf'
        ? 'It’s a PDF with no readable text, probably a scan. The scraper skips those.'
        : 'Nothing readable came back (the file may be over the 10 MB limit).',
    });
    return result(findings);
  }

  if (PAGE_NOT_FOUND_RE.test(page.text.slice(0, 2_000))) {
    findings.push({ verdict: 'bad', text: 'The page says it can’t be found. The scraper would retire this theater.' });
    return result(findings);
  }

  const chars = page.text.length.toLocaleString('en-US');
  if (page.kind === 'pdf') {
    findings.push({ verdict: 'good', text: `It’s a PDF with ${chars} characters of readable text.` });
  } else if (page.text.length < LIGHT_TEXT && (page.html?.length ?? 0) > HEAVY_HTML) {
    findings.push({
      verdict: page.text.length < THIN_TEXT ? 'bad' : 'doubtful',
      text: `Only ${chars} characters of text in a ${Math.round(page.html!.length / 1024)} KB page. Most of it is probably drawn by JavaScript, which the scraper doesn’t run, so it sees only that much.`,
    });
  } else if (page.text.length < THIN_TEXT) {
    findings.push({ verdict: 'doubtful', text: `Very little text (${chars} characters). There may be nothing to parse.` });
  } else {
    findings.push({ verdict: 'good', text: `${chars} characters of readable text.` });
  }

  const mentions = page.text.match(AUDITION_WORDS_RE)?.length ?? 0;
  findings.push(
    mentions
      ? { verdict: 'good', text: `Mentions auditions or casting ${mentions} time${mentions === 1 ? '' : 's'}.` }
      : { verdict: 'doubtful', text: 'Never mentions auditions or casting. It may be the wrong page, or there are no auditions posted right now.' }
  );

  if (page.html) {
    const pdfs = findAuditionPdfLinks(page.html, page.finalUrl ?? target.href).length;
    if (pdfs) {
      findings.push({
        verdict: 'good',
        text: `Links ${pdfs} audition PDF${pdfs === 1 ? '' : 's'}, which the scraper reads too.`,
      });
    }
  }

  return result(findings);
}

function result(findings: Finding[]): ScrapeCheck {
  const verdict = findings.reduce<Verdict>((worst, f) => (RANK[f.verdict] > RANK[worst] ? f.verdict : worst), 'good');
  return { verdict, findings };
}

/**
 * The URL, if it is http(s) on a public hostname. The address comes from a
 * visitor's suggestion and the server fetches it, so local and private
 * targets are refused outright. Theater sites never live on a bare IP.
 */
function publicHttpUrl(raw: string): URL | null {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
  if (url.username || url.password) return null;
  const host = url.hostname.toLowerCase();
  if (!host.includes('.') || host.startsWith('[') || /^[\d.]+$/.test(host)) return null;
  if (/\.(local|localhost|internal|lan|home\.arpa)$/.test(host)) return null;
  return url;
}

/** example.org for www.example.org: enough to tell a cross-site redirect from a www one. */
function siteOf(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}
