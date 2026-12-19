-- Restores a nightly backup snapshot (one JSON file from the R2 bucket) into
-- a database that already has the trade system's schema and EMPTY tables.
--
--   psql "<connection string>" -v ON_ERROR_STOP=1 -v snapshot=/path/to/2026-12-20.json -f restore_snapshot.sql
--
-- Everything happens in one transaction: if anything fails, nothing is kept.
-- Row counts are checked against the counts saved in the snapshot, and the
-- counters (order numbers, etc.) carry on from where they were.
-- admin_tokens are not restored (snapshots hold their names, not the secret
-- values): make new tokens for the server functions that use them.
\set ON_ERROR_STOP on
\set j `cat :snapshot`
begin;
set local session_replication_role = replica;  -- load rows exactly as saved: no triggers, no link checks while loading
create temp table _snapshot on commit drop as select :'j'::json as j;
\unset j
do $$
declare
  s json := (select j from _snapshot);
  k text;
  n bigint;
begin
  if coalesce(s->>'format', '') <> 'revolution-fuel-trade-system-backup/1' then
    raise exception 'This file is not a trade system backup snapshot';
  end if;
  for k in select json_object_keys(s->'tables') loop
    continue when k = 'admin_tokens';
    execute format('insert into public.%I overriding system value select * from json_populate_recordset(null::public.%I, $1)', k, k)
      using s->'tables'->k;
    get diagnostics n = row_count;
    if n <> (s->'counts'->>k)::bigint then
      raise exception '%: loaded % rows but the snapshot has %', k, n, s->'counts'->>k;
    end if;
  end loop;
  for k in select json_object_keys(coalesce(s->'sequences', '{}'::json)) loop
    perform setval(format('public.%I', k)::regclass, (s->'sequences'->k->>'last_value')::bigint, (s->'sequences'->k->>'is_called')::boolean);
  end loop;
  raise notice 'Restored % tables from the snapshot taken %', (select count(*) from json_object_keys(s->'tables')) - 1, s->>'taken_at';
end $$;
commit;
