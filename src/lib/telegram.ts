export interface AlertDeliveryPayload {
  tenantName: string;
  dashboardUrl: string;
  marketTitle: string;
  marketSlug: string;
  outcome: string;
  side: "BUY" | "SELL";
  walletAddress: string;
  walletLabel: string;
  whaleUsd: number;
  walletMarketExposureUsd: number | null;
  whalePrice: number;
  executablePrice: number;
  targetCopyUsd: number;
  slippagePct: number;
  liquidityWithin3PctUsd: number;
  isFreshWallet: boolean;
  marketsTraded: number | null;
  umaStatus: string;
  rulesRiskScore: number | null;
  rulesSummary: string | null;
}

export function escapeHtml(text: string): string {
  return text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function formatCents(price: number): string {
  return `${(price * 100).toFixed(1)}¢`;
}

function formatUsd(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(amount);
}

function formatCompactTarget(amount: number): string {
  return amount >= 1000 && amount % 1000 === 0
    ? `$${amount / 1000}k`
    : formatUsd(amount);
}

export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  htmlText: string
): Promise<void> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const response = await fetch(
      `https://api.telegram.org/bot${botToken}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text: htmlText,
          parse_mode: "HTML",
          disable_web_page_preview: true,
        }),
        signal: controller.signal,
      }
    );

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Telegram HTTP ${response.status}: ${body}`);
    }
  } finally {
    clearTimeout(timer);
  }
}

export async function sendTelegramAlert(
  botToken: string,
  chatId: string,
  alert: AlertDeliveryPayload
): Promise<void> {
  const badges: string[] = [];
  if (alert.side === "SELL") {
    badges.push("📤 <b>EXIT / TAKE PROFIT</b>");
  }
  if (alert.isFreshWallet) {
    badges.push(
      `🔥 <b>FRESH WALLET</b> (${alert.marketsTraded ?? "?"} markets traded)`
    );
  }
  if (alert.umaStatus === "DISPUTED_UMA") {
    badges.push("🚨 <b>ACTIVE UMA DISPUTE</b>");
  } else if (alert.umaStatus === "EXTENDED_REVIEW") {
    badges.push("🔎 <b>UMA EXTENDED REVIEW</b>");
  } else if (alert.umaStatus === "PROPOSED_UMA") {
    badges.push("⏱️ <b>UMA RESOLUTION PROPOSED</b>");
  }

  const marketUrl = alert.marketSlug
    ? `https://polymarket.com/event/${encodeURIComponent(alert.marketSlug)}`
    : "https://polymarket.com";

  const walletUrl = `https://polymarket.com/profile/${encodeURIComponent(
    alert.walletAddress
  )}`;

  const exposureLine =
    alert.walletMarketExposureUsd && alert.walletMarketExposureUsd > alert.whaleUsd
      ? `💼 <b>Total Whale Exposure:</b> ${formatUsd(alert.walletMarketExposureUsd)}`
      : null;

  const aiLines: string[] = [];
  if (alert.rulesRiskScore !== null && alert.rulesSummary) {
    const dot =
      alert.rulesRiskScore <= 30 ? "🟢" : alert.rulesRiskScore <= 65 ? "🟠" : "🔴";
    const status =
      alert.rulesRiskScore <= 30
        ? "Clean Rules"
        : alert.rulesRiskScore <= 65
          ? "Watch Rules"
          : "High UMA Risk";
    aiLines.push(
      "",
      `🤖 <b>AI UMA Shield:</b> ${dot} <b>${alert.rulesRiskScore}/100</b> (${status})`,
      `<i>${escapeHtml(alert.rulesSummary)}</i>`
    );
  }

  const lines = [
    `🐋 <b>${escapeHtml(alert.tenantName)} — VERIFIED WHALE SIGNAL</b>`,
    ...(badges.length > 0 ? ["", ...badges] : []),
    "",
    `📌 <b>Market:</b> ${escapeHtml(alert.marketTitle)}`,
    `🎯 <b>Trade:</b> ${alert.side} <b>${escapeHtml(alert.outcome)}</b> — <b>${formatUsd(alert.whaleUsd)}</b>`,
    ...(exposureLine ? [exposureLine] : []),
    "",
    `💰 <b>Whale Price:</b> ${formatCents(alert.whalePrice)}`,
    `⚡ <b>Real Executable (${formatCompactTarget(alert.targetCopyUsd)}):</b> ${formatCents(alert.executablePrice)} (${alert.slippagePct >= 0 ? "+" : ""}${alert.slippagePct}% slippage)`,
    `💧 <b>Orderbook Depth (±3%):</b> ${formatUsd(alert.liquidityWithin3PctUsd)}`,
    `🛡️ <b>Anti-Hedge:</b> Verified (directional bet)`,
    `👤 <b>Wallet:</b> <a href="${walletUrl}">${escapeHtml(alert.walletLabel)}</a>`,
    ...aiLines,
    "",
    `🔗 <a href="${marketUrl}">Open on Polymarket</a>  •  📊 <a href="${escapeHtml(alert.dashboardUrl)}">Live Radar</a>`,
  ];

  await sendTelegramMessage(botToken, chatId, lines.join("\n"));
}
