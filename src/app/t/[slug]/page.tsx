import { AlertFeed } from "@/components/AlertFeed";
import { getPublicSupabaseClient, type Tenant, type WhaleAlert } from "@/lib/supabase-public";

export const dynamic = "force-dynamic";

export default async function TenantDashboardPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;

  try {
    const supabase = getPublicSupabaseClient();

    const { data: tenant, error: tenantError } = await supabase
      .from("tenants")
      .select("id, slug, name, brand_color, logo_url, min_whale_usd, is_public_demo")
      .eq("slug", slug)
      .maybeSingle<Tenant>();

    if (tenantError) {
      throw new Error(tenantError.message);
    }

    if (!tenant) {
      return (
        <main className="mx-auto max-w-xl px-4 py-20 text-center">
          <h1 className="text-xl font-bold text-white">Espace introuvable</h1>
          <p className="mt-2 text-sm text-zinc-400">
            Le radar « {slug} » n&apos;existe pas ou n&apos;est pas encore activé.
          </p>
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

    if (alertsError) {
      throw new Error(alertsError.message);
    }

    return <AlertFeed tenant={tenant} alerts={alerts ?? []} />;
  } catch (err) {
    const msg = err instanceof Error ? err.message : "Erreur inconnue";
    return (
      <main className="mx-auto max-w-xl px-4 py-20 text-center">
        <h1 className="text-xl font-bold text-rose-400">Erreur de connexion Supabase</h1>
        <p className="mt-2 text-sm text-zinc-400">{msg}</p>
      </main>
    );
  }
}
