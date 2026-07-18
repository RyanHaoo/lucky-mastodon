import { describe, expect, it, vi } from "vitest";
import { createMastodonOAuthClient } from "./mastodon-oauth-client";

describe("Mastodon OAuth transport", () => {
  it("keeps browser authorization canonical while using internal API transport", async () => {
    const request = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          access_token: "organizer-token",
          scope: "read:accounts read:statuses",
        }),
      )
      .mockResolvedValueOnce(Response.json({ id: "account-1" }));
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
        scopes: ["read:accounts"],
        state: "state-1",
        codeChallenge: "challenge-1",
        codeChallengeMethod: "S256",
      }),
    ).toMatch(/^https:\/\/social\.example\/oauth\/authorize\?/);

    await expect(
      client.exchangeCode({ code: "code-1", codeVerifier: "verifier-1" }),
    ).resolves.toMatchObject({ accessToken: "organizer-token" });
    await expect(client.verifyCredentials("organizer-token")).resolves.toEqual({
      id: "account-1",
    });

    expect(String(request.mock.calls[0]?.[0])).toBe(
      "http://mastodon.internal:4000/oauth/token",
    );
    expect(String(request.mock.calls[1]?.[0])).toBe(
      "http://mastodon.internal:4000/api/v1/accounts/verify_credentials",
    );
  });
});
