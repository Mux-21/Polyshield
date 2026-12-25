import type { SupabaseClient } from "@supabase/supabase-js";
import { escapeHtml, sendTelegramMessage } from "../src/lib/telegram";

interface BillableTenant {
  id: string;
  slug: string;
  name: string;
  admin_telegram_id: string | null;
  monthly_price_usd: number;
  subscription_expires_at: string;
  grace_days: number;
  last_reminder_stage: string | null;
}

async function safeSendDm(
  botToken: string,
  chatId: string | null,
  text: string
): Promise<boolean> {
  if (!chatId) return false;
  try {
    await sendTelegramMessage(botToken, chatId, text);
    return true;
  } catch (err) {
    console.error(`  ⚠️ Telegram DM failed (${chatId}):`, err);
    return false;
  }
}

async function notifyClientOrFallbackOwner(params: {
  botToken: string;
  ownerChatId: string;
  tenant: BillableTenant;
  stageLabel: string;
  clientText: string;
}): Promise<void> {
  const sent = await safeSendDm(
    params.botToken,
    params.tenant.admin_telegram_id,
    params.clientText
  );

  if (!sent) {
    const safeName = escapeHtml(params.tenant.name);
    await safeSendDm(
      params.botToken,
      params.ownerChatId,
      `⚠️ <b>Billing DM failed (${params.stageLabel}):</b> unable to message admin of <b>${safeName}</b> (<code>/t/${escapeHtml(params.tenant.slug)}</code>). They likely did not press /start on the bot or admin_telegram_id is missing.`
    );
  }
}

export async function checkTenantSubscriptions(
  supabase: SupabaseClient,
  botToken: string,
  ownerChatId: string,
  polygonWallet: string
): Promise<void> {
  const { data: tenants, error } = await supabase
    .from("tenants")
    .select(
      "id, slug, name, admin_telegram_id, monthly_price_usd, subscription_expires_at, grace_days, last_reminder_stage"
    )
    .eq("is_active", true)
    .not("subscription_expires_at", "is", null)
    .returns<BillableTenant[]>();

  if (error || !tenants || tenants.length === 0) return;

  const now = Date.now();
  const walletLine = `💳 <b>USDC Address (Polygon):</b> <code>${escapeHtml(polygonWallet)}</code>`;

  for (const t of tenants) {
    const expiresMs = new Date(t.subscription_expires_at).getTime();
    if (Number.isNaN(expiresMs)) continue;

    const daysLeft = (expiresMs - now) / (1000 * 60 * 60 * 24);
    const grace = Number(t.grace_days ?? 5);
    const price = Number(t.monthly_price_usd ?? 99);
    const stage = t.last_reminder_stage;
    const safeName = escapeHtml(t.name);

    if (daysLeft <= -grace) {
      await supabase
        .from("tenants")
        .update({ is_active: false, last_reminder_stage: "suspended" })
        .eq("id", t.id);

      await notifyClientOrFallbackOwner({
        botToken,
        ownerChatId,
        tenant: t,
        stageLabel: "suspended",
        clientText: `⛔ <b>${safeName} — Access Suspended</b>\n\nYour ${grace}-day grace period has ended. Telegram/Discord alerts and your dashboard are now paused.\n\nTo reactivate immediately, send <b>${price} USDC (Polygon)</b>:\n${walletLine}\nThen reply with your transaction hash (tx_hash).`,
      });
      await safeSendDm(
        botToken,
        ownerChatId,
        `⛔ <b>Auto-suspended tenant:</b> ${safeName} (<code>/t/${escapeHtml(t.slug)}</code>) after ${grace}d grace period.`
      );
      console.log(`  ⛔ Tenant auto-suspended: ${t.slug}`);
      continue;
    }

    if (daysLeft <= -(grace - 1) && stage !== "d+4" && stage !== "suspended") {
      await notifyClientOrFallbackOwner({
        botToken,
        ownerChatId,
        tenant: t,
        stageLabel: "d+4",
        clientText: `🚨 <b>${safeName} — Final Reminder Before Pause</b>\n\nYour radar will pause automatically <b>tomorrow</b>. Send <b>${price} USDC (Polygon)</b> to keep your VIP feed running without interruption:\n${walletLine}`,
      });
      await supabase
        .from("tenants")
        .update({ last_reminder_stage: "d+4" })
        .eq("id", t.id);
      continue;
    }

    if (daysLeft <= 0 && !["d+1", "d+4", "suspended"].includes(stage ?? "")) {
      await notifyClientOrFallbackOwner({
        botToken,
        ownerChatId,
        tenant: t,
        stageLabel: "d+1",
        clientText: `⚠️ <b>${safeName} — Subscription Expired</b>\n\nYour feed remains live for a <b>${grace}-day grace period</b> so your members are not interrupted.\nRenewal: <b>${price} USDC (Polygon)</b>\n${walletLine}`,
      });
      await supabase
        .from("tenants")
        .update({ last_reminder_stage: "d+1" })
        .eq("id", t.id);
      continue;
    }

    if (daysLeft <= 3 && daysLeft > 0 && !stage) {
      await notifyClientOrFallbackOwner({
        botToken,
        ownerChatId,
        tenant: t,
        stageLabel: "d-3",
        clientText: `🔔 <b>${safeName} — Renewal in 3 Days</b>\n\nTo extend your white-label radar for 30 days, send <b>${price} USDC (Polygon)</b>:\n${walletLine}\nThen reply with your tx_hash for instant activation.`,
      });
      await supabase
        .from("tenants")
        .update({ last_reminder_stage: "d-3" })
        .eq("id", t.id);
    }
  }
}
