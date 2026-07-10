import "server-only";

import { createClient } from "@supabase/supabase-js";

import { getRequiredEnv, getSupabasePublicEnv } from "./env";

export function createAdminClient() {
  const { url } = getSupabasePublicEnv();
  const secretKey = getRequiredEnv("SUPABASE_SECRET_KEY");

  return createClient(url, secretKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}
