-- 01  Staff allow-list (H1) - prepared overnight 19/20 Dec 2026, NOT applied.
--
-- Today every signed-in account can read and change everything. Sign-ups are
-- off, so only John and Barnaby can sign in - but if an account were ever
-- created by mistake (sign-ups switched back on, an invite sent to the wrong
-- address), it would see every deal. This makes the database itself check
-- that the signed-in account is on a short staff list.
--
-- * public.staff_users: the list (user id + email). Nobody can read or change
--   it through the app; it is edited in the Supabase dashboard (SQL editor).
-- * public.is_staff(): true for an account on the list.
-- * Every "Authenticated full access" rule becomes "Staff full access".
--   Same for the stored files (invoices, spec sheets, vessel documents,
--   item images) and the two numbering functions (quote refs, order numbers).
-- * Server functions (digest, reminders, vessel data) use the service key and
--   are not affected. app_assets and release_notes stay readable before
--   sign-in, as now.
--
-- Also fixes the advisor warning "auth_rls_initplan" (5 rules re-checking the
-- user on every row) by wrapping the check in (select ...).
--
-- To add a colleague later:
--   insert into public.staff_users (user_id, email)
--   select id, lower(email) from auth.users where lower(email) = 'name@revolutionfuel.com';

begin;

create table if not exists public.staff_users (
  user_id  uuid primary key references auth.users(id) on delete cascade,
  email    text not null,
  added_at timestamptz not null default now()
);
comment on table public.staff_users is 'Accounts allowed to use the trade system. Checked by public.is_staff() in every access rule.';
alter table public.staff_users enable row level security;
revoke all on public.staff_users from anon, authenticated;

insert into public.staff_users (user_id, email)
select id, lower(email) from auth.users
where lower(email) in ('john@revolutionfuel.com', 'barnaby@revolutionfuel.com')
on conflict (user_id) do nothing;

-- Stop here if either account is missing, rather than lock them out.
do $$ begin
  if (select count(*) from public.staff_users) < 2 then
    raise exception 'staff_users: expected both John and Barnaby, found %', (select count(*) from public.staff_users);
  end if;
end $$;

create or replace function public.is_staff() returns boolean
language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.staff_users s where s.user_id = auth.uid()) $$;
revoke all on function public.is_staff() from public, anon;
grant execute on function public.is_staff() to authenticated, service_role;

-- Tables that had "Authenticated full access" (signed in = everything)
do $$
declare t text;
begin
  foreach t in array array['conditions_of_sale','contacts','countries','interest_invoices','islands','local_regions',
    'operational_notes','order_product_fees','order_products','order_status_history','orders','organization_documents',
    'organization_supply_countries','organizations','port_attachments','port_locations','ports','products',
    'vessel_documents','vessels','system_alerts','vessel_positions'] loop
    execute format('drop policy if exists "Authenticated full access" on public.%I', t);
    execute format('create policy "Staff full access" on public.%I for all to authenticated using ((select public.is_staff())) with check ((select public.is_staff()))', t);
  end loop;
end $$;

drop policy if exists "Authenticated users have full access to glossary_terms" on public.glossary_terms;
create policy "Staff full access" on public.glossary_terms for all to authenticated
  using ((select public.is_staff())) with check ((select public.is_staff()));

drop policy if exists "fx_rates read" on public.fx_rates;
drop policy if exists "fx_rates add" on public.fx_rates;
create policy "fx_rates read" on public.fx_rates for select to authenticated using ((select public.is_staff()));
create policy "fx_rates add" on public.fx_rates for insert to authenticated with check ((select public.is_staff()));

-- Own preferences only (as before), checked once per query
drop policy if exists "Users can view their own preferences" on public.user_preferences;
drop policy if exists "Users can insert their own preferences" on public.user_preferences;
drop policy if exists "Users can update their own preferences" on public.user_preferences;
create policy "Users can view their own preferences" on public.user_preferences for select to authenticated using ((select auth.uid()) = user_id);
create policy "Users can insert their own preferences" on public.user_preferences for insert to authenticated with check ((select auth.uid()) = user_id);
create policy "Users can update their own preferences" on public.user_preferences for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);

-- Stored files: staff only (public buckets' files stay reachable by their public links, as now)
do $$
declare r record;
begin
  for r in select policyname from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname like 'Authenticated users can %' loop
    execute format('drop policy %I on storage.objects', r.policyname);
  end loop;
end $$;
create policy "Staff read files" on storage.objects for select to authenticated
  using (bucket_id in ('invoices','item-images','spec-sheets','vessel-documents') and (select public.is_staff()));
create policy "Staff upload files" on storage.objects for insert to authenticated
  with check (bucket_id in ('invoices','item-images','spec-sheets','vessel-documents','entity-images','images') and (select public.is_staff()));
create policy "Staff update files" on storage.objects for update to authenticated
  using (bucket_id in ('invoices','item-images','spec-sheets','vessel-documents','entity-images','images') and (select public.is_staff()));
create policy "Staff delete entity images" on storage.objects for delete to authenticated
  using (bucket_id = 'entity-images' and (select public.is_staff()));

-- Numbering: staff only (these run with the owner's rights, so rules don't apply inside them)
create or replace function public.next_order_number()
 returns text language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
declare n bigint;
begin
  if not public.is_staff() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  loop
    n := nextval('order_number_seq');
    exit when not exists (select 1 from orders where upper(btrim(order_number)) = 'RF' || n);
  end loop;
  return 'RF' || n;
end $function$;

create or replace function public.next_quote_ref()
 returns text language plpgsql security definer set search_path to 'public', 'pg_temp'
as $function$
declare
  y int := extract(year from now())::int;
  yy text := lpad((y % 100)::text, 2, '0');
  c int;
  block_idx int;
  in_block int;
  letter text := '';
begin
  if not public.is_staff() and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  insert into quote_ref_counters (year, count) values (y, 1)
    on conflict (year) do update set count = quote_ref_counters.count + 1
    returning count into c;
  block_idx := (c - 1) / 999;
  in_block := c - block_idx * 999;
  if block_idx > 0 then
    letter := chr(64 + block_idx);
  end if;
  return 'RFQ' || yy || '-' || letter || lpad(in_block::text, 3, '0');
end;
$function$;

commit;

-- Undo (if anything goes wrong): run 01_staff_allow_list_undo.sql
