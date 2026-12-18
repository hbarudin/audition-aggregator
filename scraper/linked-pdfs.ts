import { fetchPage } from './fetch';
import type { Source } from './parse';

/**
 * Theaters often put the real audition detail -- dates, roles, breakdowns --
 * in a PDF linked from an otherwise thin page ("see the attached packet"), so
 * the page alone parses to nothing (#160). This finds those PDFs so they can
 * be parsed alongside the page.
 *
 * Deliberately narrow. Only links that are PDFs by name AND look
 * audition-related by link text or filename are followed, and at most
 * MAX_LINKED_PDFS of them, so a page that links its season brochure, menu
 * and donor report does not turn into four downloads.
 */

const MAX_LINKED_PDFS = 2;
const DELAY_MS = 1_000; // same courtesy as between theaters
const AUDITION_RE = /audition|casting|breakdown|callback/i;

/** Audition-named PDF links on a page, most likely first, capped. */
export function findAuditionPdfLinks(html: string, pageUrl: string): string[] {
  const found: string[] = [];
  const anchorRe = /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]{0,500}?)<\/a>/gi;
  let m: RegExpExecArray | null;

  while ((m = anchorRe.exec(html)) !== null) {
    let url: URL;
    try {
      // Off-site is allowed: Alhambra's packet sits on its WP Engine host,
      // not alhambrajax.com.
      url = new URL(m[1].trim(), pageUrl);
    } catch {
      continue;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') continue;
    url.hash = '';

    let path: string;
    try {
      path = decodeURIComponent(url.pathname);
    } catch {
      path = url.pathname;
    }
    if (!/\.pdf$/i.test(path)) continue;

    const text = m[2].replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    const filename = path.split('/').pop() ?? '';
    if (!AUDITION_RE.test(text) && !AUDITION_RE.test(filename)) continue;

    const href = url.toString();
    if (href !== pageUrl && !found.includes(href)) found.push(href);
  }

  return found.slice(0, MAX_LINKED_PDFS);
}

/**
 * Fetch the audition PDFs a page links to. Returns only the ones that came
 * back as readable PDFs; anything else (an HTML viewer, a 404, a scan) is
 * logged by fetchPage and dropped. Never throws: a broken packet must not
 * cost the theater its page.
 */
export async function fetchLinkedPdfs(html: string, pageUrl: string): Promise<Source[]> {
  const sources: Source[] = [];
  for (const url of findAuditionPdfLinks(html, pageUrl)) {
    await new Promise((r) => setTimeout(r, DELAY_MS));
    console.log(`  → Following linked PDF: ${url}`);
    const { text, kind } = await fetchPage(url, { timeoutMs: 30_000 });
    if (kind !== 'pdf') {
      if (text) console.log(`  → Not a PDF after all; skipping`);
      continue;
    }
    if (text) sources.push({ url, text });
  }
  return sources;
}
