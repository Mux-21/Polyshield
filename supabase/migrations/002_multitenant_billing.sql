alter table public.tenants
  add column if not exists is_active boolean not null default true,
  add column if not exists admin_telegram_id text,
  add column if not exists monthly_price_usd numeric not null default 99,
  add column if not exists subscription_expires_at timestamptz,
  add column if not exists grace_days integer not null default 5,
  add column if not exists last_reminder_stage text;

create index if not exists idx_tenants_active
  on public.tenants (is_active);

alter table public.tenants enable row level security;
alter table public.whale_alerts enable row level security;

drop policy if exists "public_read_demo_tenants" on public.tenants;
drop policy if exists "public_read_demo_alerts" on public.whale_alerts;
drop policy if exists "tenants_select_demo_or_owner" on public.tenants;
drop policy if exists "alerts_select_demo_or_owner" on public.whale_alerts;
