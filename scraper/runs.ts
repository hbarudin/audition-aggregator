import type { SupabaseClient } from '@supabase/supabase-js';
import { BATCH_DISCOUNT, PARSE_MODEL, PARSE_PRICE_PER_MTOK } from './parse';

/**
 * One row per daily run in scrape_runs (#190): what the run did, and once its
 * batch is collected, what it cost. Before this the only record was a log
 * line in each Actions run, which GitHub deletes after 90 days -- and the
 * November cost estimate drifted ~35% before anyone noticed.
 *
 * Cost arrives later than the rest: a batch can be collected by the next
 * day's run. So the row is written when the batch is submitted, and the
 * collect step fills in the tokens by batch id, whichever run does it.
 *
 * Every write here is best-effort. Bookkeeping must never stop a scrape, but
 * a failure is logged, because a silent one would quietly leave holes in the
 * record (see the missing-grant story in supabase/schema.sql).
 */

export interface RunRecord {
  theaters: number;
  /** Skipped because their content had not changed (#185). */
  unchanged: number;
  queued: number;
  fetchFailed: number;
  deactivated: number;
  batchId: string | null;
}

/** Batched dollars for a run's tokens, at PARSE_MODEL's list price. */
export function estimateCostUsd(inputTokens: number, outputTokens: number): number {
  const usd =
    (inputTokens * PARSE_PRICE_PER_MTOK.input + outputTokens * PARSE_PRICE_PER_MTOK.output) /
    1_000_000 *
    BATCH_DISCOUNT;
  return Math.round(usd * 10_000) / 10_000;
}

export async function recordRun(sb: SupabaseClient, run: RunRecord): Promise<void> {
  const { error } = await sb.from('scrape_runs').insert({
    theaters: run.theaters,
    unchanged: run.unchanged,
    queued: run.queued,
    fetch_failed: run.fetchFailed,
    deactivated: run.deactivated,
    batch_id: run.batchId,
    parse_model: PARSE_MODEL,
    // A run that submitted nothing cost nothing, and that is known now.
    ...(run.batchId === null ? { input_tokens: 0, output_tokens: 0, est_cost_usd: 0 } : {}),
  });
  if (error) console.error(`  → FAILED to record this run in scrape_runs: ${error.message}`);
}

/**
 * Fill in a run's cost once its batch is collected. A batch from before
 * scrape_runs existed has no row, and matching nothing is fine.
 */
export async function recordRunCost(
  sb: SupabaseClient,
  batchId: string,
  inputTokens: number,
  outputTokens: number
): Promise<void> {
  const { error } = await sb
    .from('scrape_runs')
    .update({
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      est_cost_usd: estimateCostUsd(inputTokens, outputTokens),
      collected_at: new Date().toISOString(),
    })
    .eq('batch_id', batchId);
  if (error) console.error(`  → FAILED to record cost for batch ${batchId}: ${error.message}`);
}
