import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  attempts: { kind: "attempts" },
  connection: { database: { kind: "database" }, client: { kind: "client" } },
  loadTimeline: vi.fn(),
  oauthClient: { kind: "oauth-client" },
  oauthFactory: vi.fn(),
  openDatabase: vi.fn(),
  pendingGrants: { kind: "pending-grants" },
  repository: { kind: "repository" },
}));

vi.mock("@lucky-mastodon/db", () => ({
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
}));

const environment = {
  APP_ORIGIN: "https://app.example/path",
  CREDENTIAL_ENCRYPTION_KEY: "encryption-key",
  DATABASE_URL: "postgresql://test:test@db/test",
  MASTODON_CLIENT_ID: "client-1",
  MASTODON_CLIENT_SECRET: "secret-1",
  MASTODON_ORIGIN: "https://social.example/path",
};

describe("public giveaway web runtime", () => {
  beforeEach(() => {
    vi.resetModules();
    Object.assign(process.env, environment);
    delete process.env.MASTODON_API_ORIGIN;
    delete (globalThis as Record<string, unknown>).luckyMastodonWebRuntime;
    delete (globalThis as Record<string, unknown>).luckyMastodonReadRuntime;
    mocks.openDatabase.mockReturnValue(mocks.connection);
    mocks.oauthFactory.mockReturnValue(mocks.oauthClient);
  });

  afterEach(() => {
    for (const name of [...Object.keys(environment), "MASTODON_API_ORIGIN"]) {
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
      mastodonOrigin: "https://social.example",
      credentialEncryptionKey: "encryption-key",
      repository: mocks.repository,
      attempts: mocks.attempts,
      pendingGrants: mocks.pendingGrants,
      oauthClient: mocks.oauthClient,
    });
    expect(mocks.oauthFactory).toHaveBeenCalledWith({
      origin: "https://social.example",
      apiOrigin: "http://mastodon.internal:4000",
      clientId: "client-1",
      clientSecret: "secret-1",
      redirectUri: "https://app.example/api/auth/mastodon/callback",
    });

    const readRuntime = getPublicGiveawayReadRuntime();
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
});
