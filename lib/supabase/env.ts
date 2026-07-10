function getRequiredEnv(name: string) {
  const value = process.env[name];

  if (!value) {
    throw new Error(`缺少 ${name}；请检查 .env.local。`);
  }

  return value;
}

export function getSupabasePublicEnv() {
  return {
    publishableKey: getRequiredEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"),
    url: getRequiredEnv("NEXT_PUBLIC_SUPABASE_URL"),
  };
}

export { getRequiredEnv };
