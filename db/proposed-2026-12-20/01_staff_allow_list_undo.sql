-- Undo 01: puts the access rules back exactly as they were on 19 Dec 2026.
begin;

do $$
declare t text;
begin
  foreach t in array array['conditions_of_sale','contacts','countries','interest_invoices','islands','local_regions',
    'operational_notes','order_product_fees','order_products','order_status_history','orders','organization_documents',
    'organization_supply_countries','organizations','port_attachments','port_locations','ports','products',
    'vessel_documents','vessels'] loop
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format('create policy "Authenticated full access" on public.%I for all to authenticated using (true) with check (true)', t);
  end loop;
  foreach t in array array['system_alerts','vessel_positions'] loop
    execute format('drop policy if exists "Staff full access" on public.%I', t);
    execute format($p$create policy "Authenticated full access" on public.%I for all to public using (auth.role() = 'authenticated'::text)$p$, t);
  end loop;
end $$;

drop policy if exists "Staff full access" on public.glossary_terms;
create policy "Authenticated users have full access to glossary_terms" on public.glossary_terms for all to authenticated using (true) with check (true);

drop policy if exists "fx_rates read" on public.fx_rates;
drop policy if exists "fx_rates add" on public.fx_rates;
create policy "fx_rates read" on public.fx_rates for select to authenticated using (true);
create policy "fx_rates add" on public.fx_rates for insert to authenticated with check (true);

drop policy if exists "Users can view their own preferences" on public.user_preferences;
drop policy if exists "Users can insert their own preferences" on public.user_preferences;
drop policy if exists "Users can update their own preferences" on public.user_preferences;
create policy "Users can view their own preferences" on public.user_preferences for select to public using (auth.uid() = user_id);
create policy "Users can insert their own preferences" on public.user_preferences for insert to public with check (auth.uid() = user_id);
create policy "Users can update their own preferences" on public.user_preferences for update to public using (auth.uid() = user_id);

drop policy if exists "Staff read files" on storage.objects;
drop policy if exists "Staff upload files" on storage.objects;
drop policy if exists "Staff update files" on storage.objects;
drop policy if exists "Staff delete entity images" on storage.objects;
create policy "Authenticated users can read invoices" on storage.objects for select to public using ((bucket_id = 'invoices'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can read item images" on storage.objects for select to authenticated using (bucket_id = 'item-images'::text);
create policy "Authenticated users can read spec-sheets" on storage.objects for select to public using ((bucket_id = 'spec-sheets'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can read vessel-documents" on storage.objects for select to public using ((bucket_id = 'vessel-documents'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can delete entity images" on storage.objects for delete to public using ((bucket_id = 'entity-images'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can update entity images" on storage.objects for update to public using ((bucket_id = 'entity-images'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can update images" on storage.objects for update to public using ((bucket_id = 'images'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can update invoices" on storage.objects for update to public using ((bucket_id = 'invoices'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can update item images" on storage.objects for update to public using ((bucket_id = 'item-images'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can update spec-sheets" on storage.objects for update to public using ((bucket_id = 'spec-sheets'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can update vessel-documents" on storage.objects for update to public using ((bucket_id = 'vessel-documents'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can upload entity images" on storage.objects for insert to public with check ((bucket_id = 'entity-images'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can upload images" on storage.objects for insert to public with check ((bucket_id = 'images'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can upload invoices" on storage.objects for insert to public with check ((bucket_id = 'invoices'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can upload item images" on storage.objects for insert to public with check ((bucket_id = 'item-images'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can upload spec-sheets" on storage.objects for insert to public with check ((bucket_id = 'spec-sheets'::text) and (auth.role() = 'authenticated'::text));
create policy "Authenticated users can upload vessel-documents" on storage.objects for insert to public with check ((bucket_id = 'vessel-documents'::text) and (auth.role() = 'authenticated'::text));

CREATE OR REPLACE FUNCTION public.next_order_number()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare n bigint;
begin
  loop
    n := nextval('order_number_seq');
    exit when not exists (
      select 1 from orders where upper(btrim(order_number)) = 'RF' || n
    );
  end loop;
  return 'RF' || n;
end $function$;

CREATE OR REPLACE FUNCTION public.next_quote_ref()
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  y int := extract(year from now())::int;
  yy text := lpad((y % 100)::text, 2, '0');
  c int;
  block_idx int;
  in_block int;
  letter text := '';
begin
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

drop function if exists public.is_staff();
drop table if exists public.staff_users;
commit;
