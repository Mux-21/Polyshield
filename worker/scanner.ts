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
import { checkTenantSubscriptions } from "./billing-guard";

dotenv.config({ path: ".env.local" });

const EnvSchema = z.object({
  SUPABASE_URL: z.string().url(),
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  TELEGRAM_BOT_TOKEN: z.string().min(10),
  TELEGRAM_CHAT_ID: z.string().min(3),
  OWNER_TELEGRAM_CHAT_ID: z.string().optional(),
  POLYGON_WALLET_ADDRESS: z.string().default("A_CONFIGURER_DANS_RAILWAY"),
  TARGET_COPY_USD: z.coerce.number().default(2000),
  MAX_SLIPPAGE_PCT: z.coerce.number().default(3.5),
});

const envParsed = EnvSchema.safeParse(process.env);
if (!envParsed.success) {
  console.error("❌ Variables d'environnement manquantes ou invalides :");
  console.error(envParsed.error.flatten().fieldErrors);
  process.exit(1);
}

const env = envParsed.data;
const ownerChatId = env.OWNER_TELEGRAM_CHAT_ID || env.TELEGRAM_CHAT_ID;
const supabase = createClient(env.SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

interface ActiveTenant {
  id: string;
  slug: string;
  name: string;
  telegram_chat_id: string | null;
  min_whale_usd: number;
}

function shortWallet(address: string): string {
  return `${address.slice(0, 6)}...${address.slice(-4)}`;
}

let isScanning = false;

async function runScanCycle(): Promise<void> {
  if (isScanning) return;
  isScanning = true;

  try {
    const startedAt = new Date().toLocaleTimeString("fr-BE");
    console.log(`\n[${startedAt}] 🔍 Scan Polymarket v2 (multi-clients)...`);

    const { data: tenants, error: tenantError } = await supabase
      .from("tenants")
      .select("id, slug, name, telegram_chat_id, min_whale_usd")
      .eq("is_active", true)
      .returns<ActiveTenant[]>();

    if (tenantError) throw new Error(tenantError.message);
    if (!tenants || tenants.length === 0) {
      console.log("→ Aucun tenant actif.");
      return;
    }

    const globalMinUsd = Math.min(...tenants.map((t) => Number(t.min_whale_usd)));
    const trades = await fetchRecentTrades(200);
    const candidates = trades.filter((trade) => {
      const usdValue = trade.size * trade.price;
      return usdValue >= globalMinUsd && trade.price >= 0.08 && trade.price <= 0.92;
    });

    console.log(
      `→ ${tenants.length} client(s) actif(s) | ${trades.length} trades | ${candidates.length} candidat(s) >= ${globalMinUsd}$`
    );

    let sentCount = 0;

    for (const trade of candidates) {
      const usdValue = Math.round(trade.size * trade.price);
      const eligible = tenants.filter((t) => usdValue >= Number(t.min_whale_usd));
      if (eligible.length === 0) continue;

      const { data: existingRows } = await supabase
        .from("whale_alerts")
        .select("tenant_id")
        .eq("transaction_hash", trade.transaction_hash)
        .in("tenant_id", eligible.map((t) => t.id));

      const alreadySent = new Set((existingRows ?? []).map((r) => r.tenant_id));
      const pendingTenants = eligible.filter((t) => !alreadySent.has(t.id));
      if (pendingTenants.length === 0) continue;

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

      if (hedge.isHedged || !execution.isCopyable) continue;
      const walletLabel =
        trade.name || trade.pseudonym || shortWallet(trade.proxy_wallet);
      const marketTitle =
        trade.title || `Marché ${trade.condition_id.slice(0, 10)}`;
      const marketSlug = trade.event_slug || trade.slug || "";
      const outcome = trade.outcome || "N/A";

      const { data: cachedAudit } = await supabase
        .from("whale_alerts")
        .select("rules_risk_score, rules_summary")
        .eq("condition_id", trade.condition_id)
        .not("rules_risk_score", "is", null)
        .limit(1)
        .maybeSingle<{ rules_risk_score: number; rules_summary: string | null }>();

      for (const tenant of pendingTenants) {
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
          rules_risk_score: cachedAudit?.rules_risk_score ?? null,
          rules_summary: cachedAudit?.rules_summary ?? null,
          trade_timestamp: new Date(trade.timestamp * 1000).toISOString(),
        });

        if (insertError) {
          console.error(`  ❌ Insert (${tenant.slug}) :`, insertError.message);
          continue;
        }

        const chatId =
          tenant.telegram_chat_id ||
          (tenant.slug === "main" ? env.TELEGRAM_CHAT_ID : null);

        if (chatId) {
          try {
            await sendTelegramAlert(env.TELEGRAM_BOT_TOKEN, chatId, {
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
          } catch (tgErr) {
            console.error(`  ⚠️ Erreur Telegram (${tenant.slug}) :`, tgErr);
          }
        }

        sentCount += 1;
        console.log(`  ✅ [${tenant.slug}] ${marketTitle} | ${usdValue}$`);
      }
    }

    console.log(`→ Cycle terminé. ${sentCount} alerte(s) envoyée(s).`);
  } finally {
    isScanning = false;
  }
}

async function main(): Promise<void> {
  const runOnce = process.argv.includes("--once");

  await checkTenantSubscriptions(
    supabase,
    env.TELEGRAM_BOT_TOKEN,
    ownerChatId,
    env.POLYGON_WALLET_ADDRESS
  );
  await runScanCycle();

  if (runOnce) process.exit(0);

  console.log("♻️ Mode 24/7 actif : scan /30s + vérif abonnements /1h.");
  setInterval(() => {
    runScanCycle().catch((err) => console.error("❌ Erreur scan :", err));
  }, 30_000);

  setInterval(() => {
    checkTenantSubscriptions(
      supabase,
      env.TELEGRAM_BOT_TOKEN,
      ownerChatId,
      env.POLYGON_WALLET_ADDRESS
    ).catch((err) => console.error("❌ Erreur billing-guard :", err));
  }, 60 * 60 * 1000);
}

main().catch((err) => {
  console.error("❌ Erreur fatale :", err);
  process.exit(1);
});
