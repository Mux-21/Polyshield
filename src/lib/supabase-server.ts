import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export function getServerSupabaseClient(): SupabaseClient {
  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceKey) {
    throw new Error(
      "Variables SUPABASE_URL ou SUPABASE_SERVICE_ROLE_KEY manquantes."
    );
  }

  return createClient(url, serviceKey, { auth: { persistSession: false } });
}
