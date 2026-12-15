import * as fs from 'fs';
import * as path from 'path';
import { DEFER_DAYS, readDeferrals } from './defer';

/**
 * Which theaters a new triage batch should leave out, shared by triage.ts and
 * triage-missing.ts so the two tracks cannot drift.
 *
 * Every rule is a comparison of dates, because each signal only means
 * something relative to the issue that is open now:
 *
 * - **repaired**: something was applied for this theater *after its current
 *   issue was opened*. A repair from before that is history: the theater has
 *   broken again and the scraper filed a fresh issue, so it needs triage.
 * - **snoozed**: passed over within the last DEFER_DAYS days.
 * - **queued**: sitting undecided in a report newer than every pass-over,
 *   repair and the issue itself -- a decision is genuinely pending there.
 *
 * The earlier version used bare membership ("ever applied", "ever in a
 * report"). That hid every repaired theater that later broke again, and every
 * snoozed theater for good: a pass-over leaves the theater in the report it
 * was passed over in, so once the snooze expired it read as still queued.
 */

const REPAIR_DIR = 'repair';

export type SkipReason = 'repaired' | 'snoozed' | 'queued';

interface Seen {
  applied?: number;
  deferred?: number;
  reported?: number;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(path.join(REPAIR_DIR, file), 'utf8'));
  } catch {
    // An unreadable file must not hide anything, so it simply contributes nothing.
    return null;
  }
}

function later(a: number | undefined, b: number): number {
  return a === undefined || b > a ? b : a;
}

function history(): Map<string, Seen> {
  const seen = new Map<string, Seen>();
  const entry = (id: string) => {
    if (!seen.has(id)) seen.set(id, {});
    return seen.get(id)!;
  };

  let files: string[] = [];
  try {
    files = fs.readdirSync(REPAIR_DIR);
  } catch {
    return seen;
  }

  for (const f of files.filter((x) => x.endsWith('.applied.json'))) {
    const records = readJson(f);
    for (const r of Array.isArray(records) ? records : []) {
      const at = Date.parse(r?.at);
      if (r?.theaterId && Number.isFinite(at)) entry(r.theaterId).applied = later(entry(r.theaterId).applied, at);
    }
  }

  for (const f of files.filter((x) => x.endsWith('.evidence.json'))) {
    const report = readJson(f) as { generatedAt?: string; findings?: { theaterId?: string }[] } | null;
    const at = Date.parse(report?.generatedAt ?? '');
    if (!Number.isFinite(at)) continue;
    for (const finding of report?.findings ?? []) {
      if (finding?.theaterId) entry(finding.theaterId).reported = later(entry(finding.theaterId).reported, at);
    }
  }

  for (const d of readDeferrals()) {
    const at = Date.parse(d.at);
    if (Number.isFinite(at)) entry(d.theaterId).deferred = later(entry(d.theaterId).deferred, at);
  }

  return seen;
}

/**
 * Why each theater should be left out of the next batch. A theater missing
 * from the result needs triage. `issueOpenedAt` maps theater id to when its
 * current open issue was created.
 */
export function triageSkips(
  issueOpenedAt: Map<string, string>,
  now = new Date()
): Map<string, SkipReason> {
  const seen = history();
  const snoozeCutoff = now.getTime() - DEFER_DAYS * 24 * 60 * 60 * 1000;
  const skips = new Map<string, SkipReason>();

  for (const [id, openedIso] of issueOpenedAt) {
    const s = seen.get(id);
    if (!s) continue;
    const opened = Date.parse(openedIso);
    // Without a creation date nothing can be compared; fall back to treating
    // every past event as relevant, which is the old (cautious) behaviour.
    const since = Number.isFinite(opened) ? opened : -Infinity;

    if (s.applied !== undefined && s.applied > since) {
      skips.set(id, 'repaired');
    } else if (s.deferred !== undefined && s.deferred >= snoozeCutoff) {
      skips.set(id, 'snoozed');
    } else if (
      s.reported !== undefined &&
      s.reported > since &&
      s.reported > (s.deferred ?? -Infinity) &&
      s.reported > (s.applied ?? -Infinity)
    ) {
      skips.set(id, 'queued');
    }
  }

  return skips;
}
