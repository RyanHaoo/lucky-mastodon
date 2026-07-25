import type { Fetch } from "@atproto-labs/fetch-node";
import { describe, expect, it, vi } from "vitest";

import {
  createRemoteMastodonClient,
  MASTODON_EVENT_BASE_SCOPES,
  MASTODON_EVENT_RESOLUTION_SCOPES,
  MASTODON_REPLY_CONTEXT_DESCENDANT_LIMIT,
  MASTODON_REPLY_CONTEXT_MAX_BYTES,
  MASTODON_REPLY_CONTEXT_TIMEOUT_MS,
  RemoteMastodonError,
} from "./remote-instance-client.js";

type FetchResponse = Awaited<ReturnType<Fetch>>;
const PlatformResponse = (
  globalThis as unknown as {
    readonly Response: new (
      body?: string,
      init?: {
        readonly headers?: Readonly<Record<string, string>>;
        readonly status?: number;
      },
    ) => FetchResponse;
  }
).Response;
const PlatformUrl = (
  globalThis as unknown as {
    readonly URL: new (
      input: string,
    ) => {
      readonly searchParams: {
        get(name: string): string | null;
      };
    };
  }
).URL;

function json(value: unknown, status = 200, headers = {}) {
  return new PlatformResponse(JSON.stringify(value), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

const origin = "https://organizer.example";
const actorUri = `${origin}/users/organizer`;
const statusUri = `${origin}/users/organizer/statuses/1`;

describe("remote Mastodon client", () => {
  it("uses least-privilege event and resolution scope sets", () => {
    expect(MASTODON_EVENT_BASE_SCOPES).toEqual([
      "read:accounts",
      "read:blocks",
      "read:statuses",
    ]);
    expect(MASTODON_EVENT_RESOLUTION_SCOPES).toEqual([
      "read:accounts",
      "read:blocks",
      "read:search",
      "read:statuses",
    ]);
    expect(MASTODON_EVENT_BASE_SCOPES).not.toContain("read:favourites");
    expect(MASTODON_EVENT_RESOLUTION_SCOPES).not.toContain("read:favourites");
  });

  it("uses a hoster-controlled API transport for the configured connection", async () => {
    const fetch = vi.fn().mockResolvedValue(json({ domain: "social.example" }));
    const client = createRemoteMastodonClient({
      origin: "https://social.example",
      trustedApiOrigin: "http://mastodon.internal:4000",
      fetch,
    });

    await expect(client.loadInstanceDomain()).resolves.toBe("social.example");
    expect(fetch).toHaveBeenCalledWith(
      "http://mastodon.internal:4000/api/v2/instance",
      expect.objectContaining({ method: "GET", redirect: "manual" }),
    );
  });

  it("uses numeric and exact-URL identity on a trusted HTTP connection", async () => {
    const configuredOrigin = "http://127.0.0.1:4100";
    const statusUrl = `${configuredOrigin}/@organizer/1`;
    const account = {
      id: "account-1",
      uri: `${configuredOrigin}/users/organizer`,
      username: "organizer",
      acct: "organizer",
      display_name: "Organizer",
      url: `${configuredOrigin}/@organizer`,
    };
    const fetch = vi.fn(async (input: string) => {
      const pathStart = input.indexOf("/", input.indexOf("//") + 2);
      const pathname = input.slice(pathStart).split("?", 1)[0];
      if (pathname === "/api/v2/instance") {
        return json({ domain: "configured.test" });
      }
      if (pathname === "/api/v1/statuses/status-1") {
        return json({
          id: "status-1",
          uri: `${configuredOrigin}/users/organizer/statuses/1`,
          url: statusUrl,
          created_at: "2026-07-21T00:00:00.000Z",
          visibility: "public",
          spoiler_text: "",
          content: "giveaway",
          account,
        });
      }
      if (pathname === "/api/v1/blocks") {
        return json([account], 200, {
          link: `<${configuredOrigin}/api/v1/blocks?limit=80&max_id=next-1>; rel="next"`,
        });
      }
      return json({}, 404);
    });
    const client = createRemoteMastodonClient({
      origin: configuredOrigin,
      trustedApiOrigin: "http://mastodon.internal:4000",
      fetch: fetch as never,
    });

    await expect(
      client.readAuthoritativeStatus("token-1", "status-1", {
        canonicalStatusUri: null,
        statusUrl,
        mastodonStatusId: "status-1",
        canonicalActorUri: null,
        mastodonAccountId: "account-1",
        visibility: "public",
      }),
    ).resolves.toMatchObject({
      uri: null,
      author: { canonicalActorUri: null, acct: "organizer@configured.test" },
    });
    await expect(client.listBlocks("token-1")).resolves.toMatchObject({
      accounts: [{ canonicalActorUri: null }],
      nextCursor: "next-1",
    });
  });

  it("validates same-origin OAuth metadata, S256, and required scopes", async () => {
    const fetch = vi.fn().mockResolvedValue(
      json({
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        revocation_endpoint: `${origin}/oauth/revoke`,
        app_registration_endpoint: `${origin}/api/v1/apps`,
        grant_types_supported: ["authorization_code"],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: MASTODON_EVENT_RESOLUTION_SCOPES,
      }),
    );
    const client = createRemoteMastodonClient({
      origin,
      fetch,
    });

    await expect(client.discoverOAuthMetadata()).resolves.toMatchObject({
      issuer: origin,
      authorizationEndpoint: `${origin}/oauth/authorize`,
    });
    expect(fetch).toHaveBeenCalledOnce();
    const [request] = fetch.mock.calls[0] ?? [];
    expect(request).toMatchObject({
      url: `${origin}/.well-known/oauth-authorization-server`,
      redirect: "manual",
    });
  });

  it.each([
    ["cross-origin endpoint", { token_endpoint: "https://evil.example/token" }],
    ["missing S256", { code_challenge_methods_supported: ["plain"] }],
    ["missing scope", { scopes_supported: ["read:accounts"] }],
  ])("rejects incompatible metadata: %s", async (_label, override) => {
    const fetch = vi.fn().mockResolvedValue(
      json({
        issuer: origin,
        authorization_endpoint: `${origin}/oauth/authorize`,
        token_endpoint: `${origin}/oauth/token`,
        revocation_endpoint: `${origin}/oauth/revoke`,
        app_registration_endpoint: `${origin}/api/v1/apps`,
        grant_types_supported: ["authorization_code"],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: MASTODON_EVENT_RESOLUTION_SCOPES,
        ...override,
      }),
    );

    await expect(
      createRemoteMastodonClient({ origin, fetch }).discoverOAuthMetadata(),
    ).rejects.toBeInstanceOf(RemoteMastodonError);
  });

  it("registers an application without exposing unvalidated response fields", async () => {
    const fetch = vi.fn().mockResolvedValue(
      json({
        client_id: "client-1",
        client_secret: "secret-1",
        ignored: true,
      }),
    );
    const client = createRemoteMastodonClient({ origin, fetch });

    await expect(
      client.registerApplication({
        callbackUri: "https://app.example/api/auth/mastodon/callback",
        website: "https://app.example",
      }),
    ).resolves.toEqual({ clientId: "client-1", clientSecret: "secret-1" });
  });

  it("verifies configured application scopes and callback without exposing credentials", async () => {
    const fetch = vi.fn().mockResolvedValue(
      json({
        name: "Configured app",
        scopes: [
          ...MASTODON_EVENT_BASE_SCOPES,
          "read:notifications",
          "write:statuses",
        ],
        redirect_uris: ["https://app.example/api/auth/mastodon/callback"],
      }),
    );
    const client = createRemoteMastodonClient({ origin, fetch });

    await expect(
      client.verifyApplicationRegistration("bot-token", {
        callbackUri: "https://app.example/api/auth/mastodon/callback",
        requiredScopes: MASTODON_EVENT_BASE_SCOPES,
      }),
    ).resolves.toBeUndefined();
    const [request] = fetch.mock.calls[0] ?? [];
    expect(request).toMatchObject({
      url: `${origin}/api/v1/apps/verify_credentials`,
    });
    expect(request?.headers.get("authorization")).toBe("Bearer bot-token");
  });

  it.each([
    [
      "missing required scope",
      {
        scopes: MASTODON_EVENT_BASE_SCOPES.filter(
          (scope) => scope !== "read:blocks",
        ),
        redirect_uris: ["https://app.example/api/auth/mastodon/callback"],
      },
    ],
    [
      "callback mismatch",
      {
        scopes: MASTODON_EVENT_BASE_SCOPES,
        redirect_uris: ["https://different.example/callback"],
      },
    ],
  ])("rejects an invalid configured application: %s", async (_label, body) => {
    const client = createRemoteMastodonClient({
      origin,
      fetch: vi.fn().mockResolvedValue(json(body)),
    });

    await expect(
      client.verifyApplicationRegistration("bot-token", {
        callbackUri: "https://app.example/api/auth/mastodon/callback",
        requiredScopes: MASTODON_EVENT_BASE_SCOPES,
      }),
    ).rejects.toMatchObject({
      code: "remote_oauth_application_invalid",
    });
  });

  it("builds authorization URLs from the exact requested scope set", () => {
    const client = createRemoteMastodonClient({
      origin,
      fetch: vi.fn() as never,
    });

    const direct = new PlatformUrl(
      client.buildAuthorizationUrl({
        authorizationEndpoint: `${origin}/oauth/authorize`,
        callbackUri: "https://app.example/api/auth/mastodon/callback",
        clientId: "client-1",
        state: "state-1",
        codeChallenge: "challenge-1",
        scopes: MASTODON_EVENT_BASE_SCOPES,
      }),
    );
    const resolving = new PlatformUrl(
      client.buildAuthorizationUrl({
        authorizationEndpoint: `${origin}/oauth/authorize`,
        callbackUri: "https://app.example/api/auth/mastodon/callback",
        clientId: "client-1",
        state: "state-2",
        codeChallenge: "challenge-2",
        scopes: MASTODON_EVENT_RESOLUTION_SCOPES,
      }),
    );

    expect(direct.searchParams.get("scope")?.split(" ")).toEqual(
      MASTODON_EVENT_BASE_SCOPES,
    );
    expect(resolving.searchParams.get("scope")?.split(" ")).toEqual(
      MASTODON_EVENT_RESOLUTION_SCOPES,
    );
  });

  it("rejects partial event scope sets", () => {
    const client = createRemoteMastodonClient({
      origin,
      fetch: vi.fn() as never,
    });

    expect(() =>
      client.buildAuthorizationUrl({
        authorizationEndpoint: `${origin}/oauth/authorize`,
        callbackUri: "https://app.example/api/auth/mastodon/callback",
        clientId: "client-1",
        state: "state-1",
        codeChallenge: "challenge-1",
        scopes: ["read:statuses"],
      }),
    ).toThrow(
      expect.objectContaining({
        code: "remote_oauth_application_invalid",
      }),
    );
  });

  it("exchanges a PKCE code and requires every granted scope", async () => {
    const fetch = vi.fn().mockResolvedValue(
      json({
        access_token: "token-1",
        token_type: "Bearer",
        scope: MASTODON_EVENT_RESOLUTION_SCOPES.join(" "),
      }),
    );
    const client = createRemoteMastodonClient({ origin, fetch });

    await expect(
      client.exchangeAuthorizationCode({
        code: "code-1",
        codeVerifier: "verifier-1",
        callbackUri: "https://app.example/api/auth/mastodon/callback",
        clientId: "client-1",
        clientSecret: "secret-1",
        requiredScopes: MASTODON_EVENT_RESOLUTION_SCOPES,
      }),
    ).resolves.toEqual({
      accessToken: "token-1",
      grantedScopes: MASTODON_EVENT_RESOLUTION_SCOPES,
    });
  });

  it("accepts a legacy token that grants unrelated read:favourites", async () => {
    const fetch = vi.fn().mockResolvedValue(
      json({
        access_token: "legacy-token",
        token_type: "Bearer",
        scope: `${MASTODON_EVENT_BASE_SCOPES.join(" ")} read:favourites`,
      }),
    );
    const client = createRemoteMastodonClient({ origin, fetch });

    await expect(
      client.exchangeAuthorizationCode({
        code: "code-1",
        codeVerifier: "verifier-1",
        callbackUri: "https://app.example/api/auth/mastodon/callback",
        clientId: "client-1",
        clientSecret: "secret-1",
        requiredScopes: MASTODON_EVENT_BASE_SCOPES,
      }),
    ).resolves.toMatchObject({
      grantedScopes: expect.arrayContaining([
        ...MASTODON_EVENT_BASE_SCOPES,
        "read:favourites",
      ]),
    });
  });

  it("verifies the exact actor and resolves the exact authoritative status", async () => {
    const account = {
      id: "account-1",
      uri: actorUri,
      username: "organizer",
      acct: "organizer",
      url: `${origin}/@organizer`,
    };
    const status = {
      id: "status-1",
      uri: statusUri,
      created_at: "2026-07-21T00:00:00.000Z",
      visibility: "public",
      spoiler_text: "",
      content: "giveaway",
      account,
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ domain: "identity.example" }))
      .mockResolvedValueOnce(json(account))
      .mockResolvedValueOnce(json({ statuses: [status] }));
    const client = createRemoteMastodonClient({ origin, fetch });

    await expect(
      client.verifyCredentials("token-1", {
        canonicalActorUri: actorUri,
        mastodonAccountId: "account-1",
      }),
    ).resolves.toMatchObject({
      mastodonAccountId: "account-1",
      canonicalActorUri: actorUri,
      acct: "organizer@identity.example",
    });
    await expect(
      client.resolveAuthoritativeStatus("token-1", {
        canonicalStatusUri: statusUri,
        canonicalActorUri: actorUri,
        mastodonAccountId: "account-1",
        visibility: "public",
      }),
    ).resolves.toMatchObject({ mastodonStatusId: "status-1", uri: statusUri });
  });

  it("uses exact URL and source IDs when canonical URIs are unavailable", async () => {
    const statusUrl = `${origin}/@organizer/1`;
    const account = {
      id: "account-1",
      username: "organizer",
      acct: "organizer",
      url: `${origin}/@organizer`,
    };
    const status = {
      id: "status-1",
      url: statusUrl,
      created_at: "2026-07-21T00:00:00.000Z",
      visibility: "public",
      spoiler_text: "",
      content: "giveaway",
      account,
    };
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ domain: "identity.example" }))
      .mockResolvedValueOnce(json(account))
      .mockResolvedValueOnce(json({ statuses: [status] }));
    const client = createRemoteMastodonClient({ origin, fetch });

    await expect(
      client.verifyCredentials("token-1", {
        mastodonAccountId: "account-1",
      }),
    ).resolves.toMatchObject({
      mastodonAccountId: "account-1",
      canonicalActorUri: null,
    });
    await expect(
      client.resolveAuthoritativeStatus("token-1", {
        statusUrl,
        mastodonStatusId: "status-1",
        mastodonAccountId: "account-1",
        visibility: "public",
      }),
    ).resolves.toMatchObject({
      mastodonStatusId: "status-1",
      uri: null,
      url: statusUrl,
    });
    expect(fetch.mock.calls[2]?.[0]).toMatchObject({
      url: expect.stringContaining(
        `/api/v2/search?q=${encodeURIComponent(statusUrl)}`,
      ),
    });
  });

  it.each([
    ["status URI", { uri: `${origin}/users/organizer/statuses/other` }],
    ["status URL", { url: `${origin}/@organizer/other` }],
    ["status ID", { id: "other-status" }],
    ["actor URI", { account: { uri: `${origin}/users/other` } }],
    ["account ID", { account: { id: "other-account" } }],
    ["visibility", { visibility: "private" }],
  ] as const)(
    "fails closed on an authoritative %s mismatch",
    async (_field, override) => {
      const mismatch = override as {
        account?: { id?: string; uri?: string };
        id?: string;
        uri?: string;
        url?: string;
        visibility?: string;
      };
      const account = {
        id: "account-1",
        uri: actorUri,
        username: "organizer",
        acct: "organizer",
        url: `${origin}/@organizer`,
        ...(mismatch.account ?? {}),
      };
      const statusUrl = `${origin}/@organizer/1`;
      const status = {
        id: "status-1",
        uri: statusUri,
        url: statusUrl,
        created_at: "2026-07-21T00:00:00.000Z",
        visibility: "public",
        spoiler_text: "",
        content: "giveaway",
        ...mismatch,
        account,
      };
      const fetch = vi
        .fn()
        .mockResolvedValueOnce(json({ domain: "identity.example" }))
        .mockResolvedValueOnce(json(status));
      const client = createRemoteMastodonClient({ origin, fetch });

      await expect(
        client.readAuthoritativeStatus("token-1", "status-1", {
          canonicalStatusUri: statusUri,
          statusUrl,
          mastodonStatusId: "status-1",
          canonicalActorUri: actorUri,
          mastodonAccountId: "account-1",
          visibility: "public",
        }),
      ).rejects.toBeInstanceOf(RemoteMastodonError);
    },
  );

  it("accepts only a same-origin max_id pagination cursor", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ domain: "identity.example" }))
      .mockResolvedValueOnce(
        json([], 200, {
          link: `<${origin}/api/v1/blocks?limit=80&max_id=next-1>; rel="next"`,
        }),
      );
    const client = createRemoteMastodonClient({ origin, fetch });

    await expect(client.listBlocks("token-1")).resolves.toEqual({
      accounts: [],
      nextCursor: "next-1",
    });
  });

  it("paginates boost accounts with the opaque same-origin Link cursor and limit 80", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ domain: "identity.example" }))
      .mockResolvedValueOnce(
        json([], 200, {
          link: `<${origin}/api/v1/statuses/status-1/reblogged_by?limit=80&max_id=boost-next>; rel="next"`,
        }),
      );
    const client = createRemoteMastodonClient({ origin, fetch });

    await expect(
      client.listBoosts("token-1", "status-1", "boost-current"),
    ).resolves.toEqual({
      accounts: [],
      nextCursor: "boost-next",
    });
    const request = fetch.mock.calls[1]?.[0] as { url?: string };
    const requestUrl = new PlatformUrl(request.url ?? String(request));
    expect(requestUrl.searchParams.get("limit")).toBe("80");
    expect(requestUrl.searchParams.get("max_id")).toBe("boost-current");
  });

  it("projects only public or unlisted direct-reply authors and reports refresh and saturation metadata", async () => {
    const author = (id: string) => ({
      id,
      uri: `${origin}/users/${id}`,
      username: id,
      acct: id,
      url: `${origin}/@${id}`,
    });
    const descendant = (
      id: string,
      inReplyToId: string | null,
      visibility: string,
      accountId = id,
    ) => ({
      id,
      in_reply_to_id: inReplyToId,
      visibility,
      account: author(accountId),
      content: `private-content-${id}`,
    });
    const settledFetch = vi
      .fn()
      .mockResolvedValueOnce(json({ domain: "identity.example" }))
      .mockResolvedValueOnce(
        json({
          ancestors: [],
          descendants: [
            descendant("public-1", "status-1", "public", "alice"),
            descendant("unlisted-1", "status-1", "unlisted", "alice"),
            descendant("descendant-1", "public-1", "public", "bob"),
            descendant("private-1", "status-1", "private", "carol"),
            descendant("direct-1", "status-1", "direct", "dave"),
          ],
        }),
      );
    const settledClient = createRemoteMastodonClient({
      origin,
      fetch: settledFetch,
    });

    await expect(
      settledClient.readReplyContext("token-1", "status-1"),
    ).resolves.toEqual({
      accounts: [
        expect.objectContaining({ mastodonAccountId: "alice" }),
        expect.objectContaining({ mastodonAccountId: "alice" }),
      ],
      asyncRefresh: { pending: false, retryAfterSeconds: null },
      saturated: false,
    });

    const saturatedDescendants = Array.from(
      { length: MASTODON_REPLY_CONTEXT_DESCENDANT_LIMIT },
      (_, index) =>
        descendant(`reply-${index}`, "status-1", "public", `user-${index}`),
    );
    const pendingFetch = vi
      .fn()
      .mockResolvedValueOnce(json({ domain: "identity.example" }))
      .mockResolvedValueOnce(
        json({ ancestors: [], descendants: saturatedDescendants }, 200, {
          "mastodon-async-refresh": 'id="refresh-1"; retry=7',
        }),
      );
    const pendingClient = createRemoteMastodonClient({
      origin,
      fetch: pendingFetch,
    });
    const pending = await pendingClient.readReplyContext("token-1", "status-1");
    expect(pending).toMatchObject({
      asyncRefresh: { pending: true, retryAfterSeconds: 7 },
      saturated: true,
    });
    expect(JSON.stringify(pending)).not.toContain("private-content");
    expect(MASTODON_REPLY_CONTEXT_TIMEOUT_MS).toBe(30_000);
    expect(MASTODON_REPLY_CONTEXT_MAX_BYTES).toBe(64 * 1024 * 1024);
  });

  it("rejects an oversized reply context with a content-free permanent code", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ domain: "identity.example" }))
      .mockResolvedValueOnce(
        json({ ancestors: [], descendants: [] }, 200, {
          "content-length": String(MASTODON_REPLY_CONTEXT_MAX_BYTES + 1),
        }),
      );
    const client = createRemoteMastodonClient({
      origin,
      trustedApiOrigin: origin,
      fetch,
    });

    await expect(
      client.readReplyContext("token-1", "status-1"),
    ).rejects.toMatchObject({
      code: "remote_response_too_large",
      message: "remote_response_too_large",
    });
  });

  it("loads and caches the instance domain while preserving qualified accts", async () => {
    const fetch = vi
      .fn()
      .mockResolvedValueOnce(json({ domain: "identity.example" }))
      .mockResolvedValueOnce(
        json([
          {
            id: "account-1",
            uri: actorUri,
            username: "organizer",
            acct: "organizer",
          },
          {
            id: "account-2",
            uri: `${origin}/users/federated`,
            username: "federated",
            acct: "federated@elsewhere.example",
          },
        ]),
      )
      .mockResolvedValueOnce(json([]));
    const client = createRemoteMastodonClient({ origin, fetch });

    await expect(client.loadInstanceDomain()).resolves.toBe("identity.example");
    await expect(client.listBlocks("token-1")).resolves.toMatchObject({
      accounts: [
        { acct: "organizer@identity.example" },
        { acct: "federated@elsewhere.example" },
      ],
    });
    await expect(client.listBlocks("token-1")).resolves.toMatchObject({
      accounts: [],
    });

    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[0]?.[0]).toMatchObject({
      url: `${origin}/api/v2/instance`,
    });
  });

  it("does not follow credential-bearing redirects", async () => {
    const fetch = vi.fn().mockResolvedValue(
      new PlatformResponse(undefined, {
        status: 302,
        headers: { location: "https://evil.example/oauth/token" },
      }),
    );
    const client = createRemoteMastodonClient({ origin, fetch });

    await expect(
      client.exchangeAuthorizationCode({
        code: "code-1",
        codeVerifier: "verifier-1",
        callbackUri: "https://app.example/api/auth/mastodon/callback",
        clientId: "client-1",
        clientSecret: "secret-1",
        requiredScopes: MASTODON_EVENT_BASE_SCOPES,
      }),
    ).rejects.toMatchObject({ code: "remote_cross_origin_redirect" });
    expect(fetch).toHaveBeenCalledOnce();
  });
});
