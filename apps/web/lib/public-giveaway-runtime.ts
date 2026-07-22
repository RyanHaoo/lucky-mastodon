import {
  type CredentialEnvelope,
  decryptCredential,
  loadPublicGiveawayTimeline,
  openPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "@lucky-mastodon/db";
import {
  createSystemTestRemoteMastodonFetch,
  parseBlockedMastodonOrigins,
} from "@lucky-mastodon/mastodon";

import {
  createMemoryOAuthAttemptStore,
  createMemoryPendingGrantStore,
  type PendingOAuthGrant,
} from "@/app/[locale]/create/[token]/create-flow";
import {
  createMastodonOAuthClient,
  createRemoteBoundMastodonOAuthClient,
} from "@/lib/mastodon-oauth-client";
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
  const blockedMastodonOrigins = parseBlockedMastodonOrigins(
    process.env.MASTODON_BLOCKED_ORIGINS,
  );
  if (blockedMastodonOrigins.has(mastodonOrigin)) {
    throw new Error(
      "MASTODON_ORIGIN must not be blocked by MASTODON_BLOCKED_ORIGINS.",
    );
  }
  const mastodonApiOrigin = new URL(
    process.env.MASTODON_API_ORIGIN?.trim() || mastodonOrigin,
  ).origin;
  const readRuntime = getPublicGiveawayReadRuntime();
  const modelServiceConfiguration = parseModelServiceConfiguration();
  const credentialEncryptionKey = requiredEnvironment(
    "CREDENTIAL_ENCRYPTION_KEY",
  );
  const redirectUri = new URL(
    "/api/auth/mastodon/callback",
    appOrigin,
  ).toString();
  const localOauthClient = createMastodonOAuthClient({
    origin: mastodonOrigin,
    apiOrigin: mastodonApiOrigin,
    clientId: requiredEnvironment("MASTODON_CLIENT_ID"),
    clientSecret: requiredEnvironment("MASTODON_CLIENT_SECRET"),
    redirectUri,
  });
  const systemTestRemoteFetch = createSystemTestRemoteMastodonFetch({
    enabled:
      process.env.MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT_ENABLED === "true",
    appOrigin,
    botOrigin: mastodonOrigin,
    botApiOrigin: mastodonApiOrigin,
    remoteOrigin:
      process.env.MASTODON_SYSTEM_TEST_REMOTE_ORIGIN?.trim() || undefined,
    transportOrigin:
      process.env.MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT_ORIGIN?.trim() ||
      undefined,
  });
  // Transitional renewal resolver. Creation uses only the opaque instance
  // connection resolver below; Gate 3 removes this legacy registration shape.
  const resolveOAuthClient = async (input: {
    origin: string;
    oauthRegistrationId: string | null;
  }) => {
    if (input.oauthRegistrationId === null) {
      if (new URL(input.origin).origin !== mastodonOrigin) {
        throw new Error("OAuth registration binding is invalid");
      }
      return localOauthClient;
    }
    const registration =
      await readRuntime.repository.findRemoteOauthRegistration(
        input.oauthRegistrationId,
      );
    if (
      !registration ||
      registration.status !== "active" ||
      registration.instanceOrigin !== new URL(input.origin).origin ||
      registration.redirectUri !== redirectUri
    ) {
      throw new Error("OAuth registration binding is invalid");
    }
    const clientSecret = decryptCredential(
      JSON.parse(registration.encryptedClientSecret) as CredentialEnvelope,
      credentialEncryptionKey,
    );
    return createRemoteBoundMastodonOAuthClient({
      origin: registration.instanceOrigin,
      clientId: registration.clientId,
      clientSecret,
      redirectUri,
      fetch: systemTestRemoteFetch,
    });
  };
  const resolveInstanceOAuthClient = async (instanceConnectionId: string) => {
    const connection =
      await readRuntime.repository.findMastodonInstanceConnection(
        instanceConnectionId,
      );
    if (
      !connection ||
      connection.status !== "active" ||
      connection.redirectUri !== redirectUri
    ) {
      throw new Error("Mastodon instance connection is unavailable");
    }
    if (connection.credentialSource === "configured") {
      if (
        connection.instanceOrigin !== mastodonOrigin ||
        connection.clientId !== null ||
        connection.encryptedClientSecret !== null
      ) {
        throw new Error("Configured Mastodon connection is invalid");
      }
      return localOauthClient;
    }
    if (!connection.clientId || !connection.encryptedClientSecret) {
      throw new Error("Dynamic Mastodon connection is invalid");
    }
    const clientSecret = decryptCredential(
      JSON.parse(connection.encryptedClientSecret) as CredentialEnvelope,
      credentialEncryptionKey,
    );
    return createRemoteBoundMastodonOAuthClient({
      origin: connection.instanceOrigin,
      clientId: connection.clientId,
      clientSecret,
      redirectUri,
      fetch: systemTestRemoteFetch,
    });
  };

  return {
    appOrigin,
    mastodonOrigin,
    blockedMastodonOrigins,
    credentialEncryptionKey,
    repository: readRuntime.repository,
    attempts: createMemoryOAuthAttemptStore(),
    pendingGrants: createMemoryPendingGrantStore(),
    // Renewal still consumes this configured client until Gate 3.
    oauthClient: localOauthClient,
    resolveOAuthClient,
    resolveInstanceOAuthClient,
    revalidatePendingGrant: async ({
      grant,
      visibility,
    }: {
      grant: PendingOAuthGrant;
      visibility: "public" | "unlisted";
    }) => {
      if (
        !grant.instanceConnectionId ||
        !grant.statusUrl ||
        !grant.sourceMastodonAccountId ||
        !grant.sourceMastodonStatusId
      ) {
        throw new Error("Pending grant binding is incomplete");
      }
      const client = await resolveInstanceOAuthClient(
        grant.instanceConnectionId,
      );
      if (!client.resolveStatus) {
        throw new Error("Status revalidation is unavailable");
      }
      const resolved = await client.resolveStatus(grant.credential, {
        canonicalStatusUri: grant.canonicalStatusUri,
        statusUrl: grant.statusUrl,
        canonicalActorUri: grant.canonicalActorUri,
        sourceMastodonStatusId: grant.sourceMastodonStatusId,
        sourceMastodonAccountId: grant.sourceMastodonAccountId,
        visibility,
      });
      if (
        resolved.sourceMastodonStatusId !== grant.sourceMastodonStatusId ||
        resolved.sourceMastodonAccountId !== grant.sourceMastodonAccountId
      ) {
        throw new Error("Status revalidation changed the bound identity");
      }
    },
    discardPendingGrant: async (grant: PendingOAuthGrant) => {
      if (!grant.instanceConnectionId) return;
      const client = await resolveInstanceOAuthClient(
        grant.instanceConnectionId,
      );
      await client.revoke?.(grant.credential);
    },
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
