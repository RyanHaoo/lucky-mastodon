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
      const body = (await response.json()) as { id?: unknown };
      if (typeof body.id !== "string" || !body.id) {
        throw new Error("Credential response omitted the account identity");
      }
      return { id: body.id };
    },
  };
}
