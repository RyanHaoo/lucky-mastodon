import { describe, expect, it, vi } from "vitest";
import {
  createMastodonOAuthClient,
  createRemoteBoundMastodonOAuthClient,
} from "./mastodon-oauth-client";

describe("Mastodon OAuth transport", () => {
  it("keeps browser authorization canonical while using internal API transport", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          access_token: "organizer-token",
          scope:
            "read:accounts read:blocks read:favourites read:search read:statuses",
        }),
      )
      .mockResolvedValueOnce(Response.json({ domain: "social.example" }))
      .mockResolvedValueOnce(
        Response.json({
          id: "account-1",
          uri: "https://social.example/users/organizer",
          username: "organizer",
          acct: "organizer",
        }),
      );
    const client = createMastodonOAuthClient({
      origin: "https://social.example",
      apiOrigin: "http://mastodon.internal:4000",
      clientId: "client-1",
      clientSecret: "secret-1",
      redirectUri: "https://app.example/api/auth/mastodon/callback",
      fetch: request,
    });

    expect(
      client.createAuthorizationUrl({
        scopes: client.requiredScopes,
        state: "state-1",
        codeChallenge: "challenge-1",
        codeChallengeMethod: "S256",
      }),
    ).toMatch(/^https:\/\/social\.example\/oauth\/authorize\?/);

    await expect(
      client.exchangeCode({
        code: "code-1",
        codeVerifier: "verifier-1",
        requiredScopes: client.requiredScopes,
      }),
    ).resolves.toMatchObject({ accessToken: "organizer-token" });
    await expect(client.verifyCredentials("organizer-token")).resolves.toEqual({
      id: "account-1",
      canonicalActorUri: "https://social.example/users/organizer",
    });

    expect(String(request.mock.calls[0]?.[0])).toBe(
      "http://mastodon.internal:4000/oauth/token",
    );
    expect(String(request.mock.calls[1]?.[0])).toBe(
      "http://mastodon.internal:4000/api/v2/instance",
    );
    expect(String(request.mock.calls[2]?.[0])).toBe(
      "http://mastodon.internal:4000/api/v1/accounts/verify_credentials",
    );
  });

  it("prefers a bound numeric representation over status search", async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (url.pathname === "/api/v2/instance") {
        return Response.json({ domain: "social.example" });
      }
      if (url.pathname === "/api/v1/statuses/status-source") {
        return Response.json({
          id: "status-source",
          uri: "https://social.example/users/organizer/statuses/1",
          url: "https://social.example/@organizer/1",
          visibility: "public",
          created_at: "2026-07-18T00:00:00.000Z",
          spoiler_text: "",
          content: "Giveaway",
          account: {
            id: "account-source",
            uri: "https://social.example/users/organizer",
            username: "organizer",
            acct: "organizer",
            url: "https://social.example/@organizer",
          },
          mentions: [],
        });
      }
      return new Response(null, { status: 404 });
    });
    const client = createMastodonOAuthClient({
      origin: "https://social.example",
      clientId: "client-1",
      clientSecret: "secret-1",
      redirectUri: "https://app.example/api/auth/mastodon/callback",
      fetch: request,
    });

    await expect(
      client.resolveStatus("token-1", {
        canonicalStatusUri: "https://social.example/users/organizer/statuses/1",
        statusUrl: "https://social.example/@organizer/1",
        canonicalActorUri: "https://social.example/users/organizer",
        sourceMastodonStatusId: "status-source",
        sourceMastodonAccountId: "account-source",
        visibility: "public",
      }),
    ).resolves.toMatchObject({ sourceMastodonStatusId: "status-source" });
    expect(
      request.mock.calls.map(
        ([input]) =>
          new URL(input instanceof Request ? input.url : String(input))
            .pathname,
      ),
    ).toEqual(["/api/v2/instance", "/api/v1/statuses/status-source"]);
  });
});

describe("remote Mastodon OAuth transport", () => {
  it("keeps metadata, PKCE, scopes, actor, status, and revocation on the bound origin", async () => {
    const requests: Array<{
      url: URL;
      init: RequestInit | undefined;
      body: string;
    }> = [];
    const remoteFetch = vi.fn(async function (
      this: unknown,
      input: string | URL | Request,
      init?: RequestInit,
    ) {
      const url = new URL(input instanceof Request ? input.url : String(input));
      requests.push({
        url,
        init,
        body:
          input instanceof Request
            ? await input.clone().text()
            : String(init?.body ?? ""),
      });
      if (url.pathname === "/.well-known/oauth-authorization-server") {
        return Response.json({
          issuer: "https://remote.example/",
          authorization_endpoint: "https://remote.example/oauth/authorize",
          token_endpoint: "https://remote.example/oauth/token",
          revocation_endpoint: "https://remote.example/oauth/revoke",
          app_registration_endpoint: "https://remote.example/api/v1/apps",
          grant_types_supported: ["authorization_code"],
          code_challenge_methods_supported: ["S256"],
          scopes_supported: [
            "read:accounts",
            "read:blocks",
            "read:favourites",
            "read:search",
            "read:statuses",
          ],
        });
      }
      if (url.pathname === "/oauth/token") {
        return Response.json({
          access_token: "remote-user-token",
          scope:
            "read:accounts read:blocks read:favourites read:search read:statuses",
        });
      }
      if (url.pathname === "/api/v2/instance") {
        return Response.json({ domain: "remote.example" });
      }
      if (url.pathname === "/api/v1/accounts/verify_credentials") {
        return Response.json({
          id: "home-account-1",
          uri: "https://remote.example/users/organizer",
          username: "organizer",
          acct: "organizer",
          display_name: "Organizer",
          url: "https://remote.example/@organizer",
        });
      }
      if (url.pathname === "/api/v2/search") {
        return Response.json({
          statuses: [
            {
              id: "home-status-1",
              uri: "https://remote.example/users/organizer/statuses/1",
              url: "https://remote.example/@organizer/1",
              visibility: "public",
              created_at: "2026-07-18T00:00:00.000Z",
              spoiler_text: "",
              content: "Giveaway",
              account: {
                id: "home-account-1",
                uri: "https://remote.example/users/organizer",
                username: "organizer",
                acct: "organizer",
                display_name: "Organizer",
                url: "https://remote.example/@organizer",
              },
              mentions: [],
            },
          ],
        });
      }
      if (url.pathname === "/oauth/revoke") {
        return new Response(null, { status: 200 });
      }
      return new Response(null, { status: 404 });
    });
    const client = await createRemoteBoundMastodonOAuthClient({
      origin: "https://remote.example",
      clientId: "remote-client",
      clientSecret: "remote-secret",
      redirectUri: "https://app.example/api/auth/mastodon/callback",
      fetch: remoteFetch,
    });

    const authorizationUrl = new URL(
      client.createAuthorizationUrl({
        state: "state-1",
        codeChallenge: "challenge-1",
        codeChallengeMethod: "S256",
        scopes: client.statusResolutionScopes,
      }),
    );
    expect(authorizationUrl.origin).toBe("https://remote.example");
    expect(authorizationUrl.searchParams.get("code_challenge")).toBe(
      "challenge-1",
    );
    expect(
      authorizationUrl.searchParams.get("scope")?.split(" ").sort(),
    ).toEqual([
      "read:accounts",
      "read:blocks",
      "read:favourites",
      "read:search",
      "read:statuses",
    ]);
    await expect(
      client.exchangeCode({
        code: "code-1",
        codeVerifier: "verifier-1",
        requiredScopes: client.statusResolutionScopes,
      }),
    ).resolves.toMatchObject({ accessToken: "remote-user-token" });
    await expect(
      client.verifyCredentials(
        "remote-user-token",
        "https://remote.example/users/organizer",
      ),
    ).resolves.toEqual({
      id: "home-account-1",
      canonicalActorUri: "https://remote.example/users/organizer",
    });
    await expect(
      client.resolveStatus("remote-user-token", {
        canonicalStatusUri: "https://remote.example/users/organizer/statuses/1",
        statusUrl: "https://remote.example/@organizer/1",
        canonicalActorUri: "https://remote.example/users/organizer",
        sourceMastodonAccountId: "home-account-1",
        visibility: "public",
      }),
    ).resolves.toEqual({
      sourceMastodonStatusId: "home-status-1",
      sourceMastodonAccountId: "home-account-1",
      canonicalStatusUri: "https://remote.example/users/organizer/statuses/1",
      canonicalActorUri: "https://remote.example/users/organizer",
      acct: "organizer@remote.example",
      url: "https://remote.example/@organizer",
    });
    await client.revoke("remote-user-token");

    expect(
      requests.every(({ url }) => url.origin === "https://remote.example"),
    ).toBe(true);
    const tokenBody = requests.find(
      ({ url }) => url.pathname === "/oauth/token",
    )?.body;
    expect(tokenBody).toContain("code_verifier=verifier-1");
    const search = requests.find(
      ({ url }) => url.pathname === "/api/v2/search",
    )?.url;
    expect(search?.searchParams.get("q")).toBe(
      "https://remote.example/users/organizer/statuses/1",
    );
  });
});
