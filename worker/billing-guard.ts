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
): Promise<void> {
  if (!chatId) return;
  try {
    await sendTelegramMessage(botToken, chatId, text);
  } catch (err) {
    console.error(`  ⚠️ Échec DM Telegram (${chatId}) :`, err);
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
  const walletLine = `💳 <b>Adresse USDC (Polygon) :</b> <code>${escapeHtml(polygonWallet)}</code>`;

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

      await safeSendDm(
        botToken,
        t.admin_telegram_id,
        `⛔ <b>${safeName} — Accès suspendu</b>\n\nLa période de grâce de ${grace} jours est écoulée. Le flux Telegram et le dashboard sont mis en pause.\n\nPour réactiver immédiatement, envoie <b>${price} USDC (Polygon)</b> :\n${walletLine}\nPuis réponds avec ton hash de transaction (tx_hash).`
      );
      await safeSendDm(
        botToken,
        ownerChatId,
        `⛔ <b>Coupure auto client :</b> ${safeName} (<code>/t/${escapeHtml(t.slug)}</code>) suspendu après ${grace}j de grâce.`
      );
      console.log(`  ⛔ Tenant suspendu automatiquement : ${t.slug}`);
      continue;
    }

    if (daysLeft <= -(grace - 1) && stage !== "d+4" && stage !== "suspended") {
      await safeSendDm(
        botToken,
        t.admin_telegram_id,
        `🚨 <b>${safeName} — Dernier rappel avant coupure</b>\n\nTon accès sera suspendu automatiquement <b>demain</b>. Envoie <b>${price} USDC (Polygon)</b> pour garder ton flux actif sans coupure :\n${walletLine}`
      );
      await supabase
        .from("tenants")
        .update({ last_reminder_stage: "d+4" })
        .eq("id", t.id);
      continue;
    }

    if (daysLeft <= 0 && !["d+1", "d+4", "suspended"].includes(stage ?? "")) {
      await safeSendDm(
        botToken,
        t.admin_telegram_id,
        `⚠️ <b>${safeName} — Abonnement expiré</b>\n\nTon flux reste actif pendant <b>${grace} jours de grâce</b> pour ne pas gêner tes membres.\nRenouvellement : <b>${price} USDC (Polygon)</b>\n${walletLine}`
      );
      await supabase
        .from("tenants")
        .update({ last_reminder_stage: "d+1" })
        .eq("id", t.id);
      continue;
    }

    if (daysLeft <= 3 && daysLeft > 0 && !stage) {
      await safeSendDm(
        botToken,
        t.admin_telegram_id,
        `🔔 <b>${safeName} — Renouvellement dans 3 jours</b>\n\nPour prolonger ton accès de 30 jours, envoie <b>${price} USDC (Polygon)</b> :\n${walletLine}\nPuis envoie ton tx_hash pour validation.`
      );
      await supabase
        .from("tenants")
        .update({ last_reminder_stage: "d-3" })
        .eq("id", t.id);
    }
  }
}
