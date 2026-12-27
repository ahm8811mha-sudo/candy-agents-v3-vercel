-- Office Shopify hub (/office/store): link office catalog rows to Shopify
-- products and keep Shopify orders + a sync/communication log for the store
-- P&L shown inside Orvanta Office.
--
-- Additive and idempotent. Server-only RLS (no anon/authenticated access).

alter table public.store_products
  add column if not exists shopify_product_id text,
  add column if not exists shopify_sync_status text not null default 'pending',
  add column if not exists shopify_synced_at timestamptz,
  add column if not exists shopify_sync_error text not null default '';

create unique index if not exists store_products_shopify_uidx
  on public.store_products (shopify_product_id)
  where shopify_product_id is not null;

create table if not exists public.store_shopify_orders (
  shopify_order_id text primary key,
  order_name text not null default '',
  customer_name text not null default '',
  customer_email text not null default '',
  customer_phone text not null default '',
  financial_status text not null default '',
  fulfillment_status text not null default '',
  cancelled boolean not null default false,
  currency text not null default 'SAR',
  subtotal_sar numeric(12,2) not null default 0,
  shipping_charged_sar numeric(12,2) not null default 0,
  discounts_sar numeric(12,2) not null default 0,
  total_sar numeric(12,2) not null default 0,
  refunded_sar numeric(12,2) not null default 0,
  line_items jsonb not null default '[]'::jsonb,
  source text not null default 'pull',
  shopify_created_at timestamptz,
  synced_at timestamptz not null default now()
);

create index if not exists store_shopify_orders_created_idx
  on public.store_shopify_orders (shopify_created_at desc);

alter table public.store_shopify_orders enable row level security;
drop policy if exists server_only_no_client_access on public.store_shopify_orders;
create policy server_only_no_client_access
  on public.store_shopify_orders
  for all
  to anon, authenticated
  using (false)
  with check (false);
grant select, insert, update, delete on table public.store_shopify_orders to service_role;
revoke all on table public.store_shopify_orders from anon, authenticated, public;

create table if not exists public.store_sync_log (
  id uuid primary key default gen_random_uuid(),
  kind text not null,
  outcome text not null default 'ok',
  message_ar text not null default '',
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists store_sync_log_created_idx
  on public.store_sync_log (created_at desc);

alter table public.store_sync_log enable row level security;
drop policy if exists server_only_no_client_access on public.store_sync_log;
create policy server_only_no_client_access
  on public.store_sync_log
  for all
  to anon, authenticated
  using (false)
  with check (false);
grant select, insert, update, delete on table public.store_sync_log to service_role;
revoke all on table public.store_sync_log from anon, authenticated, public;
