// Smoke test: fetch + parse one theater URL.
// Run with: npx tsx scripts/test-scraper.ts [url] [theater-name]
// Example:  npx tsx scripts/test-scraper.ts https://www.5thavenue.org/about/careers/auditions/ "5th Ave Theatre"
import * as dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });

import { fetchPage } from '../scraper/fetch';
import { formatSources, parseAuditions } from '../scraper/parse';
import { fetchLinkedPdfs } from '../scraper/linked-pdfs';
import { fetchLinkedPages } from '../scraper/linked-pages';

const url = process.argv[2] ?? 'https://act2.org/about/casting/';
const name = process.argv[3] ?? 'Act 2 Playhouse';

console.log(`Testing: ${name}`);
console.log(`URL: ${url}\n`);

async function main() {
  const { text: pageText, status, kind, html } = await fetchPage(url);
  if (!pageText) {
    console.error(`Fetch failed (status ${status}).`);
    process.exit(1);
  }

  console.log(`Fetched ${pageText.length} chars of ${kind} text. Preview:`);
  console.log(pageText.slice(0, 300));
  console.log('...\n');

  // Same as the daily scrape: audition PDFs and detail pages the page links to
  // are parsed with it.
  const linked = html ? [...await fetchLinkedPdfs(html, url), ...await fetchLinkedPages(html, url)] : [];
  for (const s of linked) console.log(`Linked: ${s.url} (${s.text.length} chars)`);
  const text = formatSources([{ url, text: pageText }, ...linked]);

  const auditions = await parseAuditions(text, name);
  console.log(`Parsed ${auditions.length} audition(s):\n`);
  console.log(JSON.stringify(auditions, null, 2));
}

main();
