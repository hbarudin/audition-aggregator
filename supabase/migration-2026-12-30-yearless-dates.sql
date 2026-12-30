-- Runnable slice of schema.sql for an existing database. Run once in the
-- Supabase SQL editor, before merging the code that uses it.
--
-- theaters.has_yearless_dates (issue #201). The forced periodic re-parse of an
-- unchanged page exists for year-less dates ("January 15"), which the model
-- resolves against today. A forced re-parse of every theater costs about $0.72
-- per full pass (measured), so the scrape now re-parses every 30 days only
-- theaters whose last written parse had such dates, and every 90 days the
-- rest. The flag is set alongside parsed_hash. It starts false, so until each
-- theater is next parsed it gets the 90-day cycle; a theater whose page
-- changes is re-parsed and flagged correctly then.
--
-- No new grant needed: service_role already has table-level UPDATE on
-- theaters (2026-10-20), which covers columns added later.

alter table theaters add column if not exists has_yearless_dates boolean not null default false;
