import dotenv from "dotenv";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import {
  checkFreshWallet,
  checkOrderbookExecution,
  checkUmaResolutionStatus,
  checkWalletHedge,
  fetchRecentTrades,
} from "../src/lib/polymarket";
import { sendTelegramAlert } from "../src/lib/telegram";

dotenv.config({ path: ".env.local" });

const EnvSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  TELEGRAM_BOT_TOKEN: z.string().min(10),
  TELEGRAM_CHAT_ID: z.string().min(3),
  TENANT_SLUG: z.string().default("main"),
  MIN_WHALE_USD: z.coerce.number().default(5000),
  TARGET_COPY_USD: z.coerce.number().default(2000),
  MAX_SLIPPAGE_PCT: z.coerce.number().default(3.5),
});

const envParsed = EnvSchema.safeParse(process.env);
if (!envParsed.success) {
  console.error("❌ Variables .env.local manquantes ou invalides :");
  console.error(envParsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = envParsed.data;
const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

function shortWallet(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

async function runScanCycle(): Promise<void> {
  const startedAt = new Date().toLocaleTimeString("fr-BE");
  console.log(`\n[${startedAt}] 🔍 Scan Polymarket v2 en cours...`);

  const { data: tenant, error: tenantError } = await supabase
    .from("tenants")
    .select("id, name, min_whale_usd")
    .eq("slug", env.TENANT_SLUG)
    .single();

  if (tenantError || !tenant) {
    throw new Error(`Tenant "${env.TENANT_SLUG}" introuvable dans Supabase.`);
  }

  const minUsd = Math.max(Number(tenant.min_whale_usd), env.MIN_WHALE_USD);
  const trades = await fetchRecentTrades(200);
  console.log(`→ ${trades.length} trades récents récupérés.`);

  const candidates = trades.filter((t) => {
    const usd = t.size * t.price;
    return usd >= minUsd && t.price >= 0.08 && t.price <= 0.92;
  });
  console.log(`→ ${candidates.length} candidats >= ${minUsd}$ hors cotes extrêmes (8¢–92¢).`);

  let sentCount = 0;

  for (const trade of candidates) {
    const usdValue = Math.round(trade.size * trade.price);

    const { data: existing } = await supabase
      .from("whale_alerts")
      .select("id")
      .eq("tenant_id", tenant.id)
      .eq("transaction_hash", trade.transaction_hash)
      .maybeSingle();

    if (existing) continue;

    const [hedge, execution, fresh, uma] = await Promise.all([
      checkWalletHedge(trade.proxy_wallet, trade.condition_id),
      checkOrderbookExecution(
        trade.token_id,
        trade.side,
        trade.price,
        env.TARGET_COPY_USD,
        env.MAX_SLIPPAGE_PCT
      ),
      checkFreshWallet(trade.proxy_wallet),
      checkUmaResolutionStatus(trade.condition_id),
    ]);

    if (hedge.isHedged) {
      console.log(`  ⛔ Rejeté (Hedge) : ${shortWallet(trade.proxy_wallet)} | ${usdValue}$ | ${hedge.reason}`);
      continue;
    }
    if (!execution.isCopyable) {
      console.log(`  ⛔ Rejeté (Slippage) : ${trade.title ?? trade.condition_id} | ${execution.reason}`);
      continue;
    }

    const walletLabel = trade.name || trade.pseudonym || shortWallet(trade.proxy_wallet);
    const marketTitle = trade.title || `Marché ${trade.condition_id.slice(0, 10)}`;
    const marketSlug = trade.event_slug || trade.slug || "";
    const outcome = trade.outcome || "N/A";

    const { error: insertError } = await supabase.from("whale_alerts").insert({
      tenant_id: tenant.id,
      transaction_hash: trade.transaction_hash,
      condition_id: trade.condition_id,
      token_id: trade.token_id,
      market_title: marketTitle,
      market_slug: marketSlug,
      outcome,
      side: trade.side,
      proxy_wallet: trade.proxy_wallet,
      wallet_label: walletLabel,
      whale_usd: usdValue,
      whale_price: trade.price,
      executable_price: Number(execution.executablePrice.toFixed(4)),
      slippage_pct: execution.slippagePct,
      liquidity_within_3pct_usd: Math.round(execution.liquidityWithin3PctUsd),
      is_fresh_wallet: fresh.isFresh,
      markets_traded: fresh.marketsTraded,
      uma_status: uma.statusLabel,
      trade_timestamp: new Date(trade.timestamp * 1000).toISOString(),
    });

    if (insertError) {
      console.error("  ❌ Erreur insertion Supabase :", insertError.message);
      continue;
    }

    await sendTelegramAlert(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID, {
      tenantName: tenant.name,
      marketTitle,
      marketSlug,
      outcome,
      side: trade.side,
      walletAddress: trade.proxy_wallet,
      walletLabel,
      whaleUsd: usdValue,
      whalePrice: trade.price,
      executablePrice: execution.executablePrice,
      slippagePct: execution.slippagePct,
      liquidityWithin3PctUsd: execution.liquidityWithin3PctUsd,
      isFreshWallet: fresh.isFresh,
      marketsTraded: fresh.marketsTraded,
      umaStatus: uma.statusLabel,
    });

    sentCount += 1;
    console.log(`  ✅ ALERTE ENVOYÉE : ${marketTitle} | ${usdValue}$`);
  }

  console.log(`→ Cycle terminé. ${sentCount} alerte(s) envoyée(s).`);
}

async function main(): Promise<void> {
  await runScanCycle();
  if (process.argv.includes("--once")) process.exit(0);
  console.log("♻️ Mode continu : scan toutes les 30s (Ctrl+C pour arrêter).");
  setInterval(() => {
    runScanCycle().catch((err) => console.error("❌ Erreur cycle :", err));
  }, 30_000);
}

main().catch((err) => {
  console.error("❌ Erreur fatale :", err);
  process.exit(1);
});
