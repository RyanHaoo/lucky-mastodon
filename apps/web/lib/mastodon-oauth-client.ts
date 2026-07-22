import {
  createRemoteMastodonClient,
  REMOTE_MASTODON_REQUIRED_SCOPES,
  type RemoteMastodonClient,
} from "@lucky-mastodon/mastodon";

import type { MastodonOAuthClient } from "@/app/[locale]/create/[token]/create-flow";

interface MastodonOAuthClientOptions {
  origin: string;
  apiOrigin?: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch?: typeof fetch;
}

export function createMastodonOAuthClient(
  options: MastodonOAuthClientOptions,
): MastodonOAuthClient {
  const request = options.fetch ?? fetch;
  const origin = new URL(options.origin).origin;
  const apiOrigin = new URL(options.apiOrigin ?? origin).origin;

  return {
    origin,
    requiredScopes: [
      "read:accounts",
      "read:statuses",
      "read:favourites",
      "read:blocks",
    ],
    createAuthorizationUrl(input) {
      const url = new URL("/oauth/authorize", origin);
      url.search = new URLSearchParams({
        client_id: options.clientId,
        redirect_uri: options.redirectUri,
        response_type: "code",
        scope: input.scopes.join(" "),
        state: input.state,
        code_challenge: input.codeChallenge,
        code_challenge_method: input.codeChallengeMethod,
      }).toString();
      return url.toString();
    },

    async exchangeCode(input) {
      const response = await request(new URL("/oauth/token", apiOrigin), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: input.code,
          client_id: options.clientId,
          client_secret: options.clientSecret,
          redirect_uri: options.redirectUri,
          code_verifier: input.codeVerifier,
        }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!response.ok) throw new Error("OAuth token exchange failed");
      const body = (await response.json()) as {
        access_token?: unknown;
        scope?: unknown;
      };
      if (typeof body.access_token !== "string" || !body.access_token) {
        throw new Error("OAuth response omitted the access token");
      }
      return {
        accessToken: body.access_token,
        scopes: typeof body.scope === "string" ? body.scope.split(/\s+/) : [],
      };
    },

    async verifyCredentials(accessToken) {
      const response = await request(
        new URL("/api/v1/accounts/verify_credentials", apiOrigin),
        {
          headers: { authorization: `Bearer ${accessToken}` },
          signal: AbortSignal.timeout(10_000),
        },
      );
      if (!response.ok) throw new Error("Credential verification failed");
      const body = (await response.json()) as { id?: unknown; uri?: unknown };
      if (typeof body.id !== "string" || !body.id) {
        throw new Error("Credential response omitted the account identity");
      }
      return {
        id: body.id,
        canonicalActorUri: typeof body.uri === "string" ? body.uri : null,
      };
    },

    async resolveStatus(accessToken, binding) {
      const headers = { authorization: `Bearer ${accessToken}` };
      let value: unknown;
      if (
        binding.sourceMastodonStatusId &&
        !binding.canonicalStatusUri &&
        !binding.statusUrl
      ) {
        const response = await request(
          new URL(
            `/api/v1/statuses/${encodeURIComponent(binding.sourceMastodonStatusId)}`,
            apiOrigin,
          ),
          { headers, signal: AbortSignal.timeout(10_000) },
        );
        if (!response.ok) throw new Error("Target status revalidation failed");
        value = await response.json();
      } else {
        const url = new URL("/api/v2/search", apiOrigin);
        url.search = new URLSearchParams({
          q: binding.canonicalStatusUri ?? binding.statusUrl,
          type: "statuses",
          resolve: "true",
          limit: "1",
        }).toString();
        const response = await request(url, {
          headers,
          signal: AbortSignal.timeout(10_000),
        });
        if (!response.ok) throw new Error("Target status resolution failed");
        const search = (await response.json()) as { statuses?: unknown };
        if (!Array.isArray(search.statuses) || search.statuses.length !== 1) {
          throw new Error("Target status resolution was not exact");
        }
        [value] = search.statuses;
      }
      const status = value as {
        id?: unknown;
        uri?: unknown;
        url?: unknown;
        visibility?: unknown;
        account?: { id?: unknown; uri?: unknown };
      };
      const account = status.account;
      if (
        typeof status.id !== "string" ||
        account?.id !== binding.sourceMastodonAccountId ||
        status.visibility !== binding.visibility ||
        (binding.canonicalStatusUri &&
          typeof status.uri === "string" &&
          status.uri !== binding.canonicalStatusUri) ||
        (binding.canonicalActorUri &&
          typeof account.uri === "string" &&
          account.uri !== binding.canonicalActorUri) ||
        (!binding.canonicalStatusUri && status.url !== binding.statusUrl)
      ) {
        throw new Error("Target status identity mismatch");
      }
      return {
        sourceMastodonStatusId: status.id,
        sourceMastodonAccountId: binding.sourceMastodonAccountId,
        canonicalStatusUri: typeof status.uri === "string" ? status.uri : null,
        canonicalActorUri: typeof account.uri === "string" ? account.uri : null,
      };
    },

    async revoke(accessToken) {
      await request(new URL("/oauth/revoke", apiOrigin), {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          client_id: options.clientId,
          client_secret: options.clientSecret,
          token: accessToken,
        }),
        signal: AbortSignal.timeout(10_000),
      });
    },
  };
}

interface RemoteMastodonOAuthClientOptions {
  readonly origin: string;
  readonly clientId: string;
  readonly clientSecret: string;
  readonly redirectUri: string;
  readonly fetch?: Parameters<typeof createRemoteMastodonClient>[0]["fetch"];
}

export async function createRemoteBoundMastodonOAuthClient(
  options: RemoteMastodonOAuthClientOptions,
): Promise<MastodonOAuthClient> {
  const remote = createRemoteMastodonClient({
    origin: options.origin,
    fetch: options.fetch,
  });
  const metadata = await remote.discoverOAuthMetadata();
  return remoteOAuthClient(remote, metadata.authorizationEndpoint, options);
}

function remoteOAuthClient(
  remote: RemoteMastodonClient,
  authorizationEndpoint: string,
  options: RemoteMastodonOAuthClientOptions,
): MastodonOAuthClient {
  return {
    origin: new URL(options.origin).origin,
    requiredScopes: REMOTE_MASTODON_REQUIRED_SCOPES,
    createAuthorizationUrl(input) {
      return remote.buildAuthorizationUrl({
        authorizationEndpoint,
        callbackUri: options.redirectUri,
        clientId: options.clientId,
        state: input.state,
        codeChallenge: input.codeChallenge,
      });
    },
    async exchangeCode(input) {
      const token = await remote.exchangeAuthorizationCode({
        code: input.code,
        codeVerifier: input.codeVerifier,
        callbackUri: options.redirectUri,
        clientId: options.clientId,
        clientSecret: options.clientSecret,
      });
      return { accessToken: token.accessToken, scopes: token.grantedScopes };
    },
    async verifyCredentials(accessToken, canonicalActorUri) {
      const account = await remote.verifyCredentials(accessToken, {
        canonicalActorUri,
      });
      return {
        id: account.mastodonAccountId,
        canonicalActorUri: account.canonicalActorUri,
      };
    },
    async resolveStatus(accessToken, binding) {
      const authoritativeBinding = {
        canonicalStatusUri: binding.canonicalStatusUri,
        statusUrl: binding.statusUrl,
        mastodonStatusId: binding.sourceMastodonStatusId,
        canonicalActorUri: binding.canonicalActorUri,
        homeMastodonAccountId: binding.sourceMastodonAccountId,
        visibility: binding.visibility,
      };
      const status = await remote.resolveAuthoritativeStatus(
        accessToken,
        authoritativeBinding,
      );
      return {
        sourceMastodonStatusId: status.mastodonStatusId,
        sourceMastodonAccountId: status.author.mastodonAccountId,
        canonicalStatusUri: status.uri,
        canonicalActorUri: status.author.canonicalActorUri,
      };
    },
    async readStatus(accessToken, binding) {
      await remote.readAuthoritativeStatus(
        accessToken,
        binding.homeMastodonStatusId,
        {
          canonicalStatusUri: binding.canonicalStatusUri,
          canonicalActorUri: binding.canonicalActorUri,
          homeMastodonAccountId: binding.homeMastodonAccountId,
          visibility: binding.visibility,
        },
      );
    },
    revoke(accessToken) {
      return remote.revokeToken({
        accessToken,
        clientId: options.clientId,
        clientSecret: options.clientSecret,
      });
    },
  };
}
