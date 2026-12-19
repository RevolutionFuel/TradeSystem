-- 04  Drop the nine one-off backup tables (D6) - prepared overnight 19/20 Dec 2026, NOT applied.
--
-- These were copies taken before data fixes between 29 Sep and 20 Nov 2026.
-- Nothing reads them (no app code, view, function or server function), and
-- all nine are in the full export of 18 Dec 2026 (tables/*.json), from which
-- any of them can be reloaded. They make up 9 of the 13 "RLS enabled, no
-- policy" and all 9 "no primary key" advisor notices.
-- Deleting is permanent in the live database - only run with John's OK.
begin;
drop table public.countries_monaco_backup_20261117;
drop table public.countries_tax_backup_20260930;
drop table public.islands_backup_20260929c;
drop table public.orders_details_backup_20261120;
drop table public.organizations_address_backup_20261117;
drop table public.ports_backup_20260929c;
drop table public.ports_country_backup_20260929;
drop table public.ports_island_backup_20260929b;
drop table public.ports_local_region_backup_20261117;
commit;
-- To bring one back: create it from schema_reconstructed.sql in the 18 Dec
-- backup, then load its rows from tables/<name>.json (see restore/load_data.sql).
