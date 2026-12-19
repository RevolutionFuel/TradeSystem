-- 03  Housekeeping (D3, D5, D9) - prepared overnight 19/20 Dec 2026, NOT applied.
--
-- A. "Last changed" times that actually change (D3). orders.updated_at and the
--    same column on vessels, organisations, contacts, ports and products are
--    set when a record is created and never again: on 19 Dec, 0 of 107 orders
--    had an updated_at later than their created_at. A trigger now stamps the
--    time of every change. (Countries, islands and local regions already do
--    this themselves and are left alone.)
-- B. Keep the scheduler's run history short (D5). cron.job_run_details holds
--    49,000 rows (17 MB of the 38 MB database) because the reminder and digest
--    checks run every 5 and 15 minutes. A nightly job keeps 14 days.
-- C. Say when a scheduled server call fails (D9). The scheduler only records
--    that a call was sent, not whether the digest, reminder or vessel-data
--    function then worked. An hourly check looks at the responses and, if any
--    failed in the last hour, adds one alert - the app already shows unread
--    alerts to whoever opens it next. Only one unread scheduler alert at a time.

begin;

-- A
create or replace function public.touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
revoke all on function public.touch_updated_at() from public, anon, authenticated;

do $$
declare t text;
begin
  foreach t in array array['orders','order_products','vessels','organizations','contacts','ports','products',
                           'interest_invoices','glossary_terms','app_assets','user_preferences'] loop
    execute format('drop trigger if exists %I on public.%I', t || '_touch_updated_at', t);
    execute format('create trigger %I before update on public.%I for each row execute function public.touch_updated_at()', t || '_touch_updated_at', t);
  end loop;
end $$;

-- B
select cron.schedule('prune-cron-history', '17 3 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '14 days'$$);

-- C
create or replace function public.check_scheduled_call_failures() returns void
language plpgsql security definer set search_path = '' as $$
declare
  n_calls int; n_jobs int; sample text;
begin
  select count(*), max(left(coalesce(nullif(r.error_msg, ''), r.status_code::text || ' ' || coalesce(r.content, ''), 'no response'), 160))
    into n_calls, sample
    from net._http_response r
   where r.created > now() - interval '65 minutes'
     and (r.status_code is null or r.status_code >= 400 or coalesce(r.timed_out, false));
  select count(*) into n_jobs
    from cron.job_run_details d
   where d.start_time > now() - interval '65 minutes' and d.status = 'failed';
  if (n_calls > 0 or n_jobs > 0) and not exists (
       select 1 from public.system_alerts a where a.source = 'scheduler' and a.acknowledged_at is null) then
    insert into public.system_alerts (source, severity, message)
    values ('scheduler', 'error',
      case when n_calls > 0
        then n_calls || ' scheduled server call(s) failed in the last hour (daily digest, quote reminders or vessel data). Latest: ' || coalesce(sample, 'no details')
        else n_jobs || ' scheduled job(s) failed to run in the last hour.' end);
  end if;
end $$;
revoke all on function public.check_scheduled_call_failures() from public, anon, authenticated;

select cron.schedule('check-scheduled-call-failures', '7 * * * *',
  $$select public.check_scheduled_call_failures()$$);

commit;

-- One-off, after the commit (frees most of the 17 MB straight away):
delete from cron.job_run_details where end_time < now() - interval '14 days';

-- Undo:
-- select cron.unschedule('prune-cron-history');
-- select cron.unschedule('check-scheduled-call-failures');
-- drop function if exists public.check_scheduled_call_failures();
-- do $$ declare t text; begin foreach t in array array['orders','order_products','vessels','organizations','contacts','ports','products','interest_invoices','glossary_terms','app_assets','user_preferences'] loop
--   execute format('drop trigger if exists %I on public.%I', t || '_touch_updated_at', t); end loop; end $$;
-- drop function if exists public.touch_updated_at();
