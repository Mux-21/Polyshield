export interface Tenant {
  id: string;
  slug: string;
  name: string;
  brand_color: string;
  logo_url: string | null;
  min_whale_usd: number;
  is_public_demo: boolean;
}

export interface WhaleAlert {
  id: string;
  tenant_id: string;
  transaction_hash: string;
  condition_id: string;
  market_title: string;
  market_slug: string;
  outcome: string;
  side: "BUY" | "SELL";
  proxy_wallet: string;
  wallet_label: string;
  whale_usd: number;
  whale_price: number;
  executable_price: number;
  slippage_pct: number;
  liquidity_within_3pct_usd: number;
  wallet_market_exposure_usd?: number | null;
  hedge_verified?: boolean | null;
  is_fresh_wallet: boolean;
  markets_traded: number | null;
  uma_status: string;
  rules_risk_score: number | null;
  rules_summary: string | null;
  trade_timestamp: string;
  created_at: string;
}
