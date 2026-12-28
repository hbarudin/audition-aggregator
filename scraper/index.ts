import * as dotenv from 'dotenv';
dotenv.config({ path: '.env.local' });

import { createClient } from '@supabase/supabase-js';
import { Theater } from '../lib/types';
import { fetchPage, PAGE_NOT_FOUND_RE } from './fetch';
import { Source, buildParseRequest, formatSources } from './parse';
import { fetchLinkedPdfs } from './linked-pdfs';
import { fetchLinkedPages } from './linked-pages';
import { fingerprint, reparseReason } from './fingerprint';
import { estimateCostUsd, recordRun } from './runs';
import {
  ParseRequest,
  cancelBatch,
  collectBatch,
  findPendingBatches,
  hasEnded,
  pollUntilEnded,
  submitBatch,
} from './batch';
import { fileIssue, fetchOpenScraperIssueTitles } from './github';

const supabase = createClient(
  process.env.SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

const DELAY_MS = 1_000; // be polite to theater servers

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Returns whether the theater was actually deactivated. */
async function deactivateTheater(theater: Theater, reason: string, openIssues: Set<string>): Promise<boolean> {
  console.log(`  → Deactivating: ${reason}`);

  // This write silently did nothing for months: service_role was missing the
  // UPDATE grant on theaters and the error was discarded. Surface it instead.
  const { error } = await supabase.from('theaters').update({ is_active: false }).eq('id', theater.id);
  if (error) {
    console.error(`  → FAILED to deactivate ${theater.name}: ${error.message}`);
    return false;
  }

  const title = `Broken page: ${theater.name}`;
  if (openIssues.has(title)) {
    console.log(`  → Issue already open, skipping`);
    return true;
  }
  await fileIssue(
    title,
    `The scraper detected a broken or outdated audition page for **${theater.name}**.\n\n**URL:** ${theater.audition_page_url}\n**Reason:** ${reason}\n\nThis theater has been set to \`is_active = false\` and will be excluded from future scrapes until the URL is fixed and the theater is re-activated.`,
    ['scraper-issue']
  );

  return true;
}

/**
 * Settle anything a previous run left owed, before this run submits work of
 * its own. Order matters: resolving first means a slow batch can only ever
 * write data that is older than nothing, never older than something.
 */
async function resolveOwedBatches(): Promise<void> {
  const pending = await findPendingBatches(supabase);
  if (pending.length === 0) return;

  console.log(`${pending.length} batch(es) from a previous run were never resolved:\n`);

  for (const batch of pending) {
    const age = Math.round((Date.now() - new Date(batch.submitted_at).getTime()) / 3_600_000);
    console.log(`Batch ${batch.id} (${batch.request_count} requests, submitted ${age}h ago)`);

    if (await hasEnded(batch.id)) {
      const summary = await collectBatch(supabase, batch.id);
      console.log(
        `  → Collected: ${summary.auditions} audition(s) across ${summary.theatersWritten} theater(s), ${summary.failed} failed, ${summary.skipped} skipped, ${summary.unreadable} unreadable, ${summary.issuesClosed} issue(s) closed, ≈ $${estimateCostUsd(summary.inputTokens, summary.outputTokens).toFixed(2)}\n`
      );
    } else {
      console.log(`  → Still processing; cancelling in favour of this run's fresher pages`);
      await cancelBatch(supabase, batch.id);
      console.log();
    }
  }
}

interface FetchPhase {
  requests: ParseRequest[];
  fetchFailed: number;
  deactivated: number;
  /** Unchanged since their last good parse; listings kept and re-stamped. */
  unchanged: number;
}

/**
 * Keep a skipped theater's listings looking current. lib/expiry.ts hides an
 * undated row once its scraped_at falls 14 days behind the newest scrape, on
 * the reasoning that the scraper has stopped refreshing it. A skip is a
 * refresh -- the page was read and says the same thing -- so it has to say so.
 */
async function restampListings(theater: Theater): Promise<boolean> {
  const { error } = await supabase
    .from('auditions')
    .update({ scraped_at: new Date().toISOString() })
    .eq('theater_id', theater.id);
  if (error) {
    console.log(`  → Could not re-stamp listings (${error.message}); parsing instead`);
    return false;
  }
  return true;
}

/**
 * Fetch every page and build the parse request for it. Everything that does
 * not need the model -- 404s, soft-404s, deactivation, issue filing -- is
 * settled here, synchronously, exactly as it was before batching.
 */
async function fetchAll(theaters: Theater[], openIssues: Set<string>): Promise<FetchPhase> {
  const requests: ParseRequest[] = [];
  let fetchFailed = 0;
  let deactivated = 0;
  let unchanged = 0;

  for (let i = 0; i < theaters.length; i++) {
    const theater = theaters[i];
    console.log(`[${i + 1}/${theaters.length}] ${theater.name}`);

    // An open issue used to skip the theater entirely. That was redundant --
    // a genuinely broken theater is already is_active = false and never
    // reaches this loop -- and it quietly froze every theater someone
    // re-activated to retry: the open issue kept it from ever being scraped
    // again, so the issue itself became the thing keeping it broken.
    // Duplicate issues are already prevented inside deactivateTheater.
    const hasBrokenIssue = openIssues.has(`Broken page: ${theater.name}`);
    if (hasBrokenIssue) {
      console.log(`  → Has an open tracker issue; re-trying it anyway`);
    }

    try {
      const url = theater.audition_page_url!;
      const { text: pageText, status, html, finalUrl } = await fetchPage(url);

      if (status === 404) {
        if (await deactivateTheater(theater, `HTTP 404 — page does not exist`, openIssues)) deactivated++;
      } else if (!pageText) {
        fetchFailed++;
      } else if (PAGE_NOT_FOUND_RE.test(pageText.slice(0, 2_000))) {
        if (await deactivateTheater(theater, `Page content matches "page not found" pattern`, openIssues)) deactivated++;
      } else {
        // Only after the page itself has passed the 404 checks: a dead page's
        // leftover links are not worth downloading.
        // Links resolve against where redirects ended up, not the stored url.
        const base = finalUrl ?? url;
        const sources: Source[] = [
          { url, text: pageText },
          ...(html ? await fetchLinkedPdfs(html, base) : []),
          ...(html ? await fetchLinkedPages(html, base) : []),
        ];
        const text = formatSources(sources);
        const hash = fingerprint(text, theater.name, url);

        // Never skip a theater with an open "Broken page" issue: only a parse
        // that yields listings closes it (collectBatch), and a page that came
        // back exactly as it was before it broke would otherwise sit unparsed
        // -- and the issue open -- until the monthly re-parse.
        const reason = hasBrokenIssue ? 'open tracker issue' : reparseReason(theater, hash);
        if (reason === null && await restampListings(theater)) {
          console.log(`  → Unchanged since last parse; listings kept`);
          unchanged++;
        } else {
          requests.push({
            theaterId: theater.id,
            hash,
            params: buildParseRequest(text, theater.name),
          });
          const linked = sources.length - 1;
          console.log(
            `  → Queued for parsing (${text.length} chars${linked ? `, incl. ${linked} linked PDF(s)/page(s)` : ''}; ${reason ?? 're-stamp failed'})`
          );
        }
      }
    } catch (err) {
      console.log(`  → Unexpected error: ${err}`);
      fetchFailed++;
    }

    if (i < theaters.length - 1) await sleep(DELAY_MS);
  }

  return { requests, fetchFailed, deactivated, unchanged };
}

async function main() {
  const { data: theaters, error } = await supabase
    .from('theaters')
    .select('*')
    .eq('is_active', true)
    .not('audition_page_url', 'is', null);

  if (error) {
    console.error('Failed to load theaters:', error.message);
    process.exit(1);
  }

  const openIssues = await fetchOpenScraperIssueTitles();
  console.log(`Loaded ${openIssues.size} open scraper issue(s) from GitHub\n`);

  await resolveOwedBatches();

  // File issues for active theaters with no audition URL configured
  const { data: noUrl } = await supabase
    .from('theaters')
    .select('*')
    .eq('is_active', true)
    .is('audition_page_url', null);

  if (noUrl && noUrl.length > 0) {
    console.log(`Filing issues for ${noUrl.length} theater(s) missing an audition URL...\n`);
    for (const t of noUrl as Theater[]) {
      const title = `Missing audition URL: ${t.name}`;
      if (openIssues.has(title)) {
        console.log(`  → ${t.name} (issue already open, skipping)`);
        continue;
      }
      console.log(`  → ${t.name}`);
      await fileIssue(
        title,
        `**${t.name}** is marked active in the database but has no \`audition_page_url\` set, so it cannot be scraped.\n\nPlease find and add the correct URL, or set \`is_active = false\` if this theater should be excluded.`,
        ['scraper-issue']
      );
    }
    console.log();
  }

  console.log(`Fetching ${theaters.length} theater pages...\n`);
  const { requests, fetchFailed, deactivated, unchanged } = await fetchAll(theaters as Theater[], openIssues);
  const run = {
    theaters: theaters.length,
    unchanged,
    queued: requests.length,
    fetchFailed,
    deactivated,
  };
  const unchangedLine = `Unchanged:   ${unchanged} (skipped, not sent to Claude)`;

  if (requests.length === 0) {
    await recordRun(supabase, { ...run, batchId: null });
    console.log(`\nNothing to parse; no batch submitted.`);
    console.log(`Theaters:    ${theaters.length}`);
    console.log(unchangedLine);
    console.log(`Fetch fails: ${fetchFailed}`);
    console.log(`Deactivated: ${deactivated}`);
    return;
  }

  console.log(`\nSubmitting ${requests.length} page(s) as one batch...`);
  const batchId = await submitBatch(supabase, requests);
  // Before any collect, which fills in this row's cost by batch id.
  await recordRun(supabase, { ...run, batchId });
  console.log(`Batch ${batchId} submitted. Waiting for results.\n`);

  const ended = await pollUntilEnded(batchId);

  if (!ended) {
    // Not a failure. The batch is recorded as pending, the next run resolves
    // it, and today's listings stay as they were rather than half-written.
    console.log(`\n--- Batch still processing ---`);
    console.log(`Left pending; tomorrow's run will collect it before submitting.`);
    console.log(`Theaters:    ${theaters.length}`);
    console.log(unchangedLine);
    console.log(`Queued:      ${requests.length}`);
    console.log(`Fetch fails: ${fetchFailed}`);
    console.log(`Deactivated: ${deactivated}`);
    return;
  }

  console.log(`\nCollecting results...\n`);
  const summary = await collectBatch(supabase, batchId);

  console.log(`\n--- Done ---`);
  console.log(`Theaters:    ${theaters.length}`);
  console.log(unchangedLine);
  console.log(`Queued:      ${requests.length}`);
  console.log(`Fetch fails: ${fetchFailed}`);
  console.log(`Deactivated: ${deactivated}`);
  console.log(`Auditions:   ${summary.auditions} across ${summary.theatersWritten} theater(s)`);
  console.log(`Failed:      ${summary.failed}`);
  console.log(`Skipped:     ${summary.skipped}`);
  console.log(`Unreadable:  ${summary.unreadable} (listings kept)`);
  console.log(`Recovered:   ${summary.issuesClosed} broken-page issue(s) closed`);
  console.log(
    `Tokens:      ${summary.inputTokens.toLocaleString('en-US')} in / ` +
      `${summary.outputTokens.toLocaleString('en-US')} out ` +
      `(≈ $${estimateCostUsd(summary.inputTokens, summary.outputTokens).toFixed(2)} batched)`
  );
}

main();
