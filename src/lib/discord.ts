import type { AlertDeliveryPayload } from "./telegram";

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

export async function sendDiscordAlert(
  webhookUrl: string,
  alert: AlertDeliveryPayload
): Promise<void> {
  const marketUrl = alert.marketSlug
    ? `https://polymarket.com/event/${encodeURIComponent(alert.marketSlug)}`
    : "https://polymarket.com";
  const walletUrl = `https://polymarket.com/profile/${encodeURIComponent(
    alert.walletAddress
  )}`;

  const embedColor =
    alert.umaStatus === "DISPUTED_UMA" || (alert.rulesRiskScore ?? 0) > 65
      ? 0xf43f5e
      : alert.isFreshWallet || (alert.rulesRiskScore ?? 0) > 30
        ? 0xf59e0b
        : alert.side === "BUY"
          ? 0x10b981
          : 0xef4444;

  const fields = [
    {
      name: "Trade",
      value: `**${alert.side} ${alert.outcome}** — **${formatUsd(alert.whaleUsd)}**`,
      inline: true,
    },
    {
      name: "Whale → Real CLOB",
      value: `**${formatCents(alert.whalePrice)}** → **${formatCents(alert.executablePrice)}** (${alert.slippagePct >= 0 ? "+" : ""}${alert.slippagePct}%)`,
      inline: true,
    },
    {
      name: "Depth (±3%)",
      value: `**${formatUsd(alert.liquidityWithin3PctUsd)}**`,
      inline: true,
    },
    {
      name: "Wallet",
      value: `[${alert.walletLabel}](${walletUrl})${alert.isFreshWallet ? ` • 🔥 Fresh (${alert.marketsTraded ?? "?"})` : ""}`,
      inline: true,
    },
    {
      name: "Anti-Hedge",
      value: "Verified (directional)",
      inline: true,
    },
  ];

  if (alert.walletMarketExposureUsd && alert.walletMarketExposureUsd > alert.whaleUsd) {
    fields.push({
      name: "Total Whale Exposure",
      value: `**${formatUsd(alert.walletMarketExposureUsd)}**`,
      inline: true,
    });
  }

  const umaMap: Record<string, string> = {
    DISPUTED_UMA: "🚨 **ACTIVE UMA DISPUTE**",
    EXTENDED_REVIEW: "🔎 **UMA EXTENDED REVIEW**",
    PROPOSED_UMA: "⏱️ **UMA RESOLUTION PROPOSED**",
  };
  if (umaMap[alert.umaStatus]) {
    fields.push({ name: "UMA Status", value: umaMap[alert.umaStatus], inline: true });
  }

  if (alert.rulesRiskScore !== null && alert.rulesSummary) {
    const dot =
      alert.rulesRiskScore <= 30 ? "🟢" : alert.rulesRiskScore <= 65 ? "🟠" : "🔴";
    fields.push({
      name: `AI UMA Shield — ${dot} ${alert.rulesRiskScore}/100`,
      value: alert.rulesSummary.slice(0, 1000),
      inline: false,
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10_000);
  try {
    const res = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        username: alert.tenantName,
        embeds: [
          {
            title: alert.marketTitle.slice(0, 250),
            url: marketUrl,
            color: embedColor,
            fields,
            footer: { text: `${alert.tenantName} • Live Radar: ${alert.dashboardUrl}` },
            timestamp: new Date().toISOString(),
          },
        ],
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const body = await res.text();
      throw new Error(`Discord HTTP ${res.status}: ${body}`);
    }
  } finally {
    clearTimeout(timer);
  }
}
