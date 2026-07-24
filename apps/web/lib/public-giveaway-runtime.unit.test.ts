import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  attempts: { kind: "attempts" },
  connection: { database: { kind: "database" }, client: { kind: "client" } },
  createJobQueue: vi.fn(),
  decryptCredential: vi.fn(() => "remote-client-secret"),
  loadTimeline: vi.fn(),
  oauthClient: { kind: "oauth-client" },
  oauthFactory: vi.fn(),
  remoteOauthClient: { resolveStatus: vi.fn(), revoke: vi.fn() },
  remoteOauthFactory: vi.fn(),
  openDatabase: vi.fn(),
  pendingGrants: { kind: "pending-grants" },
  queue: { start: vi.fn() },
  repository: {
    kind: "repository",
    bindResolvedInstanceRepresentations: vi.fn(),
    findMastodonInstanceConnection: vi.fn(),
  },
}));

vi.mock("@lucky-mastodon/db", () => ({
  createJobQueue: mocks.createJobQueue,
  decryptCredential: mocks.decryptCredential,
  loadPublicGiveawayTimeline: mocks.loadTimeline,
  openPublicGiveawayDatabase: mocks.openDatabase,
  PublicGiveawayRepository: function PublicGiveawayRepositoryMock(
    database: unknown,
  ) {
    expect(database).toBe(mocks.connection.database);
    return mocks.repository;
  },
}));
vi.mock("@/app/[locale]/create/[token]/create-flow", () => ({
  createMemoryOAuthAttemptStore: () => mocks.attempts,
  createMemoryPendingGrantStore: () => mocks.pendingGrants,
}));
vi.mock("@/lib/mastodon-oauth-client", () => ({
  createMastodonOAuthClient: mocks.oauthFactory,
  createRemoteBoundMastodonOAuthClient: mocks.remoteOauthFactory,
}));

const environment = {
  APP_ORIGIN: "https://app.example/path",
  CREDENTIAL_ENCRYPTION_KEY: "encryption-key",
  DATABASE_URL: "postgresql://test:test@db/test",
  MASTODON_CLIENT_ID: "client-1",
  MASTODON_CLIENT_SECRET: "secret-1",
  MASTODON_ORIGIN: "https://social.example/path",
};

const modelEnvironment = {
  LLM_API_BASE_URL: "https://openrouter.example/api/v1",
  LLM_API_TOKEN: "super-secret-model-token",
  LLM_MODEL: "example/model",
  LLM_ZERO_RETENTION_DECLARED: "true",
};

describe("public giveaway web runtime", () => {
  beforeEach(() => {
    vi.resetModules();
    Object.assign(process.env, environment);
    delete process.env.MASTODON_API_ORIGIN;
    delete process.env.MASTODON_BLOCKED_ORIGINS;
    delete process.env.EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS;
    delete (globalThis as Record<string, unknown>).luckyMastodonWebRuntime;
    delete (globalThis as Record<string, unknown>).luckyMastodonReadRuntime;
    mocks.openDatabase.mockReturnValue(mocks.connection);
    mocks.createJobQueue.mockReset();
    mocks.createJobQueue.mockReturnValue(mocks.queue);
    mocks.queue.start.mockReset();
    mocks.queue.start.mockResolvedValue(mocks.queue);
    mocks.oauthFactory.mockReturnValue(mocks.oauthClient);
    mocks.remoteOauthFactory.mockReturnValue(mocks.remoteOauthClient);
    mocks.repository.findMastodonInstanceConnection.mockReset();
    mocks.repository.bindResolvedInstanceRepresentations.mockReset();
    mocks.repository.bindResolvedInstanceRepresentations.mockResolvedValue({
      kind: "resolved",
    });
    mocks.remoteOauthClient.resolveStatus.mockReset();
    mocks.remoteOauthClient.resolveStatus.mockResolvedValue({
      sourceMastodonAccountId: "home-account-1",
      sourceMastodonStatusId: "home-status-1",
      canonicalActorUri: "https://remote.example/users/organizer",
      canonicalStatusUri: "https://remote.example/users/organizer/statuses/1",
      acct: "organizer@remote.example",
      url: "https://remote.example/@organizer",
    });
    mocks.remoteOauthClient.revoke.mockReset();
  });

  afterEach(() => {
    for (const name of [
      ...Object.keys(environment),
      ...Object.keys(modelEnvironment),
      "LLM_MAX_REQUESTS_PER_CREATION_LINK",
      "LLM_REQUEST_TIMEOUT_MS",
      "EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS",
      "MASTODON_API_ORIGIN",
      "MASTODON_BLOCKED_ORIGINS",
    ]) {
      delete process.env[name];
    }
  });

  it("composes one cached runtime and keeps canonical OAuth destinations", async () => {
    process.env.MASTODON_API_ORIGIN = "http://mastodon.internal:4000/api";
    const { getPublicGiveawayReadRuntime, getPublicGiveawayWebRuntime } =
      await import("./public-giveaway-runtime");

    const runtime = getPublicGiveawayWebRuntime();
    expect(getPublicGiveawayWebRuntime()).toBe(runtime);
    expect(runtime).toMatchObject({
      appOrigin: "https://app.example",
      authorizationCheckLeadTimeMs: 24 * 60 * 60 * 1_000,
      mastodonOrigin: "https://social.example",
      credentialEncryptionKey: "encryption-key",
      repository: mocks.repository,
      attempts: mocks.attempts,
      pendingGrants: mocks.pendingGrants,
    });
    expect(mocks.oauthFactory).toHaveBeenCalledWith({
      origin: "https://social.example",
      apiOrigin: "http://mastodon.internal:4000",
      clientId: "client-1",
      clientSecret: "secret-1",
      redirectUri: "https://app.example/api/auth/mastodon/callback",
    });

    const readRuntime = getPublicGiveawayReadRuntime();
    expect(mocks.createJobQueue).toHaveBeenCalledExactlyOnceWith(
      environment.DATABASE_URL,
      "producer",
    );
    expect(mocks.queue.start).not.toHaveBeenCalled();
    await readRuntime.source.findByPublicId("giveaway-1");
    expect(mocks.openDatabase).toHaveBeenCalledOnce();
    expect(mocks.loadTimeline).toHaveBeenCalledWith(
      mocks.connection.database,
      "giveaway-1",
    );
  });

  it("falls back to the canonical origin for server-side Mastodon calls", async () => {
    const { getPublicGiveawayWebRuntime } = await import(
      "./public-giveaway-runtime"
    );

    getPublicGiveawayWebRuntime();

    expect(mocks.oauthFactory).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: "https://social.example",
        apiOrigin: "https://social.example",
      }),
    );
  });

  it("rejects a configured Bot origin present in the normalized blocklist", async () => {
    process.env.MASTODON_BLOCKED_ORIGINS =
      " https://SOCIAL.EXAMPLE:443, https://other.example ";
    const { getPublicGiveawayWebRuntime } = await import(
      "./public-giveaway-runtime"
    );

    expect(() => getPublicGiveawayWebRuntime()).toThrow(
      "MASTODON_ORIGIN must not be blocked by MASTODON_BLOCKED_ORIGINS.",
    );
    expect(mocks.openDatabase).not.toHaveBeenCalled();
    expect(mocks.oauthFactory).not.toHaveBeenCalled();
  });

  it("resolves, revalidates, and revokes an exact dynamic connection binding", async () => {
    mocks.repository.findMastodonInstanceConnection.mockResolvedValue({
      instanceConnectionId: "connection-1",
      instanceOrigin: "https://remote.example",
      redirectUri: "https://app.example/api/auth/mastodon/callback",
      status: "active",
      credentialSource: "dynamic",
      clientId: "remote-client-1",
      encryptedClientSecret: JSON.stringify({ version: 1 }),
    });
    const { getPublicGiveawayWebRuntime } = await import(
      "./public-giveaway-runtime"
    );
    const runtime = getPublicGiveawayWebRuntime();
    const grant = {
      creationLinkId: "link-1",
      organizerAccountId: "account-1",
      targetPostId: "post-1",
      instanceConnectionId: "connection-1",
      credential: "remote-token",
      scopes: ["read:accounts"],
      origin: "https://remote.example",
      canonicalActorUri: "https://remote.example/users/organizer",
      canonicalStatusUri: "https://remote.example/users/organizer/statuses/1",
      statusUrl: "https://remote.example/@organizer/1",
      sourceMastodonAccountId: "home-account-1",
      sourceMastodonStatusId: "home-status-1",
      expiresAt: new Date("2030-01-01T00:00:00.000Z"),
    };

    await runtime.revalidatePendingGrant({ grant, visibility: "public" });
    await runtime.discardPendingGrant(grant);

    expect(mocks.remoteOauthFactory).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: "https://remote.example",
        clientId: "remote-client-1",
        clientSecret: "remote-client-secret",
      }),
    );
    expect(mocks.remoteOauthClient.resolveStatus).toHaveBeenCalledWith(
      "remote-token",
      {
        canonicalActorUri: grant.canonicalActorUri,
        canonicalStatusUri: grant.canonicalStatusUri,
        statusUrl: grant.statusUrl,
        sourceMastodonAccountId: "home-account-1",
        sourceMastodonStatusId: "home-status-1",
        visibility: "public",
      },
    );
    expect(
      mocks.repository.bindResolvedInstanceRepresentations,
    ).toHaveBeenCalledWith({
      instanceConnectionId: "connection-1",
      account: {
        accountId: "account-1",
        mastodonAccountId: "home-account-1",
        canonicalActorUri: "https://remote.example/users/organizer",
        acct: "organizer@remote.example",
        url: "https://remote.example/@organizer",
      },
      targetPost: {
        targetPostId: "post-1",
        mastodonStatusId: "home-status-1",
        canonicalStatusUri: "https://remote.example/users/organizer/statuses/1",
      },
    });
    expect(mocks.remoteOauthClient.revoke).toHaveBeenCalledWith("remote-token");
  });

  it("resolves configured and dynamic providers through one instance connection boundary", async () => {
    const { getPublicGiveawayWebRuntime } = await import(
      "./public-giveaway-runtime"
    );
    const runtime = getPublicGiveawayWebRuntime();
    mocks.repository.findMastodonInstanceConnection.mockResolvedValueOnce({
      instanceConnectionId: "configured-connection",
      instanceOrigin: "https://social.example",
      credentialSource: "configured",
      redirectUri: "https://app.example/api/auth/mastodon/callback",
      status: "active",
      clientId: null,
      encryptedClientSecret: null,
    });

    await expect(
      runtime.resolveInstanceOAuthClient("configured-connection"),
    ).resolves.toBe(mocks.oauthClient);

    mocks.repository.findMastodonInstanceConnection.mockResolvedValueOnce({
      instanceConnectionId: "dynamic-connection",
      instanceOrigin: "https://organizer.example",
      credentialSource: "dynamic",
      redirectUri: "https://app.example/api/auth/mastodon/callback",
      status: "active",
      clientId: "dynamic-client",
      encryptedClientSecret: JSON.stringify({ version: 1 }),
    });

    await expect(
      runtime.resolveInstanceOAuthClient("dynamic-connection"),
    ).resolves.toBe(mocks.remoteOauthClient);
    expect(mocks.remoteOauthFactory).toHaveBeenCalledWith(
      expect.objectContaining({
        origin: "https://organizer.example",
        clientId: "dynamic-client",
        clientSecret: "remote-client-secret",
      }),
    );
  });

  it("rejects an unavailable instance connection", async () => {
    const { getPublicGiveawayWebRuntime } = await import(
      "./public-giveaway-runtime"
    );
    const runtime = getPublicGiveawayWebRuntime();
    mocks.repository.findMastodonInstanceConnection.mockResolvedValue(null);
    await expect(
      runtime.resolveInstanceOAuthClient("missing-connection"),
    ).rejects.toThrow("Mastodon instance connection is unavailable");
  });

  it("rejects an incomplete server environment before opening PostgreSQL", async () => {
    delete process.env.DATABASE_URL;
    const { getPublicGiveawayReadRuntime } = await import(
      "./public-giveaway-runtime"
    );

    expect(() => getPublicGiveawayReadRuntime()).toThrow(
      "DATABASE_URL is required",
    );
    expect(mocks.openDatabase).not.toHaveBeenCalled();
  });

  it("loads a custom authorization-check lead time", async () => {
    process.env.EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS = "3600";
    const { getPublicGiveawayWebRuntime } = await import(
      "./public-giveaway-runtime"
    );

    expect(getPublicGiveawayWebRuntime().authorizationCheckLeadTimeMs).toBe(
      60 * 60 * 1_000,
    );
  });

  it("rejects an invalid authorization-check lead time before opening PostgreSQL", async () => {
    process.env.EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS = "0";
    const { getPublicGiveawayWebRuntime } = await import(
      "./public-giveaway-runtime"
    );

    expect(() => getPublicGiveawayWebRuntime()).toThrow(
      "EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS must be a positive signed 32-bit integer.",
    );
    expect(mocks.openDatabase).not.toHaveBeenCalled();
  });
});

describe("optional model-service configuration", () => {
  beforeEach(() => {
    vi.resetModules();
    delete (globalThis as Record<string, unknown>).luckyMastodonWebRuntime;
    delete (globalThis as Record<string, unknown>).luckyMastodonReadRuntime;
    mocks.openDatabase.mockReturnValue(mocks.connection);
    mocks.oauthFactory.mockReturnValue(mocks.oauthClient);
  });

  afterEach(() => {
    for (const name of [
      ...Object.keys(environment),
      ...Object.keys(modelEnvironment),
      "LLM_MAX_REQUESTS_PER_CREATION_LINK",
      "LLM_REQUEST_TIMEOUT_MS",
    ]) {
      delete process.env[name];
    }
  });

  it("is disabled when no model values are present", async () => {
    const { parseModelServiceConfiguration } = await import(
      "./public-giveaway-runtime"
    );

    expect(parseModelServiceConfiguration({})).toEqual({
      state: "not_configured",
    });
  });

  it("enables a complete configuration with safe defaults", async () => {
    const { getModelAssistanceCapability, parseModelServiceConfiguration } =
      await import("./public-giveaway-runtime");

    const parsed = parseModelServiceConfiguration(modelEnvironment);
    expect(parsed).toEqual({
      state: "enabled",
      baseUrl: "https://openrouter.example/api/v1",
      token: "super-secret-model-token",
      model: "example/model",
      maxRequestsPerCreationLink: 5,
      timeoutMs: 15_000,
    });
    expect(getModelAssistanceCapability(modelEnvironment)).toEqual({
      state: "enabled",
      maxRequestsPerCreationLink: 5,
      timeoutMs: 15_000,
    });
    expect(
      JSON.stringify(getModelAssistanceCapability(modelEnvironment)),
    ).not.toContain("super-secret-model-token");
  });

  it("accepts loopback, private-address, and single-label HTTP services", async () => {
    const { parseModelServiceConfiguration } = await import(
      "./public-giveaway-runtime"
    );

    for (const baseUrl of [
      "http://localhost:4000/model",
      "http://127.0.0.1:4000/model",
      "http://10.2.3.4/model",
      "http://172.20.0.8/model",
      "http://192.168.1.8/model",
      "http://external-fakes:4000/model",
      "http://[::1]:4000/model",
      "http://[fd00::1]:4000/model",
    ]) {
      expect(
        parseModelServiceConfiguration({
          ...modelEnvironment,
          LLM_API_BASE_URL: baseUrl,
        }).state,
      ).toBe("enabled");
    }
  });

  it.each([
    [
      "partial configuration",
      { LLM_MODEL: "example/model" },
      ["base_url", "token", "attestation"],
    ],
    [
      "wrong attestation",
      { ...modelEnvironment, LLM_ZERO_RETENTION_DECLARED: "TRUE" },
      ["attestation"],
    ],
    [
      "relative endpoint",
      { ...modelEnvironment, LLM_API_BASE_URL: "/api/v1" },
      ["base_url"],
    ],
    [
      "userinfo",
      {
        ...modelEnvironment,
        LLM_API_BASE_URL: "https://user@example.com/api/v1",
      },
      ["base_url"],
    ],
    [
      "fragment",
      {
        ...modelEnvironment,
        LLM_API_BASE_URL: "https://example.com/api/v1#secret",
      },
      ["base_url"],
    ],
    [
      "public HTTP",
      { ...modelEnvironment, LLM_API_BASE_URL: "http://example.com/api/v1" },
      ["base_url"],
    ],
    [
      "zero request limit",
      { ...modelEnvironment, LLM_MAX_REQUESTS_PER_CREATION_LINK: "0" },
      ["max_requests"],
    ],
    [
      "fractional timeout",
      { ...modelEnvironment, LLM_REQUEST_TIMEOUT_MS: "10.5" },
      ["timeout"],
    ],
    [
      "overflowing limit",
      { ...modelEnvironment, LLM_MAX_REQUESTS_PER_CREATION_LINK: "2147483648" },
      ["max_requests"],
    ],
  ])("fails closed for %s", async (_label, input, invalidFields) => {
    const { parseModelServiceConfiguration } = await import(
      "./public-giveaway-runtime"
    );

    expect(parseModelServiceConfiguration(input)).toEqual({
      state: "invalid_configuration",
      invalidFields,
    });
  });

  it("keeps model credentials out of the public web runtime projection", async () => {
    Object.assign(process.env, environment, modelEnvironment);
    const { getPublicGiveawayWebRuntime } = await import(
      "./public-giveaway-runtime"
    );

    const runtime = getPublicGiveawayWebRuntime();
    expect(runtime.modelAssistance).toEqual({
      state: "enabled",
      maxRequestsPerCreationLink: 5,
      timeoutMs: 15_000,
    });
    expect(JSON.stringify(runtime.modelAssistance)).not.toContain(
      "super-secret-model-token",
    );
  });
});
