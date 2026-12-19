-- 06  Link organisations to their country (data, D-list) - prepared overnight 19/20 Dec 2026, NOT applied.
--
-- 202 organisations have a country typed in but no link to the Countries list
-- (they were added before the link existed). Re-saving the country fires the
-- existing organizations_sync_country rule, which links every one whose text
-- matches a country's name, code or other name, and tidies the text to the
-- country's name (USA -> United States, BVI -> British Virgin Islands, ...).
-- On 19 Dec this links 161; the other 41 are left exactly as they are (see the
-- morning report: postcodes typed into the country box, and Isle of Man,
-- Jersey, Channel Islands and Liechtenstein, which aren't in the Countries list).
--
-- Preview (read-only) before running:
--   select name, country from public.organizations
--    where deleted_at is null and country_id is null and nullif(btrim(coalesce(country, '')), '') is not null order by country;
begin;
update public.organizations
   set country = country
 where deleted_at is null and country_id is null and nullif(btrim(coalesce(country, '')), '') is not null;
commit;
-- Undo: the 18 Dec 2026 backup holds every organisation's country text and
-- link as they were (tables/organizations.json); the 161 rows can be put back
-- from it. Tested on a copy of that backup: 202 -> 41 unlinked, nothing else
-- on the organisations changed.
