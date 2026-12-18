-- Runnable slice of schema.sql for an existing database. Run once in the
-- Supabase SQL editor, before merging the code that uses it.
--
-- scrape_runs (issue #190). One row per daily run: what it did and what it
-- cost. Until now the only record was a log line that GitHub deletes after
-- 90 days.

create table if not exists scrape_runs (
  id            uuid primary key default gen_random_uuid(),
  started_at    timestamptz not null default now(),

  theaters      integer not null,
  unchanged     integer not null,     -- skipped as unchanged (#185)
  queued        integer not null,
  fetch_failed  integer not null,
  deactivated   integer not null,

  -- Cost is filled in when the batch is collected, which can be the next
  -- day's run; null until then. Not a foreign key: a failed scrape_batches
  -- insert must not also lose this row.
  batch_id      text,
  parse_model   text,
  input_tokens  integer,
  output_tokens integer,
  est_cost_usd  numeric(10, 4),
  collected_at  timestamptz
);

create index if not exists scrape_runs_batch_id_idx on scrape_runs(batch_id);

-- Internal bookkeeping like scrape_batches: RLS on, no public policy.
alter table scrape_runs enable row level security;
grant select, insert, update on table scrape_runs to service_role;
