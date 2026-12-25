export interface TelegramAlertPayload {
  tenantName: string;
  marketTitle: string;
  marketSlug: string;
  outcome: string;
  side: "BUY" | "SELL";
  walletAddress: string;
  walletLabel: string;
  whaleUsd: number;
  whalePrice: number;
  executablePrice: number;
  slippagePct: number;
  liquidityWithin3PctUsd: number;
  isFreshWallet: boolean;
  marketsTraded: number | null;
  umaStatus: string;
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

export async function sendTelegramMessage(
  botToken: string,
  chatId: string,
  htmlText: string
): Promise<void> {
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
    }
  );

  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Erreur Telegram HTTP ${response.status}: ${body}`);
  }
}

export async function sendTelegramAlert(
  botToken: string,
  chatId: string,
  alert: TelegramAlertPayload
): Promise<void> {
  const badges: string[] = [];
  if (alert.isFreshWallet) {
    badges.push(
      `🚨 <b>FRESH WALLET</b> (${alert.marketsTraded ?? "?"} marchés)`
    );
  }
  if (alert.umaStatus === "DISPUTED_UMA") {
    badges.push("⚠️ <b>LITIGE UMA EN COURS</b>");
  } else if (alert.umaStatus === "EXTENDED_REVIEW") {
    badges.push("🔎 <b>REVUE UMA PROLONGÉE</b>");
  } else if (alert.umaStatus === "PROPOSED_UMA") {
    badges.push("⏱️ <b>RÉSOLUTION UMA PROPOSÉE</b>");
  }

  const marketUrl = alert.marketSlug
    ? `https://polymarket.com/event/${encodeURIComponent(alert.marketSlug)}`
    : "https://polymarket.com";

  const walletUrl = `https://polymarket.com/profile/${encodeURIComponent(
    alert.walletAddress
  )}`;

  const lines = [
    `🐋 <b>${escapeHtml(alert.tenantName)} — SIGNAL FILTRÉ</b>`,
    ...(badges.length > 0 ? ["", ...badges] : []),
    "",
    `📌 <b>Marché :</b> ${escapeHtml(alert.marketTitle)}`,
    `🎯 <b>Position :</b> ${alert.side} <b>${escapeHtml(alert.outcome)}</b> — <b>${formatUsd(alert.whaleUsd)}</b>`,
    "",
    `💰 <b>Prix Whale :</b> ${formatCents(alert.whalePrice)}`,
    `⚡ <b>Prix réel exécutable (2k$) :</b> ${formatCents(alert.executablePrice)} (slippage ${alert.slippagePct >= 0 ? "+" : ""}${alert.slippagePct}%)`,
    `💧 <b>Liquidité dispo (±3%) :</b> ${formatUsd(alert.liquidityWithin3PctUsd)}`,
    `🛡️ <b>Anti-Hedge :</b> Validé (pari directionnel)`,
    `👤 <b>Wallet :</b> <a href="${walletUrl}">${escapeHtml(alert.walletLabel)}</a>`,
    "",
    `🔗 <a href="${marketUrl}">Ouvrir le marché sur Polymarket</a>`,
  ];

  await sendTelegramMessage(botToken, chatId, lines.join("\n"));
}
