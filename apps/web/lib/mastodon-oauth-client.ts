import {
  createRemoteMastodonClient,
  MASTODON_EVENT_BASE_SCOPES,
  MASTODON_EVENT_RESOLUTION_SCOPES,
  type RemoteMastodonClient,
} from "@lucky-mastodon/mastodon";

import type { MastodonOAuthClient } from "@/app/[locale]/create/[token]/create-flow";

interface MastodonOAuthClientOptions {
  origin: string;
  apiOrigin?: string;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  fetch?: Parameters<typeof createRemoteMastodonClient>[0]["fetch"];
}

export function createMastodonOAuthClient(
  options: MastodonOAuthClientOptions,
): MastodonOAuthClient {
  const origin = new URL(options.origin).origin;
  const apiOrigin = new URL(options.apiOrigin ?? origin).origin;
  const remote = createRemoteMastodonClient({
    origin,
    trustedApiOrigin: apiOrigin,
    fetch: options.fetch,
  });
  return remoteOAuthClient(remote, new URL("/oauth/authorize", origin).href, {
    ...options,
    origin,
  });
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
    requiredScopes: MASTODON_EVENT_BASE_SCOPES,
    statusResolutionScopes: MASTODON_EVENT_RESOLUTION_SCOPES,
    createAuthorizationUrl(input) {
      return remote.buildAuthorizationUrl({
        authorizationEndpoint,
        callbackUri: options.redirectUri,
        clientId: options.clientId,
        state: input.state,
        codeChallenge: input.codeChallenge,
        scopes: input.scopes,
      });
    },
    async exchangeCode(input) {
      const token = await remote.exchangeAuthorizationCode({
        code: input.code,
        codeVerifier: input.codeVerifier,
        callbackUri: options.redirectUri,
        clientId: options.clientId,
        clientSecret: options.clientSecret,
        requiredScopes: input.requiredScopes,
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
        mastodonAccountId: binding.sourceMastodonAccountId,
        visibility: binding.visibility,
      };
      const status = binding.sourceMastodonStatusId
        ? await remote.readAuthoritativeStatus(
            accessToken,
            binding.sourceMastodonStatusId,
            authoritativeBinding,
          )
        : await remote.resolveAuthoritativeStatus(
            accessToken,
            authoritativeBinding,
          );
      return {
        sourceMastodonStatusId: status.mastodonStatusId,
        sourceMastodonAccountId: status.author.mastodonAccountId,
        canonicalStatusUri: status.uri,
        canonicalActorUri: status.author.canonicalActorUri,
        acct: status.author.acct,
        url: status.author.url,
        mentions: status.mentions.map((mention) => ({
          mastodonAccountId: mention.mastodonAccountId,
          acct: mention.acct,
          url: mention.url,
        })),
      };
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
