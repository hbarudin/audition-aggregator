-- Runnable slice of schema.sql for an existing database.
-- Drops auditions.raw_text (issue #2).
--
-- Nothing has written this column since July (41217b1): the scraper builds
-- rows from the parsed fields only. On 2026-12-15 it was null on all 462
-- rows, so dropping it loses no data. Guarded anyway, so a row that somehow
-- gained text stops the migration instead of silently discarding it.

do $$
begin
  if exists (select 1 from auditions where raw_text is not null) then
    raise exception 'auditions.raw_text has data; not dropping it';
  end if;
end $$;

alter table auditions drop column if exists raw_text;
