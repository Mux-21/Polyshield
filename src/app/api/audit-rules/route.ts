import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";
import { auditMarketRules } from "@/lib/rules-auditor";

const BodySchema = z.object({
  alertId: z.string().uuid(),
});

export async function POST(req: Request) {
  try {
    const rawBody: unknown = await req.json();
    const parsed = BodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Identifiant d'alerte invalide." }, { status: 400 });
    }

    const url = process.env.SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey) {
      return NextResponse.json({ error: "Configuration Supabase serveur incomplète." }, { status: 500 });
    }

    const sb = createClient(url, serviceKey, { auth: { persistSession: false } });

    const { data: alert, error: alertErr } = await sb
      .from("whale_alerts")
      .select("id, tenant_id, condition_id, market_title, market_slug, rules_risk_score, rules_summary")
      .eq("id", parsed.data.alertId)
      .maybeSingle();

    if (alertErr || !alert) {
      return NextResponse.json({ error: "Alerte introuvable." }, { status: 404 });
    }

    const { data: tenant } = await sb
      .from("tenants")
      .select("is_public_demo")
      .eq("id", alert.tenant_id)
      .maybeSingle();

    if (!tenant?.is_public_demo) {
      return NextResponse.json({ error: "Accès non autorisé à ce tenant." }, { status: 403 });
    }

    if (alert.rules_risk_score !== null && alert.rules_summary) {
      return NextResponse.json({
        rules_risk_score: alert.rules_risk_score,
        rules_summary: alert.rules_summary,
        cached: true,
      });
    }

    const audit = await auditMarketRules({
      marketTitle: alert.market_title,
      conditionId: alert.condition_id,
      marketSlug: alert.market_slug,
    });

    const { error: updateErr } = await sb
      .from("whale_alerts")
      .update({
        rules_risk_score: audit.score,
        rules_summary: audit.summary,
      })
      .eq("id", alert.id);

    if (updateErr) {
      return NextResponse.json({ error: updateErr.message }, { status: 500 });
    }

    return NextResponse.json({
      rules_risk_score: audit.score,
      rules_summary: audit.summary,
      cached: false,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Erreur interne lors de l'audit IA.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
