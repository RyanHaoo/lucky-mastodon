import {
  loadPublicGiveawayTimeline,
  openPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "@lucky-mastodon/db";
import { parseBlockedMastodonOrigins } from "@lucky-mastodon/mastodon";

import {
  createMemoryOAuthAttemptStore,
  createMemoryPendingGrantStore,
} from "@/app/[locale]/create/[token]/create-flow";
import { createMastodonOAuthClient } from "@/lib/mastodon-oauth-client";
import {
  getModelAssistanceCapability,
  parseModelServiceConfiguration,
} from "./model-service-config";

export type {
  ModelAssistanceCapability,
  ModelConfigurationField,
  ModelServiceConfiguration,
} from "./model-service-config";
export {
  getModelAssistanceCapability,
  parseModelServiceConfiguration,
} from "./model-service-config";

const globalRuntime = globalThis as typeof globalThis & {
  luckyMastodonWebRuntime?: ReturnType<typeof createRuntime>;
  luckyMastodonReadRuntime?: ReturnType<typeof createReadRuntime>;
};

function requiredEnvironment(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
}

function createReadRuntime() {
  const connection = openPublicGiveawayDatabase(
    requiredEnvironment("DATABASE_URL"),
  );
  return {
    connection,
    repository: new PublicGiveawayRepository(connection.database),
    source: {
      findByPublicId: (publicId: string) =>
        loadPublicGiveawayTimeline(connection.database, publicId),
    },
  };
}

function createRuntime() {
  const appOrigin = new URL(requiredEnvironment("APP_ORIGIN")).origin;
  const mastodonOrigin = new URL(requiredEnvironment("MASTODON_ORIGIN")).origin;
  const mastodonApiOrigin = new URL(
    process.env.MASTODON_API_ORIGIN?.trim() || mastodonOrigin,
  ).origin;
  const readRuntime = getPublicGiveawayReadRuntime();
  const modelServiceConfiguration = parseModelServiceConfiguration();

  return {
    appOrigin,
    mastodonOrigin,
    blockedMastodonOrigins: parseBlockedMastodonOrigins(
      process.env.MASTODON_BLOCKED_ORIGINS,
    ),
    credentialEncryptionKey: requiredEnvironment("CREDENTIAL_ENCRYPTION_KEY"),
    repository: readRuntime.repository,
    attempts: createMemoryOAuthAttemptStore(),
    pendingGrants: createMemoryPendingGrantStore(),
    oauthClient: createMastodonOAuthClient({
      origin: mastodonOrigin,
      apiOrigin: mastodonApiOrigin,
      clientId: requiredEnvironment("MASTODON_CLIENT_ID"),
      clientSecret: requiredEnvironment("MASTODON_CLIENT_SECRET"),
      redirectUri: new URL("/api/auth/mastodon/callback", appOrigin).toString(),
    }),
    modelServiceConfiguration,
    modelAssistance: getModelAssistanceCapability(),
  };
}

export function getPublicGiveawayWebRuntime() {
  globalRuntime.luckyMastodonWebRuntime ??= createRuntime();
  return globalRuntime.luckyMastodonWebRuntime;
}

export function getPublicGiveawayReadRuntime() {
  globalRuntime.luckyMastodonReadRuntime ??= createReadRuntime();
  return globalRuntime.luckyMastodonReadRuntime;
}
