# Repairing broken and missing theater pages

The daily scrape files a `scraper-issue` for every theater it cannot read. Those
issues used to accumulate with no way out: nothing closed them, and each one had
to be solved from scratch. This is the repeatable procedure, plus the tooling
that does most of it.

## The two classes of issue

They look similar in the tracker but need completely different work, because
they start from different information.

| Issue title | What we know | Discovery |
|---|---|---|
| `Broken page: <theater>` | the old URL, so the **domain** | automated — probe the site itself |
| `Missing audition URL: <theater>` | name + city/state, **no domain** | needs a web search per theater |

Check the split before planning a session:

```
gh issue list --label scraper-issue --state open --limit 200 \
  --json title --jq '.[].title | split(":")[0]' | sort | uniq -c
```

Both classes have a triage script that writes the same kind of decision sheet,
so review and apply work identically for either:

- `Broken page` — `npm run repair:triage` (`scripts/repair/triage.ts`)
- `Missing audition URL` — `npm run repair:missing` (`scripts/repair/triage-missing.ts`),
  which searches the web per theater. Slower and costlier than the broken-page
  pass; treat what it finds as a lead, which the script then verifies.

## The loop

Nothing is written until you decide. Triage only reads. Review happens in the
GUI or in the decision sheet -- same report, same choices, same writes, because
both call `lib/repair/apply.ts`.

```
# 1. Triage a batch. Start small.
npm run repair:triage -- --limit 10

# 2a. Review in the browser (easiest -- the found URL is a link you can open):
npm run dev     # then open http://localhost:3000/admin/repair

# 2b. Or edit repair/decisions-<date>.tsv and set the decision column, then:
npx tsx scripts/repair/apply.ts repair/decisions-<date>.tsv
```

The GUI is local-only: triage writes its report into `repair/`, which is not
deployed. It needs the admin cookie, same as the rest of `/admin`.

Useful flags:

- `--theater "Name"` — triage one theater by substring match
- `--dry` — probe only, skip the LLM parse (fast, free, no audition counts)
- `--out <path>` — write the sheet somewhere other than `repair/`
- `--redo` — ignore the history below and triage everything open
- `--include-deferred` — include theaters you snoozed (broken-page track only)

### What a new batch leaves out

Both scripts skip three kinds of theater, and each rule is dated against the
issue that is open *now* (`lib/repair/selection.ts`):

- **repaired** — something was applied for it after its current issue opened.
  A repair from before that does not count: the page broke again and the
  scraper filed a fresh issue, so it needs triage.
- **snoozed** — you left it alone within the last 30 days. Leaving a row at
  `?` when you apply a sheet is a snooze, not a permanent skip.
- **queued** — it sits undecided in a report newer than any snooze, repair or
  the issue itself, so a decision is already pending there.

When a snooze lapses the theater comes back on its own. (Until 2026-12-15 it
did not: membership-only rules made every snooze permanent and hid every
re-broken theater, which at the time was 24 of 26 open issues.)

## How discovery works

For a `Broken page` theater we know the domain, so no search is needed:

1. **Re-probe the URL on record.** Pages come back. If it returns 200 and parses
   a currently-dated audition, the deactivation was stale — just re-activate.
2. **Check the origin.** A 403 anywhere means bot-blocked (see Cloudflare below).
   A non-resolving origin is the one real retirement signal.
3. **Read the site's own links**, which beat any guess list:
   - the nav, **including dropdown sub-items** — they are in the markup even
     when CSS hides them
   - a second hop through hub pages: Get Involved, About, News, the show/season
     pages, and the broken URL's own parent directory
4. **Then** fall back to ~27 conventional guessed paths (`/auditions`,
   `/get-involved/auditions`, …).
5. **Validate by parsing.** A candidate only counts if the real scraper parser
   extracts an audition from it. Counts of current / undated / past listings go
   on the sheet as the evidence for your decision.

Probing is capped at 45 paths per theater with a 700ms delay, and at most 3
candidates get an LLM parse.

### Temporary, show-specific pages

Theaters very often post a throwaway page for a single show or season —
`/auditions-the-nutcracker-for-kids`. No guess list predicts those, which is why
the nav crawl matters. They are valid targets, but the sheet marks them
`temporary = yes`, because that URL will 404 once the run ends. When a standing
audition landing page exists too, prefer it; take the show-specific page when it
is all there is, and expect the issue to come back.

## Verdicts and what they mean

| Verdict | Means | Recommends |
|---|---|---|
| `CURRENT_URL_OK` | the URL on record works and parses current auditions | `reactivate` |
| `CANDIDATE_STRONG` | found a page that parses current-dated auditions | `url` |
| `CANDIDATE_WEAK` | found an audition page, nothing currently dated | `review` |
| `BLOCKED` | 403 — bot-blocked, plain `fetch` cannot read it | `playwright` |
| `ORIGIN_DEAD` | the domain does not resolve | `retire` |
| `STALE_LISTINGS_ONLY` | the URL on record is a real audition page, but lists only past calls | `reactivate` |
| `NO_CANDIDATE` | site is alive but exposes no audition page | `review` |

`NO_CANDIDATE` deliberately does **not** recommend retirement. A live site with
no audition page is usually a theater between seasons, not a dead one.

### `STALE_LISTINGS_ONLY`

The URL on record is a real audition page that lists only past calls. The URL
is not wrong — the theater simply has not posted a new audition yet.

Re-activate these. The scraper used to deactivate a theater whose parsed dates
were all before a hardcoded `2025-01-01` dateline, which made re-activating
them pointless: the next run deactivated them again and re-filed the identical
issue. That rule is gone. Deactivation is now reserved for pages we genuinely
cannot read, so a dormant theater stays active and keeps being checked until it
posts its next call. Old rows are still stored and land on `/past`.

## Decision column

| Value | Effect |
|---|---|
| `?` | the default — nothing is written |
| `y` | accept the row's `recommended` value |
| `url` | set `candidate_url`, re-activate, close the issue |
| `url:<URL>` | set an explicit URL instead, re-activate, close the issue |
| `reactivate` | the current URL works — re-activate, close, no URL change |
| `close` | close the issue only; no database change |
| `playwright` | tag the issue `needs-playwright`, leave it open |
| `retire` | `is_active = false`, reason into `notes`, close as not-planned |
| `skip` | leave it alone, issue stays open |

To accept a reviewed batch without editing every row:

```
npx tsx scripts/repair/apply.ts <sheet> --accept-recommended CANDIDATE_STRONG
npx tsx scripts/repair/apply.ts <sheet> --accept-recommended all
```

`--accept-recommended` never applies `retire` or `review`. Retirement is always
typed per row, on purpose: it is the one decision that silently drops a theater
from the site.

## Cloudflare / 403 theaters

A 403 is not a broken page — the page is fine and we cannot read it. These need
a headless-browser fetch path; `fetchPage` uses plain `fetch`. Mark them
`playwright` so the issue is labelled `needs-playwright` and stays open as the
queue for that work. Do not retire them.

## Bookkeeping the triage also reports

Two conditions need no probing, and `triage.ts` lists them in its summary and in
the `.evidence.json` file:

- **stale-issue** — the theater is active again but its issue is still open.
  Resolve with `close`.
- **untracked-inactive** — the theater is deactivated with no open issue, so the
  work is invisible. Needs an issue filed, or retirement.

## After applying

Re-activated theaters are picked up by the next daily scrape, or run it now:

```
npx tsx scraper/index.ts
```

## Recovery closes its own issue

If an active theater still has an open `Broken page` issue — typically one
re-activated by hand through `/admin/theaters/<id>`, which does not touch
issues — the daily scrape closes that issue itself once the page parses and
yields at least one listing. A page that reads but lists nothing is left open
and logged, because it could be the wrong page entirely; that is a triage call.
The run summary's `Recovered:` line counts these.

## Still open

- A live listing whose only date is a submission deadline ("due by November
  22nd") parses with no `audition_date_start`, so it counts as undated rather
  than current and lands in `CANDIDATE_WEAK`. Related: the undated-handling
  backlog items (#155, #156).
- Many sites with no audition page announce auditions elsewhere — Facebook,
  Playbill, BroadwayWorld, Equity, mailing lists. Neither triage script can see
  those, so such theaters cycle through snoozes. See #169.
