import { NextResponse } from "next/server";
import { z } from "zod";
import { auditMarketRules } from "@/lib/rules-auditor";
import { getServerSupabaseClient } from "@/lib/supabase-server";

const BodySchema = z.object({ alertId: z.string().uuid() });

const WINDOW_MS = 10 * 60 * 1000;
const MAX_PER_IP = 5;
const MAX_GLOBAL = 30;
const ipHits = new Map<string, number[]>();
let globalHits: number[] = [];

function checkRateLimit(ip: string): boolean {
  const now = Date.now();
  globalHits = globalHits.filter((t) => now - t < WINDOW_MS);
  if (globalHits.length >= MAX_GLOBAL) return false;

  const recent = (ipHits.get(ip) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_PER_IP) return false;

  recent.push(now);
  ipHits.set(ip, recent);
  globalHits.push(now);
  return true;
}

export async function POST(req: Request) {
  try {
    const rawBody: unknown = await req.json();
    const parsed = BodySchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid alert ID." }, { status: 400 });
    }

    const sb = getServerSupabaseClient();

    const { data: alert, error: alertErr } = await sb
      .from("whale_alerts")
      .select(
        "id, tenant_id, condition_id, market_title, market_slug, rules_risk_score, rules_summary"
      )
      .eq("id", parsed.data.alertId)
      .maybeSingle();

    if (alertErr || !alert) {
      return NextResponse.json({ error: "Alert not found." }, { status: 404 });
    }

    const { data: tenant } = await sb
      .from("tenants")
      .select("is_active")
      .eq("id", alert.tenant_id)
      .maybeSingle<{ is_active: boolean }>();

    if (!tenant?.is_active) {
      return NextResponse.json(
        { error: "Workspace is paused or inactive." },
        { status: 403 }
      );
    }

    if (alert.rules_risk_score !== null && alert.rules_summary) {
      return NextResponse.json({
        rules_risk_score: alert.rules_risk_score,
        rules_summary: alert.rules_summary,
        cached: true,
      });
    }

    const { data: sharedAudit } = await sb
      .from("whale_alerts")
      .select("rules_risk_score, rules_summary")
      .eq("condition_id", alert.condition_id)
      .not("rules_risk_score", "is", null)
      .not("rules_summary", "is", null)
      .limit(1)
      .maybeSingle<{ rules_risk_score: number; rules_summary: string }>();

    if (sharedAudit) {
      await sb
        .from("whale_alerts")
        .update({
          rules_risk_score: sharedAudit.rules_risk_score,
          rules_summary: sharedAudit.rules_summary,
        })
        .eq("condition_id", alert.condition_id)
        .is("rules_risk_score", null);

      return NextResponse.json({
        rules_risk_score: sharedAudit.rules_risk_score,
        rules_summary: sharedAudit.rules_summary,
        cached: true,
      });
    }

    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      req.headers.get("x-real-ip") ??
      "unknown";

    if (!checkRateLimit(ip)) {
      return NextResponse.json(
        { error: "Too many AI audit requests. Please retry in a few minutes." },
        { status: 429 }
      );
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
      .eq("condition_id", alert.condition_id)
      .is("rules_risk_score", null);

    if (updateErr) {
      return NextResponse.json(
        { error: "Failed to save AI audit result." },
        { status: 500 }
      );
    }

    return NextResponse.json({
      rules_risk_score: audit.score,
      rules_summary: audit.summary,
      cached: false,
    });
  } catch (err) {
    const message =
      err instanceof Error ? err.message : "Internal error during AI audit.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
