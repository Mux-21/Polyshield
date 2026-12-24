"use client";

import { useState } from "react";
import { Loader2, ShieldAlert, Sparkles } from "lucide-react";

interface RulesAuditBadgeProps {
  alertId: string;
  initialScore: number | null;
  initialSummary: string | null;
}

export function RulesAuditBadge({
  alertId,
  initialScore,
  initialSummary,
}: RulesAuditBadgeProps) {
  const [score, setScore] = useState<number | null>(initialScore);
  const [summary, setSummary] = useState<string | null>(initialSummary);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function runAudit() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/audit-rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ alertId }),
      });
      const data = (await res.json()) as {
        rules_risk_score?: number;
        rules_summary?: string;
        error?: string;
      };
      if (!res.ok || typeof data.rules_risk_score !== "number" || !data.rules_summary) {
        throw new Error(data.error ?? "Impossible d'auditer ce marché.");
      }
      setScore(data.rules_risk_score);
      setSummary(data.rules_summary);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Erreur réseau.");
    } finally {
      setLoading(false);
    }
  }

  if (score !== null && summary) {
    const tone =
      score <= 30
        ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-300"
        : score <= 65
          ? "border-amber-500/30 bg-amber-500/10 text-amber-300"
          : "border-rose-500/30 bg-rose-500/10 text-rose-300";

    const label =
      score <= 30 ? "Règles propres" : score <= 65 ? "Vigilance règles" : "Risque piège UMA";

    return (
      <div className={`mt-3 rounded-lg border px-3 py-2 text-xs ${tone}`}>
        <div className="flex items-center justify-between gap-2 font-semibold">
          <span className="inline-flex items-center gap-1.5">
            <ShieldAlert className="h-3.5 w-3.5" />
            Bouclier IA • {label}
          </span>
          <span>{score}/100</span>
        </div>
        <p className="mt-1 text-zinc-200">{summary}</p>
      </div>
    );
  }

  return (
    <div className="mt-3 flex flex-wrap items-center gap-2">
      <button
        type="button"
        onClick={runAudit}
        disabled={loading}
        className="inline-flex items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-800/80 px-3 py-1.5 text-xs font-medium text-zinc-100 transition hover:border-emerald-500/50 hover:bg-zinc-800 disabled:opacity-50"
      >
        {loading ? (
          <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
        ) : (
          <Sparkles className="h-3.5 w-3.5 text-emerald-400" />
        )}
        {loading ? "Audit des règles UMA..." : "Auditer les règles (IA)"}
      </button>
      {error && <span className="text-xs text-rose-400">{error}</span>}
    </div>
  );
}
