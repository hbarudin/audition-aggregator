import * as dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });

import { createClient } from '@supabase/supabase-js';
import { fileIssue, fetchOpenScraperIssueTitles } from './github';

/**
 * Files an issue when the listings have stopped being refreshed.
 *
 * The scrape can fail without failing: a batch that never gets collected, or a
 * parse that quietly returns nothing for every page, both leave a green run and
 * a site showing last week's auditions. Every route to that ends in the same
 * place, though. collectBatch deletes and rewrites each theater's rows with a
 * fresh scraped_at, so the newest scraped_at on the table is the moment the
 * listings were last actually renewed -- and it stops moving in all of them.
 *
 * Runs as its own workflow step with `if: always()`, so a scrape that crashed
 * outright is still checked. A workflow that never ran at all is not caught
 * here; GitHub's failure emails and the Actions tab cover that.
 */

// The scrape runs daily and its batch can land up to a run late, so the
// newest row is normally a day old at most. Two days means two runs in a row
// renewed nothing.
const STALE_AFTER_HOURS = 48;

const ISSUE_TITLE = 'Listings are stale';

async function main() {
  const supabase = createClient(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } }
  );

  const { data, error } = await supabase
    .from('auditions')
    .select('scraped_at')
    .not('scraped_at', 'is', null)
    .order('scraped_at', { ascending: false })
    .limit(1);

  if (error) {
    // Not knowing is itself worth failing the step over: a silent pass here
    // would read as "fresh" in the Actions tab.
    console.error(`Freshness check could not read auditions: ${error.message}`);
    process.exit(1);
  }

  const newest = data[0]?.scraped_at ? new Date(data[0].scraped_at) : null;
  const ageHours = newest ? (Date.now() - newest.getTime()) / 3_600_000 : Infinity;

  if (ageHours <= STALE_AFTER_HOURS) {
    console.log(`Listings are fresh: newest written ${ageHours.toFixed(1)}h ago.`);
    return;
  }

  const when = newest
    ? `${newest.toISOString()} (${Math.round(ageHours)} hours ago)`
    : 'never: the auditions table has no scraped rows at all';
  console.log(`Listings are STALE: newest written ${when}.`);

  // One open issue is the alarm; a second one a day would just be noise.
  // Closing it is left to a person, once they have seen why it went stale.
  const open = await fetchOpenScraperIssueTitles();
  if (open.has(ISSUE_TITLE)) {
    console.log(`  → Issue already open, skipping`);
    return;
  }

  await fileIssue(
    ISSUE_TITLE,
    [
      `No audition listings have been written in over ${STALE_AFTER_HOURS} hours.`,
      '',
      `**Newest listing written:** ${when}`,
      '',
      'The site is still up, but it is showing old data. Places to look:',
      '- the latest **Daily Scrape** runs in the Actions tab',
      '- `scrape_batches` rows stuck at `outcome = \'pending\'`',
      '- a collected batch whose run log shows "no current auditions" for every theater (the parse is returning nothing)',
      '',
      'Close this issue once listings are flowing again; a new one opens if they go stale a second time.',
    ].join('\n'),
    ['scraper-issue']
  );
}

main();
