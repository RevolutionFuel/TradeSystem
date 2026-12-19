-- 02  Database advisor fixes (D7) - prepared overnight 19/20 Dec 2026, NOT applied.
--
-- * 15 links between tables had no index (advisor "unindexed_foreign_keys").
--   Small tables today, so the gain is small, but saving an order deletes and
--   re-adds its lines and fees, and those deletes look up the fees by line -
--   that lookup gets an index here.
-- * The pg_trgm extension (fuzzy text search behind four name indexes) moves
--   out of the public schema into "extensions", as Supabase recommends
--   (advisor "extension_in_public"). The four indexes keep working.
-- Not changed: the 3 "unused" indexes (harmless), the two numbering
-- functions being callable by signed-in users (the app needs that; 01 limits
-- them to staff), leaked-password protection (needs the Pro plan).

begin;
create index if not exists contacts_organization_id_idx            on public.contacts (organization_id);
create index if not exists countries_fallback_country_id_idx       on public.countries (fallback_country_id);
create index if not exists islands_country_id_idx                  on public.islands (country_id);
create index if not exists order_product_fees_order_product_id_idx on public.order_product_fees (order_product_id);
create index if not exists order_products_product_id_idx           on public.order_products (product_id);
create index if not exists order_products_supplier_org_id_idx      on public.order_products (supplier_org_id);
create index if not exists orders_agent_org_id_idx                 on public.orders (agent_org_id);
create index if not exists orders_default_supplier_org_id_idx      on public.orders (default_supplier_org_id);
create index if not exists orders_customer_org_id_idx              on public.orders (customer_org_id);
create index if not exists orders_port_id_idx                      on public.orders (port_id);
create index if not exists orders_port_location_id_idx             on public.orders (port_location_id);
create index if not exists ports_previous_name_id_idx              on public.ports (previous_name_id);
create index if not exists vessel_photo_import_log_vessel_id_idx   on public.vessel_photo_import_log (vessel_id);
create index if not exists vessels_customer_org_id_idx             on public.vessels (customer_org_id);
create index if not exists vessels_previous_identity_id_idx        on public.vessels (previous_identity_id);

alter extension pg_trgm set schema extensions;
commit;

-- Undo:
-- begin;
-- alter extension pg_trgm set schema public;
-- drop index if exists public.contacts_organization_id_idx, public.countries_fallback_country_id_idx,
--   public.islands_country_id_idx, public.order_product_fees_order_product_id_idx, public.order_products_product_id_idx,
--   public.order_products_supplier_org_id_idx, public.orders_agent_org_id_idx, public.orders_default_supplier_org_id_idx,
--   public.orders_customer_org_id_idx, public.orders_port_id_idx, public.orders_port_location_id_idx,
--   public.ports_previous_name_id_idx, public.vessel_photo_import_log_vessel_id_idx, public.vessels_customer_org_id_idx,
--   public.vessels_previous_identity_id_idx;
-- commit;
