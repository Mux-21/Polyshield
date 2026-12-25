alter table public.tenants
  add column if not exists discord_webhook_url text,
  add column if not exists include_sells boolean not null default false;

alter table public.whale_alerts
  add column if not exists wallet_market_exposure_usd numeric,
  add column if not exists hedge_verified boolean not null default true;

create index if not exists idx_whale_alerts_condition_id
  on public.whale_alerts (condition_id);
