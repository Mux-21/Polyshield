import { createClient, type SupabaseClient } from "@supabase/supabase-js";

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
  is_fresh_wallet: boolean;
  markets_traded: number | null;
  uma_status: string;
  rules_risk_score: number | null;
  rules_summary: string | null;
  trade_timestamp: string;
  created_at: string;
}

export function getPublicSupabaseClient(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      "Variables NEXT_PUBLIC_SUPABASE_URL ou NEXT_PUBLIC_SUPABASE_ANON_KEY manquantes dans .env.local."
    );
  }

  return createClient(url, anonKey, { auth: { persistSession: false } });
}
