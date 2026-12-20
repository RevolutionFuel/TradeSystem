-- 05  Nightly off-site backup support (D1) - prepared overnight 19/20 Dec 2026, NOT applied.
--
-- The trade system is on Supabase's Free plan, which keeps no backups that
-- can be restored. This adds one database function that returns the whole
-- database as one JSON document, for the Cloudflare backup Worker
-- (backup-worker/ in the repo) to save to an R2 bucket every night.
--
-- * Only callable with a long random token kept in the Supabase vault
--   ("backup_token") - the same token is stored as a secret in the Worker.
--   Nothing else (no service key) is needed in Cloudflare for the database.
-- * Every table in the public schema is included, except the old one-off
--   *_backup_2026* copies. admin_tokens is included without its token
--   values. Sign-in accounts, passwords and vault secrets are never included.
-- * The output has the same per-table rows as the 18 Dec backup's
--   tables/*.json, so the same restore steps work (see backup-worker/README.md).

begin;

-- extra_float_digits = 3: this server's default is 0, which rounds decimal
-- (double precision) values such as draughts and coordinates when they are
-- written out; 3 writes every value exactly. (Checked 20 Dec 2026.)
-- It takes about 0.7 s for the whole database (3.9 MB, 20 Dec 2026); calls
-- with the public key run as anon, whose time limit is 3 s.
create or replace function public.backup_snapshot(p_token text) returns json
language plpgsql stable security definer set search_path = '' set extra_float_digits = 3
as $$
declare
  r record;
  part json;
  body text := '';
  counts text := '';
  seqs text := '';
begin
  if p_token is null or length(p_token) < 32 or not coalesce(
       p_token = (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'backup_token'), false) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  for r in
    select c.relname
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'r' and c.relname !~ '_backup_2026'
     order by c.relname
  loop
    if r.relname = 'admin_tokens' then
      execute 'select coalesce(json_agg(json_build_object(''name'', t.name, ''created_at'', t.created_at) order by t.name), ''[]''::json) from public.admin_tokens t' into part;
    else
      execute format('select coalesce(json_agg(t), ''[]''::json) from public.%I t', r.relname) into part;
    end if;
    body := body || case when body = '' then '' else ',' end || to_json(r.relname::text)::text || ':' || part::text;
    counts := counts || case when counts = '' then '' else ',' end || to_json(r.relname::text)::text || ':' || json_array_length(part);
  end loop;
  -- Where each counter has got to (order numbers above all), so a restore carries on from there
  for r in
    select c.relname from pg_class c join pg_namespace n on n.oid = c.relnamespace
     where n.nspname = 'public' and c.relkind = 'S' order by c.relname
  loop
    execute format('select json_build_object(''last_value'', last_value, ''is_called'', is_called) from public.%I', r.relname) into part;
    seqs := seqs || case when seqs = '' then '' else ',' end || to_json(r.relname::text)::text || ':' || part::text;
  end loop;
  return ('{"format":"revolution-fuel-trade-system-backup/1","taken_at":' || to_json(now())::text
          || ',"database":' || to_json(current_database()::text)::text
          || ',"counts":{' || counts || '},"sequences":{' || seqs || '},"tables":{' || body || '}}')::json;
end $$;

comment on function public.backup_snapshot(text) is 'Whole database as JSON for the nightly R2 backup. Needs the vault secret backup_token.';
revoke all on function public.backup_snapshot(text) from public, authenticated;
grant execute on function public.backup_snapshot(text) to anon, service_role;

-- Each night's result, reported back by the Worker, so a failed or missing
-- backup shows up as an alert in the app.
create table if not exists public.backup_runs (
  id       bigint generated always as identity primary key,
  ran_at   timestamptz not null default now(),
  ok       boolean not null,
  bytes    bigint,
  sha256   text,
  object   text,
  message  text
);
comment on table public.backup_runs is 'Nightly R2 backup results, written by public.backup_report() from the backup Worker.';
alter table public.backup_runs enable row level security;
revoke all on public.backup_runs from anon, authenticated;

create or replace function public.backup_report(p_token text, p_ok boolean, p_bytes bigint default null,
  p_sha256 text default null, p_object text default null, p_message text default null) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_token is null or length(p_token) < 32 or not coalesce(
       p_token = (select s.decrypted_secret from vault.decrypted_secrets s where s.name = 'backup_token'), false) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  insert into public.backup_runs (ok, bytes, sha256, object, message)
  values (coalesce(p_ok, false), p_bytes, left(p_sha256, 64), left(p_object, 200), left(p_message, 500));
  if not coalesce(p_ok, false) then
    insert into public.system_alerts (source, severity, message)
    values ('backup', 'error', 'Last night''s backup to Cloudflare R2 failed: ' || coalesce(left(p_message, 300), 'no details'));
  end if;
end $$;
revoke all on function public.backup_report(text, boolean, bigint, text, text, text) from public, authenticated;
grant execute on function public.backup_report(text, boolean, bigint, text, text, text) to anon, service_role;

-- Once backups have started, raise an alert if none has worked for 36 hours
-- (Worker stopped, token changed, bucket deleted...). One unread at a time.
create or replace function public.check_backup_freshness() returns void
language plpgsql security definer set search_path = ''
as $$
declare last_ok timestamptz;
begin
  if not exists (select 1 from public.backup_runs) then return; end if;
  select max(ran_at) into last_ok from public.backup_runs where ok;
  if (last_ok is null or last_ok < now() - interval '36 hours')
     and not exists (select 1 from public.system_alerts a where a.source = 'backup' and a.acknowledged_at is null) then
    insert into public.system_alerts (source, severity, message)
    values ('backup', 'error', 'No backup to Cloudflare R2 has worked since ' ||
      coalesce(to_char(last_ok at time zone 'Europe/London', 'DD Mon YYYY HH24:MI'), 'backups began') || ' (UK time).');
  end if;
end $$;
revoke all on function public.check_backup_freshness() from public, anon, authenticated;
select cron.schedule('check-backup-freshness', '43 8 * * *', $$select public.check_backup_freshness()$$);

-- The token itself is made here, inside the database, so it is never typed
-- or shown in chat. Read it once in the dashboard (Project settings > Vault,
-- or: select decrypted_secret from vault.decrypted_secrets where name = 'backup_token')
-- and paste it into the Worker's BACKUP_TOKEN secret in Cloudflare.
select vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'backup_token',
  'Token for the nightly R2 backup Worker (public.backup_snapshot)')
where not exists (select 1 from vault.secrets where name = 'backup_token');

commit;

-- Undo:
-- select cron.unschedule('check-backup-freshness');
-- drop function if exists public.check_backup_freshness();
-- drop function if exists public.backup_report(text, boolean, bigint, text, text, text);
-- drop table if exists public.backup_runs;
-- drop function if exists public.backup_snapshot(text);
-- delete from vault.secrets where name = 'backup_token';
