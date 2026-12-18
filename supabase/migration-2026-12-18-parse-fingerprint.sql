-- Runnable slice of schema.sql for an existing database. Run once in the
-- Supabase SQL editor, before merging the code that uses it.
--
-- theaters.parsed_hash / parsed_at (issue #185). The daily scrape
-- fingerprints what it would send to Claude and skips a theater whose
-- fingerprint matches its last successfully written parse. Both start null,
-- so the first run after this parses everything and records fingerprints;
-- skipping begins the run after that.
--
-- No new grant needed: service_role already has table-level UPDATE on
-- theaters (2026-10-20), which covers columns added later.

alter table theaters add column if not exists parsed_hash text;
alter table theaters add column if not exists parsed_at   timestamptz;
