import { fetchPage, PAGE_NOT_FOUND_RE } from './fetch';
import type { Source } from './parse';

/**
 * Some theaters' audition page is only an index: a list of show titles, each
 * linking to a page of its own that holds the dates and requirements. The
 * index alone parses to nothing. Broadway Theatre of Pitman is the case that
 * found this: /auditions/ lists seven shows, and Les Misérables' January
 * auditions were only on /les-miserables/.
 *
 * Like linked PDFs, this is deliberately narrow. Only links on the theater's
 * own site, outside its menus, header and footer, are candidates, and a
 * candidate is followed only when either
 *   - its text or path names an audition ("Audition info", /auditions/annie), or
 *   - the page is an index: it has almost no text of its own and lists its
 *     shows as repeated <article> items, the way a WordPress category archive
 *     does. Only the links inside those items are followed.
 * The second rule is what catches Pitman, whose links are bare show titles.
 *
 * Calibrated on all 414 active theaters on 2026-12-28. The audition-word rule
 * follows 1-8 pages at 44 theaters (KC Rep, NSMT, Theatre West End, ...). The
 * index rule fires only for Pitman. Without the <article> requirement it also
 * fired for five sites whose menus are not marked up as <nav> (Hartford
 * Stage, MOC, Covedale, ...), and would have fetched their About pages.
 *
 * One level only: a detail page's own links are never followed.
 */

/** Enough for one season of show pages (Pitman lists 7). */
const MAX_LINKED_PAGES = 8;
const DELAY_MS = 1_000; // same courtesy as between theaters
const AUDITION_RE = /audition|casting|breakdown|callback/i;

/**
 * An index page has almost no text of its own once its links are taken out:
 * the shows are the links. Measured as the page's prose -- body text outside
 * menus, header, footer and every link -- which leaves Pitman (143 chars)
 * with little more than its breadcrumb and cookie notice.
 */
const INDEX_MAX_PROSE = 400;
const INDEX_MIN_ARTICLES = 2;

/** Site furniture that is never an audition notice. */
const SKIP_PATH_RE =
  /\/(wp-content|wp-admin|wp-json|wp-login|feed|cart|checkout|my-account|account|login|tag|category|author|search|privacy|privacy-policy|terms|refund-policy|sitemap|donate|contact|contact-us)(\/|$)|\.(jpe?g|png|gif|webp|svg|css|js|ico|zip|mp3|mp4|mov|docx?|xlsx?|pdf)$/i;

/** Regions that hold the site's menus rather than this page's content. */
const CHROME_RE = /<(nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi;
const ARTICLE_RE = /<article\b[\s\S]*?<\/article>/gi;
const ANCHOR_RE = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,500}?)<\/a>/gi;

interface Candidate {
  url: string;
  text: string;
  auditionNamed: boolean;
  /** Sits inside an <article> item, as an index page's shows do. */
  inArticle: boolean;
}

export interface PageLinkAnalysis {
  /** Same-site content links, audition-named first, uncapped. */
  candidates: Candidate[];
  /** Length of the page's own text outside menus and links. */
  proseChars: number;
  isIndex: boolean;
  /** What would be followed, in order, capped. */
  follow: string[];
}

export function analyzePageLinks(html: string, pageUrl: string): PageLinkAnalysis {
  const page = new URL(pageUrl);
  const body = stripNonText(html.replace(/<head\b[\s\S]*?<\/head>/i, ' '));

  // A link that also appears in a menu is site navigation wherever it sits,
  // so collect those hrefs first and exclude them everywhere. This also
  // covers menus whose closing tag the non-greedy region match cut short.
  const chromeHrefs = new Set<string>();
  for (const region of body.match(CHROME_RE) ?? []) {
    for (const m of region.matchAll(ANCHOR_RE)) {
      const href = normalize(m[1], pageUrl);
      if (href) chromeHrefs.add(href);
    }
  }

  const content = body.replace(CHROME_RE, ' ');
  const articleHrefs = new Set<string>();
  let articles = 0;
  for (const article of content.match(ARTICLE_RE) ?? []) {
    let linked = false;
    for (const m of article.matchAll(ANCHOR_RE)) {
      const href = normalize(m[1], pageUrl);
      if (href) {
        articleHrefs.add(href);
        linked = true;
      }
    }
    if (linked) articles++;
  }

  const seen = new Map<string, Candidate>();

  for (const m of content.matchAll(ANCHOR_RE)) {
    const href = normalize(m[1], pageUrl);
    if (!href || chromeHrefs.has(href)) continue;
    const url = new URL(href);
    if (siteOf(url.hostname) !== siteOf(page.hostname)) continue;
    if (sameDocument(url, page) || url.pathname === '/') continue;
    if (url.search) continue; // ?add-to-cart=, ?share=, calendar views
    const path = decodePath(url.pathname);
    if (SKIP_PATH_RE.test(path)) continue;
    // An email address written without mailto: resolves to a path.
    if (path.includes('@')) continue;

    const text = toText(m[2]);
    const named = AUDITION_RE.test(text) || AUDITION_RE.test(path);
    const prior = seen.get(href);
    if (prior) {
      // Pitman links each show twice: an empty image link, then the title.
      if (!prior.text) prior.text = text;
      prior.auditionNamed ||= named;
    } else {
      seen.set(href, { url: href, text, auditionNamed: named, inArticle: articleHrefs.has(href) });
    }
  }

  const candidates = [...seen.values()].sort((a, b) => Number(b.auditionNamed) - Number(a.auditionNamed));
  const proseChars = toText(content.replace(ANCHOR_RE, ' ')).length;
  const isIndex = proseChars <= INDEX_MAX_PROSE && articles >= INDEX_MIN_ARTICLES;
  const follow = candidates
    .filter((c) => c.auditionNamed || (isIndex && c.inArticle))
    .slice(0, MAX_LINKED_PAGES)
    .map((c) => c.url);

  return { candidates, proseChars, isIndex, follow };
}

/**
 * Fetch the detail pages an audition page links to. Returns only the ones
 * that came back as readable HTML; a 404, a soft 404 or a PDF (handled by
 * linked-pdfs) is dropped. Never throws: a broken show page must not cost the
 * theater its index.
 */
export async function fetchLinkedPages(html: string, pageUrl: string): Promise<Source[]> {
  const { follow, isIndex } = analyzePageLinks(html, pageUrl);
  if (follow.length) {
    console.log(`  → Following ${follow.length} linked page(s)${isIndex ? ' from an index page' : ''}`);
  }
  const sources: Source[] = [];
  for (const url of follow) {
    await new Promise((r) => setTimeout(r, DELAY_MS));
    console.log(`  → Linked page: ${url}`);
    const { text, kind } = await fetchPage(url);
    if (!text || kind !== 'html') continue;
    if (PAGE_NOT_FOUND_RE.test(text.slice(0, 2_000))) {
      console.log(`  → Linked page says it is gone; skipping`);
      continue;
    }
    sources.push({ url, text });
  }
  return sources;
}

function stripNonText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ');
}

function toText(fragment: string): string {
  return fragment
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Absolute http(s) URL without its fragment, or null. */
function normalize(href: string, base: string): string | null {
  try {
    const url = new URL(href.trim().replace(/&amp;/g, '&'), base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    return url.toString();
  } catch {
    return null;
  }
}

/** "www.example.org" and "example.org" are the same site. */
function siteOf(hostname: string): string {
  return hostname.toLowerCase().replace(/^www\./, '');
}

function sameDocument(a: URL, b: URL): boolean {
  const path = (u: URL) => u.pathname.replace(/\/+$/, '') || '/';
  return siteOf(a.hostname) === siteOf(b.hostname) && path(a) === path(b);
}

function decodePath(pathname: string): string {
  try {
    return decodeURIComponent(pathname);
  } catch {
    return pathname;
  }
}
