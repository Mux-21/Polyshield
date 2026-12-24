create extension if not exists "pgcrypto";

create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  name text not null,
  brand_color text not null default '#10b981',
  logo_url text,
  telegram_chat_id text,
  min_whale_usd numeric not null default 5000,
  is_public_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.whale_alerts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  transaction_hash text not null,
  condition_id text not null,
  token_id text not null,
  market_title text not null,
  market_slug text not null,
  outcome text not null,
  side text not null check (side in ('BUY', 'SELL')),
  proxy_wallet text not null,
  wallet_label text not null,
  whale_usd numeric not null,
  whale_price numeric not null,
  executable_price numeric not null,
  slippage_pct numeric not null,
  liquidity_within_3pct_usd numeric not null,
  is_fresh_wallet boolean not null default false,
  markets_traded integer,
  uma_status text not null default 'CLEAR',
  rules_risk_score integer,
  rules_summary text,
  trade_timestamp timestamptz not null,
  created_at timestamptz not null default now(),
  unique (tenant_id, transaction_hash)
);

create index if not exists idx_whale_alerts_tenant_created
  on public.whale_alerts (tenant_id, created_at desc);

alter table public.tenants enable row level security;
alter table public.whale_alerts enable row level security;

create policy "public_read_demo_tenants"
  on public.tenants
  for select
  to anon, authenticated
  using (is_public_demo = true);

create policy "public_read_demo_alerts"
  on public.whale_alerts
  for select
  to anon, authenticated
  using (
    exists (
      select 1 from public.tenants t
      where t.id = whale_alerts.tenant_id
        and t.is_public_demo = true
    )
  );

insert into public.tenants (slug, name, min_whale_usd, is_public_demo)
values ('main', 'PolyShield Radar', 5000, true)
on conflict (slug) do nothing;
