# How the system works

An engineer's tour of the audition aggregator: what runs, when, in what order,
and why it is built the way it is. Read this first. The other two docs go
deeper on one piece each:

- [`how-the-scraper-works.html`](how-the-scraper-works.html): illustrated
  explainer of the daily run and what it costs
- [`theater-repair.md`](theater-repair.md): runbook for fixing broken and
  missing theater pages

---

## The one-paragraph version

There are two programs and they share one database. A **scraper** runs once a
day as a GitHub Action. It downloads the audition page of every active
theater (about 340 of them), sends the text to Claude Haiku as a single
Message Batch, and writes the extracted listings to Supabase. A **Next.js
site** on Vercel reads those rows with the public anon key and renders them.
The two never talk directly. Supabase is the only interface between them, and
GitHub Issues serve as the scraper's alert channel.

```mermaid
flowchart LR
  subgraph GH[GitHub]
    A[Actions cron<br/>12:00 UTC daily] --> S[scraper/index.ts]
    A --> F[scraper/freshness.ts]
    I[(Issues<br/>scraper-issue)]
  end
  S -- fetch HTML/PDF --> T[(~340 theater sites)]
  S -- one batch --> C[Claude Haiku 4.5<br/>Message Batches API]
  S -- service_role --> DB[(Supabase<br/>theaters · auditions<br/>scrape_batches · scrape_runs)]
  S -- file / close --> I
  F -- reads newest scraped_at --> DB
  F -- "Listings are stale" --> I
  W[Next.js on Vercel] -- anon key, read only --> DB
  W -- feedback & suggestions --> I
  U((Visitors)) --> W
```

| Piece | Where it lives | Runs on |
|---|---|---|
| Daily scrape | `scraper/` | GitHub Actions (`.github/workflows/scrape.yml`) |
| Website | `app/`, `components/`, `lib/` | Vercel, deployed from `main` |
| Database | `supabase/schema.sql` + dated migrations | Supabase (Postgres) |
| Repair tooling | `scripts/repair/`, `lib/repair/`, `/admin/repair` | Your laptop, by hand |

---

## 1. The daily job

`.github/workflows/scrape.yml` runs at `0 12 * * *` (noon UTC, 8am ET). You
can also start it from the Actions tab with **Run workflow**. It has two steps:

1. **`npx tsx scraper/index.ts`** does the scrape itself.
2. **`npx tsx scraper/freshness.ts`** is the watchdog. It runs with
   `if: always()`, so it still checks after a scrape that crashed.

The job timeout is 150 minutes: about 6 minutes to fetch the pages, then up
to 90 minutes waiting on the batch. Running out of time doesn't count as a
failure (see §4). Actions minutes are free because the repo is public, so the
waiting costs nothing.

The job gets four secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`,
`ANTHROPIC_API_KEY`, and `GITHUB_TOKEN`. In Actions, `GITHUB_TOKEN` is the
per-run token that GitHub mints, scoped to `issues: write`. It is not a
personal access token. The `GITHUB_TOKEN` copies in `.env.local` and in Vercel
are separate PATs.

### What `scraper/index.ts` does, in order

```mermaid
sequenceDiagram
  autonumber
  participant R as Run (index.ts)
  participant DB as Supabase
  participant GH as GitHub Issues
  participant Web as Theater sites
  participant B as Batches API

  R->>DB: load active theaters with a URL
  R->>GH: list open scraper-issue titles
  R->>DB: any scrape_batches with outcome=pending?
  alt a previous batch is owed
    R->>B: has it ended?
    B-->>R: yes → collect it (§5) / no → cancel it
  end
  R->>GH: file "Missing audition URL" for active theaters with no URL
  loop each theater (1s apart)
    R->>Web: fetch page (+ ≤2 audition PDFs)
    alt 404 or soft-404
      R->>DB: is_active=false
      R->>GH: file "Broken page: X"
    else unchanged fingerprint
      R->>DB: re-stamp scraped_at, skip parse
    else
      R->>R: queue a parse request
    end
  end
  R->>B: submit one batch
  R->>DB: insert scrape_batches (pending) + scrape_runs
  loop every 30s, up to 90 min
    R->>B: status?
  end
  alt ended
    R->>DB: collect: replace listings per theater (§5)
  else still running
    R-->>R: exit cleanly; tomorrow's run collects it
  end
```

The order matters. **Owed batches are resolved before anything new is
submitted.** Because of this, a slow batch can never write over data that is
fresher than its own. At most one batch is ever in flight.

---

## 2. Fetch (`scraper/fetch.ts`, `scraper/linked-pdfs.ts`)

`fetchPage(url)` is a plain `fetch` with a browser User-Agent and a 10-second
timeout. The timeout also covers the body download. It returns
`{ text, status, kind, html, finalUrl }`.

- **HTML:** strips `<script>`, `<style>` and comments, then all tags, decodes a
  handful of entities, and collapses whitespace. The text is capped at 100k
  characters. That cap is a safety valve, not a budget: the median page is
  under 3k. (An older 8k cap silently cut long pages down to their first
  audition.)
- **PDF:** detected by content-type **or** by the `%PDF-` magic bytes, since
  some hosts serve PDFs as `octet-stream` with no `.pdf` extension. Text is
  extracted with `unpdf` (pdf.js). Three kinds of PDF are rejected: more than
  100 pages, a body over 10 MB, or fewer than 100 characters per page. The
  last one almost always means a scan with no text layer, and OCR isn't done.
- **Linked PDFs:** after a page passes the 404 checks, `fetchLinkedPdfs` looks
  for `<a href="….pdf">` links where the link text or filename matches
  `audition|casting|breakdown|callback`. It follows at most 2 of them, with a
  30-second timeout each, and off-site links are allowed. This exists because
  many theaters put the real details in an attached packet (#160).

The sources are joined by `formatSources`. A page on its own is passed through
unchanged. A page with PDFs becomes labelled `[SOURCE n: url] … [/SOURCE n]`
blocks.

### How a fetch result turns into an action

| Result | What happens |
|---|---|
| HTTP 404 | Deactivate the theater and file `Broken page: <name>` |
| 200, but the first 2k chars match `PAGE_NOT_FOUND_RE` (a soft 404) | Same as a 404 |
| Any other non-200, timeout, or network error | Counted as `fetchFailed`. **Nothing changes in the DB.** The theater stays active and its old listings stay |
| 200 with text | Fingerprint it, then skip or queue it (§3) |

The scraper deactivates only for 404 or soft-404. A 403 from Cloudflare is
treated as "we can't read it", not as "it's gone". That is why bot-blocked
theaters show up in the repair runbook as `BLOCKED` and not as broken.

---

## 3. Skip unchanged pages (`scraper/fingerprint.ts`, #185)

Most audition pages don't change from day to day. Before queuing a theater,
the run hashes **the exact request it would send to Claude**, built with a
fixed fake date, together with the page URL:

```
sha256(JSON.stringify({ url, request: buildParseRequest(text, name, '2000-01-01') }))[:16]
```

Because the hash covers the whole request, a change to the page, a linked
PDF, the theater name, the prompt, the model, or `max_tokens` forces a
re-parse automatically. There is no version number to remember to bump.

`reparseReason()` decides what happens:

| Condition | Result |
|---|---|
| No `parsed_hash` / `parsed_at` on record | parse |
| Hash differs from `theaters.parsed_hash` | parse |
| Last parse was 29 or more days ago (a 30-day cycle), or 89 or more (a 90-day cycle) if no listing has a year-less date | parse. A safety net: year-less dates like "January 15" are resolved against today, so a theater with any (`theaters.has_yearless_dates`) gets a fresh read once a month; the rest, once a quarter |
| Theater has an open `Broken page` issue | parse. Only a parse can close that issue |
| Otherwise | **skip**, and re-stamp `auditions.scraped_at = now()` for that theater |

The re-stamp is required. The site hides undated listings whose `scraped_at`
falls 14 days behind the newest scrape (§7), so a skipped theater has to
record that it was checked. If the re-stamp fails, the theater is parsed
instead.

`parsed_hash` / `parsed_at` are written **only after the listings are safely
written** (`recordParsed` in `batch.ts`). If any write fails, the theater is
parsed again tomorrow. It never gets skipped on the strength of a write that
didn't happen.

---

## 4. Parse (`scraper/parse.ts`, `scraper/batch.ts`)

### The request

`buildParseRequest(text, theaterName)` is the only place the prompt is
defined. Both the daily batch and the interactive repair tools use it, so the
two can't drift apart.

- **Model:** `claude-haiku-4-5-20251001`, `max_tokens: 8192`
- **System prompt:** the instructions, today's date, and a fixed JSON schema
  (an `auditions[]` array of `show_name`, `audition_dates`,
  `audition_date_start/end`, `performance_dates`, `performance_date_end`,
  `is_paid`, `non_union_ok`, `housing`, `is_expired`, and an optional
  `shows[]`)
- **User turn:** `Theater: <name>` followed by the scraped text inside
  `[CONTENT]…[/CONTENT]`

Scraped text only ever appears in the user turn. Keeping it out of the system
prompt is the main defence against prompt injection from a hostile page. The
second defence is that output is validated, never trusted (below).

### The batch

The daily run doesn't call `messages.create` once per page. It sends **one
Message Batch**, which costs half the normal price in exchange for an
asynchronous answer. Batches usually finish within the hour, but the contract
allows 24 hours.

```mermaid
stateDiagram-v2
  [*] --> pending: submitBatch()<br/>row inserted immediately
  pending --> collected: ended → collectBatch()<br/>(this run, or the next)
  pending --> cancelled: next run finds it<br/>still processing
  collected --> [*]
  cancelled --> [*]
```

- Each request's `custom_id` is `<theater uuid>_<16-char hash>`. Results come
  back in any order, possibly to a different run, so the id carries
  everything needed to match them up.
- The `scrape_batches` row is inserted **right after** submission, before the
  first poll. A crash between submitting and recording is the one failure
  that would orphan a batch that's already been paid for, so that window is
  kept as small as possible.
- If the 90-minute poll runs out, the run exits with the row still `pending`.
  The next morning's run collects it first if it has ended. If it's still
  running, the new run cancels it, because the new run's pages are fresher.

### Reading the answer: `extractAuditions()`

1. Warn if `stop_reason` is `max_tokens`. JSON that was cut off can't be
   parsed at all.
2. Regex out the outermost `{…}` and `JSON.parse` it.
3. **Fan out** `shows[]`: a season audition that names several productions
   becomes one listing per show, sharing the season's dates, pay, and union
   fields. (Asking the model to do this itself produced duplicates.)
4. **Validate** every field. Strings are truncated to 500 characters, dates
   must match `YYYY-MM-DD` or become null, booleans must be real booleans, and
   `housing` is coerced to `yes|no|unknown`. A row with neither a show name
   nor any date is dropped.

It returns `null` when the answer can't be read, and `[]` when the model found
no auditions. The rest of the pipeline depends on that difference.

---

## 5. Collect and write (`collectBatch` in `scraper/batch.ts`)

Theaters are re-read from the DB at collect time, because the batch might be a
day old. Then each result is handled on its own:

| Result | Listings for that theater |
|---|---|
| `errored` / `expired` / `canceled` | **kept**: we failed to read the page, which says nothing about the theater |
| Theater deleted or deactivated since submission | **kept**, and the result is discarded |
| Response unreadable (`extractAuditions` → `null`) | **kept**. This used to wipe the theaters with the *most* auditions, because their answers hit the token ceiling |
| Readable, zero auditions | **cleared**: delete with no insert, and record the fingerprint |
| Readable, one or more auditions | **replaced**: delete all of the theater's rows, insert the new ones with `scraped_at = now()`, record the fingerprint |

Only an answer that actually came back gets to destroy data. Everything else
leaves the previous listings in place: possibly stale, but true as of the last
run that could read the page.

When a theater with an open `Broken page` issue yields at least one listing,
the run comments on the issue and **closes it**. A page that reads but lists
nothing leaves the issue open, because it might be the wrong page entirely.

A theater whose dated auditions are all in the past is logged as *dormant*
and left active. Its rows stay, and the site moves them to `/past`.

Finally the batch row is marked `collected`, and the run's token counts and
estimated cost go into `scrape_runs` (matched by `batch_id`, whichever run
did the collecting).

---

## 6. The data model

```mermaid
erDiagram
  theaters ||--o{ auditions : "has (cascade delete)"
  scrape_batches ||--o| scrape_runs : "batch_id (not an FK)"
  theaters {
    uuid id
    text name
    text city
    text state
    float latitude "null if city won't geocode"
    float longitude
    text audition_page_url "null → 'Missing audition URL' issue"
    bool is_active "false → not scraped"
    text parsed_hash "fingerprint of last written parse"
    timestamptz parsed_at
  }
  auditions {
    uuid id
    uuid theater_id
    text show_name
    text audition_dates "free text as listed"
    date audition_date_start
    date audition_date_end
    text performance_dates
    date performance_date_end
    bool is_paid
    bool non_union_ok
    text housing "yes|no|unknown"
    text source_url
    timestamptz scraped_at
    bool is_expired "snapshot only; NOT read by the app"
  }
  scrape_batches {
    text id "msgbatch_..."
    text outcome "pending|collected|cancelled"
    int request_count
  }
  scrape_runs {
    uuid id
    int theaters
    int unchanged
    int queued
    int fetch_failed
    int deactivated
    text batch_id
    numeric est_cost_usd "filled at collect time"
  }
```

Notes:

- **The auditions table isn't append-only.** Each theater's rows are deleted
  and rewritten on every parse, so `auditions.id` isn't stable across days.
  There is no history table. `/past` shows rows that are still stored but
  whose dates have passed.
- **Permissions:** `theaters` and `auditions` have RLS on, with a
  `select using (true)` policy, so the site can read them with the anon key on
  purpose. `scrape_batches` and `scrape_runs` have RLS on with **no** policy,
  so anon can't read them. All writes go through `service_role`, which skips
  RLS but **still needs table grants**. A missing `UPDATE` grant on `theaters`
  made deactivations fail silently for months, and the grants in
  `schema.sql` are there because of it.
- **Migrations:** `schema.sql` is the full reference. Each change also gets a
  runnable dated file, `supabase/migration-YYYY-MM-DD-*.sql`, that you paste
  into the Supabase SQL editor **before** merging the code that depends on it.

---

## 7. The website (`app/`)

Next.js 16 App Router. Pages are server-rendered with `revalidate = 3600`,
so **new listings show up on the site up to an hour after collect**.

| Route | What it shows |
|---|---|
| `/` | Upcoming auditions (`upcomingFilter`) plus an "updated N ago" line |
| `/past` | Everything else (`pastFilter`) |
| `/theaters` | All theaters. Shows `edit` links if `/api/admin/status` says you're an admin |
| `/add-theater` | Visitors suggest a theater (filed as an issue). Admins add one directly |
| `/admin/login`, `/admin/theaters/[id]`, `/admin/repair` | Gated by `ADMIN_KEY` |

### Upcoming or past? (`lib/expiry.ts`)

The app **never reads `is_expired`**. The model sets it once at parse time and
nothing updates it afterwards. Freshness comes from the date columns, checked
in this order:

1. `audition_date_end >= today` → upcoming
2. no end date, `audition_date_start >= today` → upcoming
3. no audition date at all: upcoming if `performance_date_end` is null or
   still in the future, **and** `scraped_at` is within 14 days of the newest
   scrape anywhere in the table

Rule 3's staleness clause catches undated listings from a theater the scraper
has stopped refreshing, for example because it's behind a bot wall or
deactivated. The clause is relative to the newest scrape, not to today. If
the whole scraper stops, the stale-listings alarm fires (§8) instead of the
site emptying out. `upcomingFilter` and `pastFilter` are exact complements:
every row matches exactly one of them.

`lib/auditionQuery.ts` pages through results 1,000 at a time (Supabase's
silent cap) and adds an `order('id')` tiebreaker so offset paging can't skip
or repeat rows. Search, filters, and the radius filter all run **client-side**
in `SearchableAuditionTable`. For radius, the browser asks a server action
(`app/actions/geocode.ts`) for one pair of coordinates and computes distances
itself. The 1.9 MB US places table never reaches the browser (see README §
Location search).

### Writes from the site

The site has no user accounts, and the browser never writes to the DB. The
writes it does make all happen in server actions using `service_role`:

- **Feedback widget** → GitHub issue labelled `feedback`
- **Visitor theater suggestion** → GitHub issue labelled `new-theater` +
  `backlog`, with an approve link to `/add-theater?suggestion=N`. Every field
  the visitor typed is put in a fenced block (`quoteUntrusted`)
- **Admin add/edit theater** → `theaters` insert/update. Before an admin adds
  a theater, `lib/scrapeCheck.ts` fetches the page the same way the scraper
  does (with no paid parse) and gives a good/doubtful/bad verdict: 403,
  JS-rendered, thin text, and so on.

Admin auth: `/admin/login` compares the key you enter against `ADMIN_KEY` and
sets an httpOnly cookie containing an HMAC derived from the key (never the
key itself), valid for 30 days.

---

## 8. Monitoring

There's no dashboard. Problems become **GitHub issues labelled
`scraper-issue`**, deduplicated by exact title:

| Issue title | Filed by | Closed by |
|---|---|---|
| `Broken page: <theater>` | scraper, on 404 / soft-404 | the scraper itself, once the page yields listings again; or the repair flow |
| `Missing audition URL: <theater>` | scraper, for active theaters with a null URL | the repair flow |
| `Listings are stale` | `freshness.ts`, when the newest `scraped_at` is more than 48h old | a person, after finding out why |

The stale-listings check exists because the scrape can **fail without
failing**. A batch that's never collected, or a parse that returns nothing
for every page, still shows a green run. Every one of those failures stops
the newest `scraped_at` from moving forward, so the check watches that single
number.

For history and cost, query the database:

```sql
select started_at, theaters, unchanged, queued, fetch_failed, deactivated,
       input_tokens, output_tokens, est_cost_usd
from scrape_runs order by started_at desc limit 14;

select * from scrape_batches where outcome = 'pending';  -- should be 0 or 1
```

The full per-theater log of each run is in the Actions tab, which keeps it
for 90 days. Every unreadable answer is logged along with its raw text.

---

## 9. Design rules you'll see throughout the code

These come up again and again. If you change something, check it against
them.

1. **Never destroy what you can't replace.** Listings are only overwritten by
   an answer that actually came back. Errors, timeouts, and garbled responses
   keep yesterday's data.
2. **Fail loudly.** Every Supabase write checks its `error`. Several comments
   in the code tell the story of a write that failed silently for months.
3. **Never trust LLM output.** Every field is type-checked and length-capped,
   and dates are regex-validated, before anything reaches the DB.
4. **One definition for each shared thing.** The prompt is built in exactly
   one function, used by both the batch and the repair tools. The fingerprint
   hashes that same request, so it can't fall out of sync with it.
5. **Derive state, don't store it.** Freshness is computed from dates at read
   time, never from the stored `is_expired` flag.
6. **Deactivate only when a page is truly gone.** Only a 404 or soft-404
   deactivates a theater. Bot walls, timeouts, and dormant pages all stay
   active and keep being retried.

---

## 10. Running and debugging locally

```bash
cp .env.local.example .env.local      # fill in values
npm run dev                            # site at :3000

npx tsx scripts/test-scraper.ts <url>  # fetch + immediate (non-batch) parse of one page
npm run scrape                         # the full daily run, against the real DB — careful
npm run check:freshness                # the watchdog
```

`npm run scrape` uses your `.env.local` service-role key, so it **writes to
production** and submits a real, billed batch. To experiment with parsing,
use `scripts/test-scraper.ts`. It goes through `parseAuditions()` (immediate,
full price) and writes nothing.

### Where to look when…

| Symptom | Start here |
|---|---|
| A theater's listings vanished | Run log for that theater: was the answer "no current auditions" (a real empty parse) or a delete error? |
| A theater's listings are frozen | `fetch_failed` in the log (403 or timeout), or "unreadable response". Its rows are being kept on purpose |
| Site shows nothing new | `scrape_batches` stuck at `pending`; `Listings are stale` issue; the 1-hour ISR cache |
| Cost jumped | `scrape_runs.queued` vs `unchanged`. Did a prompt or model change invalidate every fingerprint? (Expected for one run.) |
| Wrong fields on a listing | The prompt in `buildParseRequest` and `validateAudition`; reproduce with `scripts/test-scraper.ts` |
| A page "works in my browser" but not in the scraper | It's probably JS-rendered or Cloudflare-blocked. See `lib/scrapeCheck.ts` and the repair runbook |

---

## File map

```
.github/workflows/scrape.yml   the cron job
scraper/
  index.ts         orchestration: resolve owed → fetch all → submit → poll → collect
  fetch.ts         HTTP + HTML→text + PDF→text, size/time caps, soft-404 regex
  linked-pdfs.ts   find and fetch ≤2 audition PDFs a page links to
  fingerprint.ts   content hash, skip rule, custom_id encoding
  parse.ts         THE prompt, response extraction, validation, show fan-out
  batch.ts         submit / poll / collect / cancel; per-theater replace
  runs.ts          scrape_runs bookkeeping and cost estimate
  github.ts        issue file/list/comment/close (scraper side)
  freshness.ts     the 48h stale-listings watchdog
lib/
  expiry.ts        upcoming vs past filters
  auditionQuery.ts paged, stably-ordered audition reads
  scrapeCheck.ts   "would the scraper be able to read this URL?" for admins
  geo/             offline ZIP/city → lat/long, haversine
  repair/          triage + apply logic behind the repair runbook
  admin.ts         HMAC session cookie
supabase/          schema.sql (reference) + dated runnable migrations
scripts/repair/    triage and apply CLIs (see theater-repair.md)
```
