"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  Droplets,
  ExternalLink,
  Flame,
  RefreshCw,
  Search,
  ShieldCheck,
  Zap,
} from "lucide-react";
import type { Tenant, WhaleAlert } from "@/lib/supabase-public";
import { RulesAuditBadge } from "@/components/RulesAuditBadge";

type FilterMode = "ALL" | "FRESH" | "UMA";

const usdFmt = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  maximumFractionDigits: 0,
});

function fmtCents(price: number): string {
  return `${(Number(price) * 100).toFixed(1)}¢`;
}

function fmtDate(iso: string): string {
  const parts = new Intl.DateTimeFormat("fr-BE", {
    timeZone: "Europe/Brussels",
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "00";
  return `${get("day")}/${get("month")} ${get("hour")}:${get("minute")}`;
}

export function AlertFeed({ tenant, alerts }: { tenant: Tenant; alerts: WhaleAlert[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [filter, setFilter] = useState<FilterMode>("ALL");
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return alerts.filter((a) => {
      if (filter === "FRESH" && !a.is_fresh_wallet) return false;
      if (filter === "UMA" && a.uma_status === "CLEAR") return false;
      if (q && !a.market_title.toLowerCase().includes(q) && !a.wallet_label.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [alerts, filter, query]);

  const totalVol = alerts.reduce((sum, a) => sum + Number(a.whale_usd), 0);
  const freshCount = alerts.filter((a) => a.is_fresh_wallet).length;
  const avgSlip = alerts.length
    ? (alerts.reduce((sum, a) => sum + Number(a.slippage_pct), 0) / alerts.length).toFixed(2)
    : "0.00";

  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      <header className="mb-6 flex flex-col gap-4 border-b border-zinc-800 pb-6 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            {tenant.logo_url || tenant.slug === "main" ? (
              <img src={tenant.logo_url ?? "/logo.png"} alt={tenant.name} className="h-8 w-8 shrink-0 object-contain" />
            ) : (
              <span className="h-3 w-3 rounded-full" style={{ backgroundColor: tenant.brand_color }} />
            )}
            <h1 className="text-2xl font-bold tracking-tight text-white">{tenant.name}</h1>
            <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-400">
              LIVE • VERIFIED
            </span>
          </div>
          <p className="mt-1 text-sm text-zinc-400">
            Seuil actif : {usdFmt.format(tenant.min_whale_usd)} • Anti-Hedge, Slippage CLOB &amp; Radar UMA vérifiés
          </p>
        </div>

        <button
          type="button"
          onClick={() => startTransition(() => router.refresh())}
          disabled={isPending}
          className="inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-100 hover:bg-zinc-800 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${isPending ? "animate-spin" : ""}`} />
          {isPending ? "Actualisation..." : "Actualiser"}
        </button>
      </header>

      <section className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-xs text-zinc-400">Signaux validés</p>
          <p className="mt-1 text-2xl font-bold text-white">{alerts.length}</p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-xs text-zinc-400">Volume filtré</p>
          <p className="mt-1 text-2xl font-bold text-white">{usdFmt.format(totalVol)}</p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-xs text-zinc-400">Fresh Wallets</p>
          <p className="mt-1 text-2xl font-bold text-amber-400">{freshCount}</p>
        </div>
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/60 p-4">
          <p className="text-xs text-zinc-400">Slippage moyen</p>
          <p className="mt-1 text-2xl font-bold text-emerald-400">{avgSlip}%</p>
        </div>
      </section>

      <section className="mb-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-zinc-500" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrer par marché ou wallet..."
            aria-label="Filtrer par marché ou wallet"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-900 py-2 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
          />
        </div>
        <div className="flex gap-2">
          {(["ALL", "FRESH", "UMA"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              onClick={() => setFilter(mode)}
              className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${
                filter === mode
                  ? "bg-emerald-500 text-zinc-950"
                  : "border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800"
              }`}
            >
              {mode === "ALL" ? "Tous" : mode === "FRESH" ? "Fresh Wallets" : "Alertes UMA"}
            </button>
          ))}
        </div>
      </section>

      {filtered.length === 0 ? (
        <div className="rounded-xl border border-dashed border-zinc-800 bg-zinc-900/30 p-10 text-center">
          <p className="text-sm font-medium text-zinc-300">Aucun signal ne correspond à ce filtre.</p>
          <p className="mt-1 text-xs text-zinc-500">
            Lance ton scanner pour alimenter le flux en temps réel.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {filtered.map((a) => {
            const marketUrl = a.market_slug
              ? `https://polymarket.com/event/${encodeURIComponent(a.market_slug)}`
              : "https://polymarket.com";
            const walletUrl = `https://polymarket.com/profile/${encodeURIComponent(a.proxy_wallet)}`;

            return (
              <article
                key={a.id}
                className="rounded-xl border border-zinc-800 bg-zinc-900/70 p-4 transition hover:border-zinc-700"
              >
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-bold ${
                          a.side === "BUY"
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-rose-500/15 text-rose-400"
                        }`}
                      >
                        {a.side} {a.outcome}
                      </span>
                      <span className="inline-flex items-center gap-1 rounded bg-zinc-800 px-2 py-0.5 text-xs text-emerald-300">
                        <ShieldCheck className="h-3.5 w-3.5" /> Anti-Hedge OK
                      </span>
                      {a.is_fresh_wallet && (
                        <span className="inline-flex items-center gap-1 rounded bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-300">
                          <Flame className="h-3.5 w-3.5" /> Fresh Wallet ({a.markets_traded ?? "?"})
                        </span>
                      )}
                      {a.uma_status !== "CLEAR" && (
                        <span className="inline-flex items-center gap-1 rounded bg-rose-500/15 px-2 py-0.5 text-xs font-medium text-rose-300">
                          <AlertTriangle className="h-3.5 w-3.5" /> {a.uma_status}
                        </span>
                      )}
                    </div>
                    <h2 className="text-base font-semibold text-white">{a.market_title}</h2>
                  </div>

                  <div className="text-left sm:text-right">
                    <p className="text-xl font-bold text-white">{usdFmt.format(a.whale_usd)}</p>
                    <p className="text-xs text-zinc-500">{fmtDate(a.trade_timestamp)}</p>
                  </div>
                </div>

                <div className="mt-4 grid grid-cols-1 gap-2 border-t border-zinc-800/80 pt-3 text-xs text-zinc-300 sm:grid-cols-3">
                  <div className="flex items-center gap-1.5">
                    <Zap className="h-3.5 w-3.5 text-emerald-400" />
                    <span>
                      Whale <b>{fmtCents(a.whale_price)}</b> → Real <b>{fmtCents(a.executable_price)}</b> ({a.slippage_pct >= 0 ? "+" : ""}{a.slippage_pct}%)
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Droplets className="h-3.5 w-3.5 text-sky-400" />
                    <span>Liquidity ±3% : <b>{usdFmt.format(a.liquidity_within_3pct_usd)}</b></span>
                  </div>
                  <div className="flex items-center justify-between gap-2 sm:justify-end">
                    <a href={walletUrl} target="_blank" rel="noreferrer" className="text-zinc-400 underline hover:text-white">
                      {a.wallet_label}
                    </a>
                    <a
                      href={marketUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 font-semibold text-emerald-400 hover:underline"
                    >
                      Polymarket <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </div>
                <RulesAuditBadge
                  alertId={a.id}
                  initialScore={a.rules_risk_score}
                  initialSummary={a.rules_summary}
                />
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
