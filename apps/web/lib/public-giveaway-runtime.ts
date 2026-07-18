import {
  openPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "@lucky-mastodon/db";

import {
  createMemoryOAuthAttemptStore,
  createMemoryPendingGrantStore,
} from "@/app/[locale]/create/[token]/create-flow";
import { createMastodonOAuthClient } from "@/lib/mastodon-oauth-client";

const globalRuntime = globalThis as typeof globalThis & {
  luckyMastodonWebRuntime?: ReturnType<typeof createRuntime>;
};

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function createRuntime() {
  const appOrigin = new URL(requiredEnvironment("APP_ORIGIN")).origin;
  const mastodonOrigin = new URL(requiredEnvironment("MASTODON_ORIGIN")).origin;
  const connection = openPublicGiveawayDatabase(
    requiredEnvironment("DATABASE_URL"),
  );

  return {
    appOrigin,
    mastodonOrigin,
    credentialEncryptionKey: requiredEnvironment("CREDENTIAL_ENCRYPTION_KEY"),
    repository: new PublicGiveawayRepository(connection.database),
    attempts: createMemoryOAuthAttemptStore(),
    pendingGrants: createMemoryPendingGrantStore(),
    oauthClient: createMastodonOAuthClient({
      origin: mastodonOrigin,
      clientId: requiredEnvironment("MASTODON_CLIENT_ID"),
      clientSecret: requiredEnvironment("MASTODON_CLIENT_SECRET"),
      redirectUri: new URL("/api/auth/mastodon/callback", appOrigin).toString(),
    }),
  };
}

export function getPublicGiveawayWebRuntime() {
  globalRuntime.luckyMastodonWebRuntime ??= createRuntime();
  return globalRuntime.luckyMastodonWebRuntime;
}
