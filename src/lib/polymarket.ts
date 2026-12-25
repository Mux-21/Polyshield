import { z } from "zod";

const DATA_API_BASE = "https://data-api.polymarket.com/v2";
const CLOB_API_BASE = "https://clob.polymarket.com";

const TradeSchema = z
  .object({
    proxy_wallet: z.string().min(1),
    condition_id: z.string().min(1),
    token_id: z.string().min(1),
    side: z.enum(["BUY", "SELL"]),
    size: z.coerce.number(),
    price: z.coerce.number(),
    timestamp: z.coerce.number(),
    title: z.string().nullable().optional(),
    slug: z.string().nullable().optional(),
    event_slug: z.string().nullable().optional(),
    outcome: z.string().nullable().optional(),
    name: z.string().nullable().optional(),
    pseudonym: z.string().nullable().optional(),
    transaction_hash: z.string().min(1),
  })
  .passthrough();

const TradesResponseSchema = z.object({ data: z.array(TradeSchema) });

const PositionSchema = z
  .object({
    condition_id: z.string().optional(),
    token_id: z.string().optional(),
    outcome: z.string().nullable().optional(),
    current_size: z.coerce.number().nullable().optional(),
    size: z.coerce.number().nullable().optional(),
    current_value: z.coerce.number().nullable().optional(),
    cur_price: z.coerce.number().nullable().optional(),
    avg_price: z.coerce.number().nullable().optional(),
    mergeable: z.boolean().nullable().optional(),
  })
  .passthrough();

const PositionsResponseSchema = z.object({ data: z.array(PositionSchema) });

const OrderLevelSchema = z.object({
  price: z.coerce.number(),
  size: z.coerce.number(),
});

const OrderBookSchema = z
  .object({
    bids: z.array(OrderLevelSchema).default([]),
    asks: z.array(OrderLevelSchema).default([]),
  })
  .passthrough();

export type PolymarketTrade = z.infer<typeof TradeSchema>;

export interface HedgeCheckResult {
  isHedged: boolean;
  verified: boolean;
  totalMarketExposureUsd: number | null;
  reason: string | null;
}

export interface FreshWalletResult {
  isFresh: boolean;
  marketsTraded: number | null;
}

export interface UmaStatusResult {
  hasAlert: boolean;
  statusLabel: "CLEAR" | "PROPOSED_UMA" | "EXTENDED_REVIEW" | "DISPUTED_UMA";
}

export interface ExecutionCheckResult {
  executablePrice: number;
  slippagePct: number;
  liquidityWithin3PctUsd: number;
  isCopyable: boolean;
  reason: string | null;
}

async function fetchJson(url: string, timeoutMs = 10_000): Promise<unknown> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      headers: { Accept: "application/json", "User-Agent": "PolyShieldRadar/1.1" },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchRecentTrades(limit = 200): Promise<PolymarketTrade[]> {
  const url = `${DATA_API_BASE}/trades?limit=${limit}&taker_only=true`;
  const parsed = TradesResponseSchema.safeParse(await fetchJson(url));
  if (!parsed.success) {
    throw new Error(`Unexpected /v2/trades payload: ${parsed.error.message}`);
  }
  return parsed.data.data;
}

export async function checkWalletHedge(
  wallet: string,
  conditionId: string
): Promise<HedgeCheckResult> {
  try {
    const url = `${DATA_API_BASE}/positions?user=${encodeURIComponent(wallet)}&condition=${encodeURIComponent(conditionId)}&status=OPEN&limit=50`;
    const parsed = PositionsResponseSchema.safeParse(await fetchJson(url));
    if (!parsed.success) {
      return {
        isHedged: false,
        verified: false,
        totalMarketExposureUsd: null,
        reason: "Unparseable positions response",
      };
    }

    const active = parsed.data.data.filter((p) => (p.current_size ?? p.size ?? 0) > 1);
    const totalExposure = active.reduce((sum, p) => {
      if (typeof p.current_value === "number" && Number.isFinite(p.current_value) && p.current_value > 0) {
        return sum + p.current_value;
      }
      const shares = p.current_size ?? p.size ?? 0;
      const unitPrice = p.cur_price ?? p.avg_price ?? 0;
      return sum + shares * unitPrice;
    }, 0);

    const roundedExposure = totalExposure > 0 ? Math.round(totalExposure) : null;

    if (active.some((p) => p.mergeable === true)) {
      return {
        isHedged: true,
        verified: true,
        totalMarketExposureUsd: roundedExposure,
        reason: "Position flagged mergeable (YES+NO)",
      };
    }

    const distinct = new Set(active.map((p) => p.token_id ?? p.outcome ?? "unknown"));
    if (distinct.size >= 2) {
      return {
        isHedged: true,
        verified: true,
        totalMarketExposureUsd: roundedExposure,
        reason: "Wallet holds multiple opposing outcomes",
      };
    }

    return {
      isHedged: false,
      verified: true,
      totalMarketExposureUsd: roundedExposure,
      reason: null,
    };
  } catch (err) {
    console.warn(`[checkWalletHedge] Unable to verify ${wallet}:`, err);
    return {
      isHedged: false,
      verified: false,
      totalMarketExposureUsd: null,
      reason: "Positions API unavailable",
    };
  }
}

export async function checkOrderbookExecution(
  tokenId: string,
  side: "BUY" | "SELL",
  whalePrice: number,
  targetUsd: number,
  maxSlippagePct: number
): Promise<ExecutionCheckResult> {
  const fail = (reason: string, liq = 0, exec = whalePrice, slip = 99): ExecutionCheckResult => ({
    executablePrice: exec,
    slippagePct: slip,
    liquidityWithin3PctUsd: liq,
    isCopyable: false,
    reason,
  });

  try {
    const url = `${CLOB_API_BASE}/book?token_id=${encodeURIComponent(tokenId)}`;
    const parsed = OrderBookSchema.safeParse(await fetchJson(url));
    if (!parsed.success) return fail("Unreadable orderbook");

    const levels =
      side === "BUY"
        ? [...parsed.data.asks].sort((a, b) => a.price - b.price)
        : [...parsed.data.bids].sort((a, b) => b.price - a.price);
    if (levels.length === 0) return fail("Empty orderbook");

    const limitPrice = side === "BUY" ? whalePrice * 1.03 : whalePrice * 0.97;
    let liq3Pct = 0;
    for (const lvl of levels) {
      if (side === "BUY" ? lvl.price <= limitPrice : lvl.price >= limitPrice) {
        liq3Pct += lvl.price * lvl.size;
      }
    }

    let remaining = targetUsd;
    let shares = 0;
    let spent = 0;
    for (const lvl of levels) {
      if (remaining <= 0) break;
      const take = Math.min(remaining, lvl.price * lvl.size);
      spent += take;
      shares += take / lvl.price;
      remaining -= take;
    }

    if (shares === 0 || remaining > targetUsd * 0.5) {
      return fail(`Insufficient liquidity to fill $${targetUsd}`, liq3Pct);
    }

    const execPrice = spent / shares;
    const rawSlip =
      side === "BUY"
        ? ((execPrice - whalePrice) / whalePrice) * 100
        : ((whalePrice - execPrice) / whalePrice) * 100;
    const slipPct = Number(rawSlip.toFixed(2));

    if (slipPct > maxSlippagePct) {
      return fail(`Slippage too high (+${slipPct}%)`, liq3Pct, execPrice, slipPct);
    }

    return {
      executablePrice: execPrice,
      slippagePct: slipPct,
      liquidityWithin3PctUsd: liq3Pct,
      isCopyable: true,
      reason: null,
    };
  } catch (err) {
    console.warn(`[checkOrderbookExecution] CLOB error ${tokenId}:`, err);
    return fail("CLOB orderbook unavailable (404 or timeout)");
  }
}

export async function checkFreshWallet(wallet: string): Promise<FreshWalletResult> {
  try {
    const url = `${DATA_API_BASE}/user-stats?user=${encodeURIComponent(wallet)}`;
    const raw = (await fetchJson(url)) as Record<string, unknown>;
    const payload =
      raw && typeof raw === "object" && "data" in raw && raw.data && typeof raw.data === "object"
        ? (raw.data as Record<string, unknown>)
        : raw;

    const rawCount = payload.markets_traded ?? payload.marketsTraded ?? payload.total_markets ?? null;
    const marketsTraded =
      typeof rawCount === "number"
        ? rawCount
        : typeof rawCount === "string" && !Number.isNaN(Number(rawCount))
        ? Number(rawCount)
        : null;

    return { isFresh: marketsTraded !== null && marketsTraded <= 5, marketsTraded };
  } catch {
    return { isFresh: false, marketsTraded: null };
  }
}

export async function checkUmaResolutionStatus(conditionId: string): Promise<UmaStatusResult> {
  try {
    const url = `${DATA_API_BASE}/resolutions?condition=${encodeURIComponent(conditionId)}`;
    const raw = (await fetchJson(url)) as Record<string, unknown>;
    const items = Array.isArray(raw?.data) ? raw.data : [];
    if (items.length === 0) return { hasAlert: false, statusLabel: "CLEAR" };

    const item = items[0] as Record<string, unknown>;
    const status = String(item.status ?? "").toLowerCase();
    const wasDisputed = item.was_disputed === true;
    const extendedReview = item.extended_review === true;

    if (wasDisputed || status === "disputed") {
      return { hasAlert: true, statusLabel: "DISPUTED_UMA" };
    }
    if (extendedReview) {
      return { hasAlert: true, statusLabel: "EXTENDED_REVIEW" };
    }
    if (status === "proposed" || status === "reproposed") {
      return { hasAlert: true, statusLabel: "PROPOSED_UMA" };
    }
    return { hasAlert: false, statusLabel: "CLEAR" };
  } catch (err) {
    console.warn(`[checkUmaResolutionStatus] Fallback CLEAR on ${conditionId}:`, err);
    return { hasAlert: false, statusLabel: "CLEAR" };
  }
}
