import { AlertFeed } from "@/components/AlertFeed";
import { getServerSupabaseClient } from "@/lib/supabase-server";
import type { Tenant, WhaleAlert } from "@/lib/supabase-public";

export const dynamic = "force-dynamic";

type TenantRow = Tenant & { is_active: boolean };

export default async function TenantDashboardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  try {
    const supabase = getServerSupabaseClient();

    const { data: tenant, error: tenantError } = await supabase
      .from("tenants")
      .select(
        "id, slug, name, brand_color, logo_url, min_whale_usd, is_public_demo, is_active"
      )
      .eq("slug", slug)
      .maybeSingle<TenantRow>();

    if (tenantError) throw new Error(tenantError.message);

    if (!tenant) {
      return (
        <main className="mx-auto max-w-xl px-4 py-20 text-center">
          <h1 className="text-xl font-bold text-white">Workspace not found</h1>
          <p className="mt-2 text-sm text-zinc-400">
            The radar &ldquo;{slug}&rdquo; does not exist or has not been activated yet.
          </p>
        </main>
      );
    }

    if (!tenant.is_active) {
      return (
        <main className="mx-auto flex min-h-screen max-w-lg flex-col items-center justify-center px-4 text-center">
          <div className="w-full rounded-2xl border border-rose-500/30 bg-zinc-900/80 p-8">
            <span className="inline-block rounded-full bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-400">
              ACCESS PAUSED
            </span>
            <h1 className="mt-4 text-xl font-bold text-white">{tenant.name}</h1>
            <p className="mt-2 text-sm text-zinc-400">
              This workspace subscription has expired. Contact the administrator
              to reactivate the radar and live Telegram/Discord alerts immediately.
            </p>
          </div>
        </main>
      );
    }

    const { data: alerts, error: alertsError } = await supabase
      .from("whale_alerts")
      .select("*")
      .eq("tenant_id", tenant.id)
      .order("trade_timestamp", { ascending: false })
      .limit(50)
      .returns<WhaleAlert[]>();

    if (alertsError) throw new Error(alertsError.message);

    return <AlertFeed tenant={tenant} alerts={alerts ?? []} />;
  } catch (err) {
    console.error("[TenantDashboardPage] Database error:", err);
    return (
      <main className="mx-auto max-w-xl px-4 py-20 text-center">
        <h1 className="text-xl font-bold text-rose-400">
          Temporarily unavailable
        </h1>
        <p className="mt-2 text-sm text-zinc-400">
          Unable to load the live feed right now. Please refresh in a few seconds.
        </p>
      </main>
    );
  }
}
