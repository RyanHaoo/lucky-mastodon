import { getWebMessages } from "@lucky-mastodon/i18n/web";
import {
  INSTANCE_FAILURE_CODES,
  InstanceOperationError,
} from "@lucky-mastodon/mastodon";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  type CreationFlowRepository,
  completeMastodonOAuth,
  confirmPublicGiveawayWithDependencies,
  createMemoryOAuthAttemptStore,
  createMemoryPendingGrantStore,
  getCreationLinkAvailability,
  loadCreationFlow,
  type MastodonOAuthClient,
  requestGiveawayAssistanceWithDependencies,
  startMastodonOAuth,
} from "./create-flow";

const NOW = new Date("2026-07-18T02:00:00.000Z");
const TOKEN = "creation-token";
const SESSION_REFERENCE = "session-reference";
const AUTHORIZATION_CHECK_LEAD_TIME_MS = 24 * 60 * 60 * 1_000;

describe("creation-link availability", () => {
  it("distinguishes pending delivery, validity, expiry, and use from persisted acceptance time", () => {
    expect(
      getCreationLinkAvailability(
        {
          deliveredAt: null,
          validitySecondsApplied: null,
          expiresAt: null,
          usedAt: null,
        },
        NOW,
      ),
    ).toBe("pending_delivery");
    expect(
      getCreationLinkAvailability(
        {
          deliveredAt: new Date("2026-07-18T01:00:00.000Z"),
          validitySecondsApplied: 172_800,
          expiresAt: new Date("2026-07-20T01:00:00.000Z"),
          usedAt: null,
        },
        NOW,
      ),
    ).toBe("valid");
    expect(
      getCreationLinkAvailability(
        {
          deliveredAt: new Date("2026-07-17T01:00:00.000Z"),
          validitySecondsApplied: 3_600,
          expiresAt: NOW,
          usedAt: null,
        },
        NOW,
      ),
    ).toBe("expired");
    expect(
      getCreationLinkAvailability(
        {
          deliveredAt: new Date("2026-07-17T01:00:00.000Z"),
          validitySecondsApplied: 3_600,
          expiresAt: NOW,
          usedAt: NOW,
        },
        NOW,
      ),
    ).toBe("used");
  });
});

const acceptPendingGrant = async () => undefined;
const discardPendingGrant = async () => undefined;

function createRepository(): CreationFlowRepository {
  return {
    findValidCreationLink: vi.fn().mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "post-1",
      organizerAccountId: "account-1",
      instanceConnectionId: "connection-1",
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: null,
      aiAssistanceAttemptCount: 0,
    }),
    findCreationLinkByTokenDigest: vi.fn().mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "post-1",
      organizerAccountId: "account-1",
      instanceConnectionId: "connection-1",
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: null,
      aiAssistanceAttemptCount: 0,
    }),
    findTargetPost: vi.fn().mockResolvedValue({
      targetPostId: "post-1",
      canonicalStatusUri:
        "https://social.example/users/organizer/statuses/status-1",
      url: "https://social.example/@organizer/1",
      authorAccountId: "account-1",
      contentSnapshot: "Giveaway post",
      contentWarningSnapshot: "",
      publishedAt: new Date("2026-07-18T01:00:00.000Z"),
      visibility: "public",
    }),
    findAccount: vi.fn().mockResolvedValue({
      accountId: "account-1",
      canonicalActorUri: "https://social.example/users/organizer",
      acct: "organizer",
    }),
    findAccountRepresentation: vi
      .fn()
      .mockImplementation(async ({ mastodonAccountId }) =>
        mastodonAccountId === "mastodon-account-1"
          ? {
              account: { accountId: "account-1" },
              representation: { mastodonAccountId },
            }
          : null,
      ),
    findTargetPostRepresentation: vi.fn().mockResolvedValue({
      targetPost: { targetPostId: "post-1" },
      representation: { mastodonStatusId: "status-1" },
    }),
    findAccountRepresentationForConnection: vi.fn().mockResolvedValue({
      account: { accountId: "account-1" },
      representation: { mastodonAccountId: "mastodon-account-1" },
    }),
    findTargetPostRepresentationForConnection: vi.fn().mockResolvedValue({
      targetPost: { targetPostId: "post-1" },
      representation: { mastodonStatusId: "status-1" },
    }),
    findWebSession: vi.fn().mockResolvedValue(null),
    createWebSession: vi.fn().mockResolvedValue({ sessionId: "session-1" }),
    upsertConfirmationDraft: vi.fn().mockImplementation(async (input) => ({
      ...input.values,
      creationLinkId: input.creationLinkId,
      organizerAccountId: input.organizerAccountId,
      schemaVersion: 2,
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
    })),
    findConfirmationDraft: vi.fn().mockResolvedValue(null),
    deleteConfirmationDraft: vi.fn().mockResolvedValue(false),
    bindResolvedInstanceRepresentations: vi
      .fn()
      .mockResolvedValue({ kind: "resolved" }),
    upsertAccountIdentity: vi.fn().mockResolvedValue({
      kind: "resolved",
      account: { accountId: "bot-account-1" },
    }),
    createEventWithAuthorization: vi.fn().mockResolvedValue({
      kind: "created",
      event: {
        eventId: "event-1",
        publicId: "public-1",
      },
    }),
    reserveAiAssistanceAttempt: vi.fn(),
    findAuthorizationRenewalContextByTokenDigest: vi.fn(),
    replaceEventAuthorizationFromRenewal: vi.fn(),
  };
}

function createOAuthClient(): MastodonOAuthClient {
  return {
    origin: "https://social.example",
    requiredScopes: ["read:accounts", "read:statuses", "read:blocks"],
    statusResolutionScopes: [
      "read:accounts",
      "read:statuses",
      "read:blocks",
      "read:search",
    ],
    resolveStatus: vi.fn().mockResolvedValue({
      sourceMastodonStatusId: "status-1",
      sourceMastodonAccountId: "mastodon-account-1",
    }),
    createAuthorizationUrl: vi
      .fn()
      .mockReturnValue("https://social.example/oauth/authorize?state=state-1"),
    exchangeCode: vi.fn().mockResolvedValue({
      accessToken: "organizer-access-token",
      scopes: [
        "read:accounts",
        "read:statuses",
        "read:favourites",
        "read:blocks",
      ],
    }),
    verifyCredentials: vi.fn().mockResolvedValue({
      id: "mastodon-account-1",
    }),
    revoke: vi.fn().mockResolvedValue(undefined),
  };
}

describe("creation-link loading", () => {
  it("loads a valid token and requires authorization without a session", async () => {
    const repository = createRepository();

    await expect(
      loadCreationFlow({
        token: TOKEN,
        now: NOW,
        repository,
        pendingGrants: createMemoryPendingGrantStore(),
      }),
    ).resolves.toMatchObject({ status: "authorization_required" });

    expect(repository.findCreationLinkByTokenDigest).toHaveBeenCalledWith(
      expect.not.stringContaining(TOKEN),
    );
  });

  it("rejects expired, used, or unknown tokens without exposing ownership", async () => {
    const repository = createRepository();
    vi.mocked(repository.findCreationLinkByTokenDigest).mockResolvedValue(null);

    await expect(
      loadCreationFlow({
        token: TOKEN,
        now: NOW,
        repository,
        pendingGrants: createMemoryPendingGrantStore(),
      }),
    ).resolves.toEqual({ status: "invalid_link" });
  });

  it("deletes a private draft when its delivered creation link expires", async () => {
    const repository = createRepository();
    vi.mocked(repository.findCreationLinkByTokenDigest).mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "post-1",
      organizerAccountId: "account-1",
      instanceConnectionId: "connection-1",
      deliveredAt: new Date("2026-07-17T02:00:00.000Z"),
      validitySecondsApplied: 86_400,
      expiresAt: NOW,
      usedAt: null,
      aiAssistanceAttemptCount: 0,
    });

    await expect(
      loadCreationFlow({
        token: TOKEN,
        now: NOW,
        repository,
        pendingGrants: createMemoryPendingGrantStore(),
      }),
    ).resolves.toEqual({ status: "expired_link" });
    expect(repository.deleteConfirmationDraft).toHaveBeenCalledWith({
      creationLinkId: "link-1",
      organizerAccountId: "account-1",
    });
  });

  it("restores the exact bound draft only after the organizer session and grant are valid", async () => {
    const repository = createRepository();
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });
    vi.mocked(repository.findConfirmationDraft).mockResolvedValue({
      creationLinkId: "link-1",
      organizerAccountId: "account-1",
      schemaVersion: 2,
      title: " 周末抽奖 ",
      deadline: "2026-07-20T20:00",
      displayTimezone: "Asia/Shanghai",
      winnerCount: "02",
      eligibilityRules: ["favorite", "reply"],
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
    });

    await expect(
      loadCreationFlow({
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        now: NOW,
        repository,
        pendingGrants: authorizedPendingGrants(),
      }),
    ).resolves.toMatchObject({
      status: "confirmation",
      initialValues: {
        title: " 周末抽奖 ",
        winnerCount: "02",
      },
    });
  });
});

describe("configured-origin OAuth", () => {
  let repository: CreationFlowRepository;
  let oauthClient: MastodonOAuthClient;

  beforeEach(() => {
    repository = createRepository();
    oauthClient = createOAuthClient();
  });

  it("starts authorization with PKCE for a valid connection-bound link", async () => {
    const attempts = createMemoryOAuthAttemptStore();

    const result = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );

    expect(result).toMatchObject({
      ok: true,
      authorizationUrl: "https://social.example/oauth/authorize?state=state-1",
    });
    expect(oauthClient.createAuthorizationUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        codeChallengeMethod: "S256",
        codeChallenge: expect.any(String),
        state: expect.any(String),
        scopes: ["read:accounts", "read:statuses", "read:blocks"],
      }),
    );
  });

  it("classifies a recoverable instance failure while starting OAuth as temporary", async () => {
    await expect(
      startMastodonOAuth(
        { creationToken: TOKEN, locale: "zh-CN", now: NOW },
        {
          repository,
          resolveInstanceOAuthClient: async () => {
            throw new InstanceOperationError({
              classification: "recoverable_definite",
              code: INSTANCE_FAILURE_CODES.timeout,
            });
          },
          attempts: createMemoryOAuthAttemptStore(),
        },
      ),
    ).resolves.toMatchObject({
      ok: false,
      code: "instance_temporarily_unavailable",
    });
  });

  it("adds search scope only when the bound connection lacks a target representation", async () => {
    vi.mocked(
      repository.findTargetPostRepresentationForConnection,
    ).mockResolvedValue(null);
    const attempts = createMemoryOAuthAttemptStore();

    await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );

    expect(oauthClient.createAuthorizationUrl).toHaveBeenCalledWith(
      expect.objectContaining({
        scopes: expect.arrayContaining(["read:search"]),
      }),
    );
  });

  it("keeps the OAuth credential only in an expiring memory grant until confirmation", async () => {
    const attempts = createMemoryOAuthAttemptStore();
    const pendingGrants = createMemoryPendingGrantStore();
    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");

    const callback = await completeMastodonOAuth(
      {
        state: started.state,
        code: "authorization-code",
        browserNonce: started.browserNonce,
        now: NOW,
      },
      {
        repository,
        oauthClient,
        attempts,
        pendingGrants,
        createSessionReference: () => SESSION_REFERENCE,
      },
    );

    expect(callback).toMatchObject({
      ok: true,
      sessionReference: SESSION_REFERENCE,
      redirectPath: `/zh-CN/create/${TOKEN}`,
    });
    expect(oauthClient.verifyCredentials).toHaveBeenCalledWith(
      "organizer-access-token",
      "https://social.example/users/organizer",
    );
    expect(repository.createWebSession).toHaveBeenCalledOnce();
    expect(
      JSON.stringify(vi.mocked(repository.createWebSession).mock.calls),
    ).not.toContain("organizer-access-token");
    expect(repository.createEventWithAuthorization).not.toHaveBeenCalled();
    expect(pendingGrants.get(SESSION_REFERENCE, NOW)).toMatchObject({
      credential: "organizer-access-token",
      creationLinkId: "link-1",
    });
    expect(
      pendingGrants.get(
        SESSION_REFERENCE,
        new Date("2026-07-18T02:31:00.000Z"),
      ),
    ).toBeNull();
  });

  it("binds the Bot representation observed through the organizer connection", async () => {
    const boundLink = {
      creationLinkId: "link-1",
      targetPostId: "post-1",
      organizerAccountId: "account-1",
      instanceConnectionId: "connection-1",
      boundBotAccountId: "bot-account-1",
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: null,
      aiAssistanceAttemptCount: 0,
    };
    vi.mocked(repository.findValidCreationLink).mockResolvedValue(boundLink);
    vi.mocked(repository.findCreationLinkByTokenDigest).mockResolvedValue(
      boundLink,
    );
    vi.mocked(repository.findAccount).mockImplementation(async (accountId) =>
      accountId === "bot-account-1"
        ? {
            accountId,
            canonicalActorUri: "https://bot.example/users/lucky",
            acct: "lucky@bot.example",
          }
        : {
            accountId: "account-1",
            canonicalActorUri: "https://social.example/users/organizer",
            acct: "organizer",
          },
    );
    vi.mocked(oauthClient.resolveStatus).mockResolvedValue({
      sourceMastodonStatusId: "status-1",
      sourceMastodonAccountId: "mastodon-account-1",
      acct: "organizer",
      url: "https://social.example/@organizer",
      mentions: [
        {
          mastodonAccountId: "remote-bot-9",
          acct: "lucky@bot.example",
          url: "https://social.example/@lucky@bot.example",
        },
      ],
    });
    const attempts = createMemoryOAuthAttemptStore();
    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");

    const callback = await completeMastodonOAuth(
      {
        state: started.state,
        code: "authorization-code",
        browserNonce: started.browserNonce,
        now: NOW,
      },
      {
        repository,
        oauthClient,
        attempts,
        pendingGrants: createMemoryPendingGrantStore(),
      },
    );

    expect(callback).toMatchObject({ ok: true });
    expect(repository.upsertAccountIdentity).toHaveBeenCalledWith({
      instanceConnectionId: "connection-1",
      mastodonAccountId: "remote-bot-9",
      canonicalActorUri: "https://bot.example/users/lucky",
      acct: "lucky@bot.example",
      url: "https://social.example/@lucky@bot.example",
      observedAt: NOW,
    });
  });

  it("returns a recoverable localized failure for a denied callback", async () => {
    const attempts = createMemoryOAuthAttemptStore();
    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");

    const result = await completeMastodonOAuth(
      {
        state: started.state,
        error: "access_denied",
        browserNonce: started.browserNonce,
        now: NOW,
      },
      {
        repository,
        oauthClient,
        attempts,
        pendingGrants: createMemoryPendingGrantStore(),
      },
    );

    expect(result).toMatchObject({ ok: false, code: "oauth_denied" });
    expect(getWebMessages("zh-CN").PublicGiveaway.failures.oauthDenied).toBe(
      "授权已取消。你可以重新开始授权。",
    );
    expect(repository.createWebSession).not.toHaveBeenCalled();
    expect(repository.createEventWithAuthorization).not.toHaveBeenCalled();
  });

  it("returns to the same link with temporary guidance when OAuth exchange is interrupted", async () => {
    const attempts = createMemoryOAuthAttemptStore();
    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");
    vi.mocked(oauthClient.exchangeCode).mockRejectedValue(
      new InstanceOperationError({
        classification: "recoverable_ambiguous",
        code: INSTANCE_FAILURE_CODES.connection,
      }),
    );

    await expect(
      completeMastodonOAuth(
        {
          state: started.state,
          code: "authorization-code",
          browserNonce: started.browserNonce,
          now: NOW,
        },
        {
          repository,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
        },
      ),
    ).resolves.toEqual({
      ok: false,
      code: "authorization_temporarily_unavailable",
      redirectPath: "/zh-CN/create/creation-token",
    });
    expect(repository.createWebSession).not.toHaveBeenCalled();
    expect(repository.createEventWithAuthorization).not.toHaveBeenCalled();
  });

  it("rejects an authorized account that is not the target-post author", async () => {
    vi.mocked(oauthClient.verifyCredentials).mockResolvedValue({ id: "other" });
    const attempts = createMemoryOAuthAttemptStore();
    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");

    const result = await completeMastodonOAuth(
      {
        state: started.state,
        code: "authorization-code",
        browserNonce: started.browserNonce,
        now: NOW,
      },
      {
        repository,
        oauthClient,
        attempts,
        pendingGrants: createMemoryPendingGrantStore(),
      },
    );

    expect(result).toMatchObject({ ok: false, code: "identity_mismatch" });
    expect(repository.createWebSession).not.toHaveBeenCalled();
  });

  it("rejects a callback that is not bound to the browser that started OAuth", async () => {
    const attempts = createMemoryOAuthAttemptStore();
    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");

    const result = await completeMastodonOAuth(
      {
        state: started.state,
        code: "authorization-code",
        browserNonce: "different-browser",
        now: NOW,
      },
      {
        repository,
        oauthClient,
        attempts,
        pendingGrants: createMemoryPendingGrantStore(),
      },
    );

    expect(result).toEqual({
      ok: false,
      code: "browser_binding_mismatch",
      redirectPath: "/zh-CN/create/invalid",
    });
    expect(oauthClient.exchangeCode).not.toHaveBeenCalled();
  });

  it("consumes callback state once and refuses replay", async () => {
    const attempts = createMemoryOAuthAttemptStore();
    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");
    const callback = {
      state: started.state,
      code: "authorization-code",
      browserNonce: started.browserNonce,
      now: NOW,
    };
    const dependencies = {
      repository,
      oauthClient,
      attempts,
      pendingGrants: createMemoryPendingGrantStore(),
    };

    await expect(
      completeMastodonOAuth(callback, dependencies),
    ).resolves.toMatchObject({ ok: true });
    await expect(
      completeMastodonOAuth(callback, dependencies),
    ).resolves.toEqual({
      ok: false,
      code: "invalid_state",
      redirectPath: "/zh-CN/create/invalid",
    });
  });

  it("refuses expired and connection-swapped callbacks before token exchange", async () => {
    const attempts = createMemoryOAuthAttemptStore();
    const expired = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!expired.ok) throw new Error("Expected OAuth start to succeed");
    await expect(
      completeMastodonOAuth(
        {
          state: expired.state,
          code: "authorization-code",
          browserNonce: expired.browserNonce,
          now: new Date(NOW.getTime() + 11 * 60_000),
        },
        {
          repository,
          oauthClient,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
        },
      ),
    ).resolves.toMatchObject({ ok: false, code: "invalid_state" });

    const swapped = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!swapped.ok) throw new Error("Expected OAuth start to succeed");
    vi.mocked(repository.findValidCreationLink).mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "post-1",
      organizerAccountId: "account-1",
      instanceConnectionId: "connection-swapped",
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: null,
      aiAssistanceAttemptCount: 0,
    });
    await expect(
      completeMastodonOAuth(
        {
          state: swapped.state,
          code: "authorization-code",
          browserNonce: swapped.browserNonce,
          now: NOW,
        },
        {
          repository,
          oauthClient,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
        },
      ),
    ).resolves.toMatchObject({ ok: false, code: "invalid_link" });
    expect(oauthClient.exchangeCode).not.toHaveBeenCalled();
  });

  it("revokes grants with insufficient scope or an unresolvable target", async () => {
    oauthClient.revoke = vi.fn();
    vi.mocked(oauthClient.exchangeCode).mockResolvedValueOnce({
      accessToken: "limited-token",
      scopes: ["read:accounts"],
    });
    const attempts = createMemoryOAuthAttemptStore();
    const limited = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!limited.ok) throw new Error("Expected OAuth start to succeed");
    await expect(
      completeMastodonOAuth(
        {
          state: limited.state,
          code: "authorization-code",
          browserNonce: limited.browserNonce,
          now: NOW,
        },
        {
          repository,
          oauthClient,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
        },
      ),
    ).resolves.toMatchObject({ ok: false, code: "insufficient_scope" });
    expect(oauthClient.revoke).toHaveBeenCalledWith("limited-token");

    const resolveStatus = oauthClient.resolveStatus;
    if (!resolveStatus) throw new Error("Expected status resolver");
    vi.mocked(resolveStatus).mockRejectedValueOnce(
      new Error("target not exact"),
    );
    const unresolved = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!unresolved.ok) throw new Error("Expected OAuth start to succeed");
    await expect(
      completeMastodonOAuth(
        {
          state: unresolved.state,
          code: "authorization-code",
          browserNonce: unresolved.browserNonce,
          now: NOW,
        },
        {
          repository,
          oauthClient,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
        },
      ),
    ).resolves.toMatchObject({ ok: false, code: "target_mismatch" });
  });
});

describe("other-origin OAuth", () => {
  it("establishes the first authoritative representation after exact target proof", async () => {
    const repository = createRepository();
    vi.mocked(
      repository.findAccountRepresentationForConnection,
    ).mockResolvedValue(null);
    vi.mocked(
      repository.findTargetPostRepresentationForConnection,
    ).mockResolvedValue(null);
    vi.mocked(repository.findValidCreationLink).mockResolvedValue({
      creationLinkId: "link-remote",
      targetPostId: "post-remote",
      organizerAccountId: "account-remote",
      instanceConnectionId: "connection-remote",
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: null,
      aiAssistanceAttemptCount: 0,
    });
    vi.mocked(repository.findCreationLinkByTokenDigest).mockResolvedValue({
      creationLinkId: "link-remote",
      targetPostId: "post-remote",
      organizerAccountId: "account-remote",
      instanceConnectionId: "connection-remote",
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: null,
      aiAssistanceAttemptCount: 0,
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "post-remote",
      canonicalStatusUri: null,
      url: "https://remote.example/@organizer/1",
      authorAccountId: "account-remote",
      contentSnapshot: "Giveaway",
      contentWarningSnapshot: "",
      publishedAt: new Date("2026-07-18T01:00:00.000Z"),
      visibility: "public",
    });
    vi.mocked(repository.findAccount).mockResolvedValue({
      accountId: "account-remote",
      canonicalActorUri: null,
      acct: "organizer@remote.example",
    });
    const remoteClient: MastodonOAuthClient = {
      origin: "https://remote.example",
      requiredScopes: ["read:accounts", "read:blocks", "read:statuses"],
      statusResolutionScopes: [
        "read:accounts",
        "read:blocks",
        "read:search",
        "read:statuses",
      ],
      createAuthorizationUrl: vi
        .fn()
        .mockReturnValue("https://remote.example/oauth/authorize"),
      exchangeCode: vi.fn().mockResolvedValue({
        accessToken: "remote-token",
        scopes: [
          "read:accounts",
          "read:blocks",
          "read:favourites",
          "read:search",
          "read:statuses",
        ],
      }),
      verifyCredentials: vi.fn().mockResolvedValue({
        id: "home-account-1",
        canonicalActorUri: null,
      }),
      resolveStatus: vi.fn().mockResolvedValue({
        sourceMastodonStatusId: "home-status-1",
        sourceMastodonAccountId: "home-account-1",
        canonicalStatusUri: null,
        canonicalActorUri: null,
        acct: "organizer@remote.example",
        url: "https://remote.example/@organizer",
      }),
      revoke: vi.fn(),
    };
    const resolveInstanceOAuthClient = vi.fn().mockResolvedValue(remoteClient);
    const attempts = createMemoryOAuthAttemptStore();
    const pendingGrants = createMemoryPendingGrantStore();

    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient,
        attempts,
      },
    );
    if (!started.ok) throw new Error("Expected remote OAuth start to succeed");
    const result = await completeMastodonOAuth(
      {
        state: started.state,
        code: "remote-code",
        browserNonce: started.browserNonce,
        now: NOW,
      },
      {
        repository,
        oauthClient: createOAuthClient(),
        attempts,
        pendingGrants,
        createSessionReference: () => SESSION_REFERENCE,
      },
    );

    expect(resolveInstanceOAuthClient).toHaveBeenCalledWith(
      "connection-remote",
    );
    expect(remoteClient.verifyCredentials).toHaveBeenCalledWith(
      "remote-token",
      null,
    );
    expect(remoteClient.resolveStatus).toHaveBeenCalledWith("remote-token", {
      canonicalStatusUri: null,
      canonicalActorUri: null,
      sourceMastodonAccountId: "home-account-1",
      sourceMastodonStatusId: null,
      statusUrl: "https://remote.example/@organizer/1",
      visibility: "public",
    });
    expect(repository.bindResolvedInstanceRepresentations).toHaveBeenCalledWith(
      {
        instanceConnectionId: "connection-remote",
        account: {
          accountId: "account-remote",
          mastodonAccountId: "home-account-1",
          canonicalActorUri: null,
          acct: "organizer@remote.example",
          url: "https://remote.example/@organizer",
        },
        targetPost: {
          targetPostId: "post-remote",
          mastodonStatusId: "home-status-1",
          canonicalStatusUri: null,
        },
        observedAt: NOW,
      },
    );
    expect(result).toMatchObject({
      ok: true,
      sessionReference: SESSION_REFERENCE,
    });
    expect(pendingGrants.get(SESSION_REFERENCE, NOW)).toMatchObject({
      credential: "remote-token",
      origin: "https://remote.example",
      canonicalActorUri: null,
      canonicalStatusUri: null,
      sourceMastodonAccountId: "home-account-1",
      sourceMastodonStatusId: "home-status-1",
    });
  });

  it("revokes a newly issued token when authoritative identity verification fails", async () => {
    const repository = createRepository();
    const attempts = createMemoryOAuthAttemptStore();
    const pendingGrants = createMemoryPendingGrantStore();
    const oauthClient = createOAuthClient();
    oauthClient.revoke = vi.fn();
    vi.mocked(oauthClient.verifyCredentials).mockRejectedValue(
      new Error("remote response details"),
    );
    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        resolveInstanceOAuthClient: async () => oauthClient,
        attempts,
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");

    const result = await completeMastodonOAuth(
      {
        state: started.state,
        code: "code-1",
        browserNonce: started.browserNonce,
        now: NOW,
      },
      { repository, oauthClient, attempts, pendingGrants },
    );

    expect(result).toMatchObject({ ok: false, code: "oauth_exchange_failed" });
    expect(oauthClient.revoke).toHaveBeenCalledWith("organizer-access-token");
    expect(JSON.stringify(result)).not.toContain("remote response details");
  });
});

describe("AI assistance action", () => {
  it("requires disclosure and the complete revision/provenance envelope before reservation", async () => {
    const repository = authorizedAssistanceRepository();
    const pendingGrants = authorizedPendingGrants();

    const result = await requestGiveawayAssistanceWithDependencies(
      {
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        request: { ...validAssistanceRequest(), disclosureAccepted: false },
        now: NOW,
      },
      {
        repository,
        pendingGrants,
        modelConfiguration: enabledModelConfiguration(),
        requestProposal: vi.fn(),
      },
    );

    expect(result).toMatchObject({
      kind: "unavailable",
      code: "invalid_request",
      requestId: 1,
    });
    expect(repository.reserveAiAssistanceAttempt).not.toHaveBeenCalled();
  });

  it.each(["public", "unlisted"])(
    "sends only normalized stored warning/body for a %s post after reserving",
    async (visibility) => {
      const repository = authorizedAssistanceRepository();
      vi.mocked(repository.findTargetPost).mockResolvedValue({
        targetPostId: "post-1",
        url: "https://social.example/@organizer/1",
        authorAccountId: "account-1",
        contentSnapshot: "<p>抽 <strong>奖</strong>  正文</p>",
        contentWarningSnapshot: "<span>奖品说明</span>",
        publishedAt: new Date("2026-07-18T01:00:00.000Z"),
        visibility,
      });
      const requestProposal = vi.fn().mockResolvedValue({
        kind: "success",
        proposal: fullProposal(),
      });

      const result = await requestGiveawayAssistanceWithDependencies(
        {
          token: TOKEN,
          sessionReference: SESSION_REFERENCE,
          request: validAssistanceRequest(),
          now: NOW,
        },
        {
          repository,
          pendingGrants: authorizedPendingGrants(),
          modelConfiguration: enabledModelConfiguration(),
          requestProposal,
        },
      );

      expect(result).toMatchObject({
        kind: "full",
        requestId: 1,
        attemptsRemaining: 4,
        proposals: {
          title: "周末抽奖",
          deadline: "2026-07-19T12:00",
          winnerCount: 2,
          timezone: "Asia/Shanghai",
        },
        snapshot: {
          selectedTimezone: "Asia/Shanghai",
          fields: validAssistanceRequest().fields,
        },
      });
      expect(requestProposal).toHaveBeenCalledWith(
        expect.objectContaining({ token: "secret-token" }),
        {
          contentWarning: "奖品说明",
          visibleBody: "抽 奖 正文",
        },
        {
          publicationInstant: new Date("2026-07-18T01:00:00.000Z"),
          selectedTimezone: "Asia/Shanghai",
          timezoneLocked: false,
        },
      );
      expect(
        vi.mocked(repository.reserveAiAssistanceAttempt).mock
          .invocationCallOrder[0],
      ).toBeLessThan(requestProposal.mock.invocationCallOrder[0] ?? 0);
      expect(JSON.stringify(result)).not.toContain("secret-token");
      expect(JSON.stringify(result)).not.toContain("抽 奖 正文");
    },
  );

  it("does not reserve or call the provider when both stored source sections are empty", async () => {
    const repository = authorizedAssistanceRepository();
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      ...(await repository.findTargetPost("post-1")),
      contentSnapshot: "<p> </p>",
      contentWarningSnapshot: "",
    } as NonNullable<Awaited<ReturnType<typeof repository.findTargetPost>>>);
    const requestProposal = vi.fn();

    const result = await requestGiveawayAssistanceWithDependencies(
      {
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        request: validAssistanceRequest(),
        now: NOW,
      },
      {
        repository,
        pendingGrants: authorizedPendingGrants(),
        modelConfiguration: enabledModelConfiguration(),
        requestProposal,
      },
    );

    expect(result).toMatchObject({ kind: "no_source_content", requestId: 1 });
    expect(repository.reserveAiAssistanceAttempt).not.toHaveBeenCalled();
    expect(requestProposal).not.toHaveBeenCalled();
  });

  it("returns persisted remaining attempts for failures and enforces the atomic limit", async () => {
    const repository = authorizedAssistanceRepository();
    vi.mocked(repository.reserveAiAssistanceAttempt)
      .mockResolvedValueOnce({
        kind: "reserved",
        creationLinkId: "link-1",
        targetPostId: "post-1",
        attemptNumber: 5,
        attemptsRemaining: 0,
      })
      .mockResolvedValueOnce({ kind: "limit_reached" });
    const requestProposal = vi.fn().mockResolvedValue({
      kind: "failed",
      code: "timeout",
    });
    const dependencies = {
      repository,
      pendingGrants: authorizedPendingGrants(),
      modelConfiguration: enabledModelConfiguration(),
      requestProposal,
    };

    await expect(
      requestGiveawayAssistanceWithDependencies(
        {
          token: TOKEN,
          sessionReference: SESSION_REFERENCE,
          request: validAssistanceRequest(),
          now: NOW,
        },
        dependencies,
      ),
    ).resolves.toMatchObject({
      kind: "failed",
      code: "timeout",
      attemptsRemaining: 0,
    });
    await expect(
      requestGiveawayAssistanceWithDependencies(
        {
          token: TOKEN,
          sessionReference: SESSION_REFERENCE,
          request: { ...validAssistanceRequest(), requestId: 2 },
          now: NOW,
        },
        dependencies,
      ),
    ).resolves.toMatchObject({
      kind: "limit_reached",
      requestId: 2,
      attemptsRemaining: 0,
    });
    expect(requestProposal).toHaveBeenCalledOnce();
  });

  it("keeps a locked organizer timezone while accepting the model's final deadline", async () => {
    const repository = authorizedAssistanceRepository();
    const baseRequest = validAssistanceRequest();
    const request = {
      ...baseRequest,
      fields: {
        ...baseRequest.fields,
        displayTimezone: { revision: 1, provenance: "organizer" as const },
      },
    };
    const proposal = {
      ...fullProposal(),
      deadline: {
        disposition: "explicit" as const,
        value: "2026-07-19T11:00",
      },
      timezone: { disposition: "explicit" as const, value: "Asia/Tokyo" },
    };

    const result = await requestGiveawayAssistanceWithDependencies(
      {
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        request,
        now: NOW,
      },
      {
        repository,
        pendingGrants: authorizedPendingGrants(),
        modelConfiguration: enabledModelConfiguration(),
        requestProposal: vi
          .fn()
          .mockResolvedValue({ kind: "success", proposal }),
      },
    );

    expect(result).toMatchObject({
      kind: "partial",
      proposals: {
        deadline: "2026-07-19T11:00",
        eligibilityRules: ["favorite"],
      },
      omissions: { timezone: "absent" },
    });
    if (result.kind === "partial") {
      expect(result.proposals.timezone).toBeUndefined();
    }
  });
});

describe("confirmation action", () => {
  it.each([
    ["0", "winner_count_out_of_range"],
    ["21", "winner_count_out_of_range"],
    ["two", "winner_count_out_of_range"],
  ])("rejects winner count %s", async (winnerCount, code) => {
    const formData = validFormData();
    formData.set("winnerCount", winnerCount);

    const result = await confirm(formData);

    expect(result).toMatchObject({ status: "error", code });
    if (result.status !== "error") {
      throw new Error("Expected confirmation validation to fail");
    }
    expect(result.values.winnerCount).toBe(winnerCount);
  });

  it("rejects a deadline less than five minutes after server validation", async () => {
    const formData = validFormData();
    formData.set("deadline", "2026-07-18T10:04");

    await expect(confirm(formData)).resolves.toMatchObject({
      status: "error",
      code: "deadline_too_soon",
      values: { deadline: "2026-07-18T10:04" },
    });
  });

  it("requires explicit supported selections and preserves every submitted value", async () => {
    const formData = validFormData();
    formData.set("title", "x".repeat(201));
    formData.set("displayTimezone", "Not/A-Timezone");
    formData.set("winnerCount", "");
    formData.delete("eligibilityRules");

    const result = await confirm(formData);

    expect(result).toMatchObject({
      status: "error",
      values: {
        title: "x".repeat(201),
        displayTimezone: "Not/A-Timezone",
        winnerCount: "",
        eligibilityRules: [],
      },
      fieldErrors: {
        title: "title_too_long",
        displayTimezone: "invalid_timezone",
        winnerCount: "winner_count_required",
        eligibilityRules: "eligibility_required",
      },
    });
  });

  it.each([
    ["favorite"],
    ["boost"],
    ["reply"],
    ["favorite", "boost"],
    ["favorite", "reply"],
    ["boost", "reply"],
    ["favorite", "boost", "reply"],
  ])("persists the exact canonical rule set %j", async (...rules) => {
    const formData = validFormData([]);
    for (const rule of [...rules].reverse()) {
      formData.append("eligibilityRules", rule);
    }
    const { result, repository } = await confirmWithRepository(formData);

    expect(result).toMatchObject({ status: "success" });
    expect(repository.createEventWithAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({ eligibilityRules: rules }),
    );
  });

  it.each([
    ["favorite", "favorite"],
    ["favorite", "unknown"],
    ["favorite", ""],
  ])("rejects invalid repeated rule values %j", async (...rules) => {
    const formData = validFormData([]);
    for (const rule of rules) formData.append("eligibilityRules", rule);
    const { result, repository } = await confirmWithRepository(formData);

    expect(result).toMatchObject({
      status: "error",
      fieldErrors: { eligibilityRules: "eligibility_invalid" },
    });
    expect(repository.createEventWithAuthorization).not.toHaveBeenCalled();
  });

  it("rejects a grant without status-read capability and preserves all rules", async () => {
    const repository = createRepository();
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });
    const pendingGrants = createMemoryPendingGrantStore();
    pendingGrants.set(SESSION_REFERENCE, {
      creationLinkId: "link-1",
      organizerAccountId: "account-1",
      targetPostId: "post-1",
      instanceConnectionId: "connection-1",
      origin: "https://social.example",
      statusUrl: "https://social.example/@organizer/1",
      sourceMastodonAccountId: "mastodon-account-1",
      sourceMastodonStatusId: "status-1",
      canonicalActorUri: null,
      canonicalStatusUri: null,
      credential: "organizer-access-token",
      scopes: ["read:accounts", "read:blocks"],
      expiresAt: new Date("2026-07-18T02:30:00.000Z"),
    });

    const result = await confirmPublicGiveawayWithDependencies(
      {
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        formData: validFormData(["favorite", "boost", "reply"]),
        now: NOW,
      },
      {
        repository,
        pendingGrants,
        authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
        credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        revalidatePendingGrant: acceptPendingGrant,
        discardPendingGrant,
      },
    );

    expect(result).toMatchObject({
      status: "error",
      code: "eligibility_rule_unavailable",
      values: { eligibilityRules: ["favorite", "boost", "reply"] },
      fieldErrors: {
        eligibilityRules: "eligibility_rule_unavailable",
      },
    });
    expect(repository.upsertConfirmationDraft).toHaveBeenCalledWith(
      expect.objectContaining({
        values: expect.objectContaining({
          eligibilityRules: ["favorite", "boost", "reply"],
        }),
      }),
    );
    expect(repository.createEventWithAuthorization).not.toHaveBeenCalled();
  });

  it("preserves the draft when a migrated link still lacks its Bot binding", async () => {
    const repository = createRepository();
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });
    vi.mocked(repository.findCreationLinkByTokenDigest).mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "post-1",
      organizerAccountId: "account-1",
      instanceConnectionId: "connection-1",
      boundBotAccountId: null,
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: null,
      aiAssistanceAttemptCount: 0,
    });

    const result = await confirmPublicGiveawayWithDependencies(
      {
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        formData: validFormData(["boost", "reply"]),
        now: NOW,
      },
      {
        repository,
        pendingGrants: authorizedPendingGrants(),
        authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
        credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        revalidatePendingGrant: acceptPendingGrant,
        discardPendingGrant,
      },
    );

    expect(result).toMatchObject({
      status: "error",
      code: "confirmation_temporarily_unavailable",
      values: { eligibilityRules: ["boost", "reply"] },
    });
    expect(repository.upsertConfirmationDraft).toHaveBeenCalledOnce();
    expect(repository.createEventWithAuthorization).not.toHaveBeenCalled();
  });

  it("encrypts and commits the pending credential only inside event creation", async () => {
    const repository = createRepository();
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });
    const pendingGrants = createMemoryPendingGrantStore();
    pendingGrants.set(SESSION_REFERENCE, {
      creationLinkId: "link-1",
      organizerAccountId: "account-1",
      targetPostId: "post-1",
      instanceConnectionId: "connection-1",
      origin: "https://social.example",
      statusUrl: "https://social.example/@organizer/1",
      sourceMastodonAccountId: "mastodon-account-1",
      sourceMastodonStatusId: "status-1",
      canonicalActorUri: null,
      canonicalStatusUri: null,
      credential: "organizer-access-token",
      scopes: [
        "read:accounts",
        "read:statuses",
        "read:favourites",
        "read:blocks",
      ],
      expiresAt: new Date("2026-07-18T02:30:00.000Z"),
    });

    const result = await confirmPublicGiveawayWithDependencies(
      {
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        formData: validFormData(),
        now: NOW,
      },
      {
        repository,
        pendingGrants,
        authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
        credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        revalidatePendingGrant: acceptPendingGrant,
        discardPendingGrant,
        createPublicId: () => "public-1",
        createPublicUrl: (publicId) => `/zh-CN/giveaways/${publicId}`,
      },
    );

    expect(result).toEqual({
      status: "success",
      kind: "created",
      publicId: "public-1",
      publicUrl: "/zh-CN/giveaways/public-1",
    });
    expect(repository.createEventWithAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({
        encryptedCredential: expect.not.stringContaining(
          "organizer-access-token",
        ),
        creationLinkId: "link-1",
        authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
        eventPublicationTaskIdempotencyKey: "publish_event_notification:link-1",
        eligibilityRules: ["favorite"],
        winnerCount: 1,
      }),
    );
    expect(pendingGrants.get(SESSION_REFERENCE, NOW)).toBeNull();
  });

  it("revalidates the authoritative remote status and disposes a stale grant", async () => {
    const repository = createRepository();
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });
    const pendingGrants = createMemoryPendingGrantStore();
    const grant = {
      creationLinkId: "link-1",
      organizerAccountId: "account-1",
      targetPostId: "post-1",
      instanceConnectionId: "connection-1",
      credential: "remote-access-token",
      scopes: ["read:accounts", "read:statuses"],
      origin: "https://remote.example",
      canonicalActorUri: "https://remote.example/users/organizer",
      canonicalStatusUri:
        "https://remote.example/users/organizer/statuses/status-1",
      statusUrl: "https://remote.example/@organizer/status-1",
      sourceMastodonAccountId: "home-account-1",
      sourceMastodonStatusId: "home-status-1",
      expiresAt: new Date("2026-07-18T02:30:00.000Z"),
    } as const;
    pendingGrants.set(SESSION_REFERENCE, grant);
    const revalidatePendingGrant = vi
      .fn()
      .mockRejectedValue(new Error("status mismatch"));
    const discardPendingGrant = vi.fn().mockResolvedValue(undefined);

    await expect(
      confirmPublicGiveawayWithDependencies(
        {
          token: TOKEN,
          sessionReference: SESSION_REFERENCE,
          formData: validFormData(),
          now: NOW,
        },
        {
          repository,
          pendingGrants,
          authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
          credentialEncryptionKey:
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
          revalidatePendingGrant,
          discardPendingGrant,
        },
      ),
    ).resolves.toMatchObject({
      status: "error",
      code: "reauthorization_required",
    });

    expect(revalidatePendingGrant).toHaveBeenCalledWith({
      grant,
      visibility: "public",
    });
    expect(discardPendingGrant).toHaveBeenCalledWith(grant);
    expect(pendingGrants.get(SESSION_REFERENCE, NOW)).toBeNull();
    expect(repository.createEventWithAuthorization).not.toHaveBeenCalled();
  });

  it("preserves the valid grant and exact draft on recoverable confirmation failure", async () => {
    const repository = createRepository();
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });
    const pendingGrants = authorizedPendingGrants();
    const revalidatePendingGrant = vi.fn().mockRejectedValue(
      new InstanceOperationError({
        classification: "recoverable_definite",
        code: INSTANCE_FAILURE_CODES.serverUnavailable,
      }),
    );

    const result = await confirmPublicGiveawayWithDependencies(
      {
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        formData: validFormData(),
        now: NOW,
      },
      {
        repository,
        pendingGrants,
        authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
        credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        revalidatePendingGrant,
        discardPendingGrant,
      },
    );

    expect(result).toMatchObject({
      status: "error",
      code: "confirmation_temporarily_unavailable",
    });
    expect(repository.upsertConfirmationDraft).toHaveBeenCalledWith({
      creationLinkId: "link-1",
      organizerAccountId: "account-1",
      values: expect.objectContaining({
        title: "Summer giveaway",
        winnerCount: "1",
      }),
      now: NOW,
    });
    expect(pendingGrants.get(SESSION_REFERENCE, NOW)).not.toBeNull();
    expect(repository.createEventWithAuthorization).not.toHaveBeenCalled();
  });

  it("preserves the draft and requests reauthorization when the grant expired", async () => {
    const repository = createRepository();
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });

    await expect(
      confirmPublicGiveawayWithDependencies(
        {
          token: TOKEN,
          sessionReference: SESSION_REFERENCE,
          formData: validFormData(),
          now: NOW,
        },
        {
          repository,
          pendingGrants: createMemoryPendingGrantStore(),
          authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
          credentialEncryptionKey:
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
          revalidatePendingGrant: acceptPendingGrant,
          discardPendingGrant,
        },
      ),
    ).resolves.toMatchObject({
      status: "error",
      code: "reauthorization_required",
    });
    expect(repository.upsertConfirmationDraft).toHaveBeenCalledOnce();
  });

  it("recovers the stored event after a committed response loss without a pending grant", async () => {
    const repository = createRepository();
    vi.mocked(repository.findCreationLinkByTokenDigest).mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "post-1",
      organizerAccountId: "account-1",
      instanceConnectionId: "connection-1",
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: new Date("2026-07-18T02:01:00.000Z"),
      aiAssistanceAttemptCount: 0,
    });
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });
    vi.mocked(repository.createEventWithAuthorization).mockResolvedValue({
      kind: "already_created",
      event: { eventId: "event-1", publicId: "stored-public-id" },
    });
    const changed = validFormData();
    changed.set("title", "Changed retry title");
    changed.set("winnerCount", "20");

    const result = await confirmPublicGiveawayWithDependencies(
      {
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        formData: changed,
        now: NOW,
      },
      {
        repository,
        pendingGrants: createMemoryPendingGrantStore(),
        authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
        credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        revalidatePendingGrant: acceptPendingGrant,
        discardPendingGrant,
        createPublicId: () => "retry-public-id",
        createPublicUrl: (publicId) => `/zh-CN/giveaways/${publicId}`,
      },
    );

    expect(result).toEqual({
      status: "success",
      kind: "already_created",
      publicId: "stored-public-id",
      publicUrl: "/zh-CN/giveaways/stored-public-id",
    });
    expect(repository.createEventWithAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({
        encryptedCredential: "",
        scopeSet: [],
      }),
    );
  });

  it("ignores blank, invalid, and unsupported retry payload values after a committed creation", async () => {
    const repository = createRepository();
    vi.mocked(repository.findCreationLinkByTokenDigest).mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "post-1",
      organizerAccountId: "account-1",
      instanceConnectionId: "connection-1",
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: new Date("2026-07-18T02:01:00.000Z"),
      aiAssistanceAttemptCount: 2,
    });
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });
    vi.mocked(repository.createEventWithAuthorization).mockResolvedValue({
      kind: "already_created",
      event: { eventId: "event-1", publicId: "stored-public-id" },
    });
    const retry = new FormData();
    retry.set("winnerCount", "not-a-number");
    retry.set("displayTimezone", "invalid/zone");
    retry.set("unsupportedRule", "ignored-on-recovery");

    const result = await confirmPublicGiveawayWithDependencies(
      {
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        formData: retry,
        now: NOW,
      },
      {
        repository,
        pendingGrants: createMemoryPendingGrantStore(),
        authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
        credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        revalidatePendingGrant: acceptPendingGrant,
        discardPendingGrant,
        createPublicUrl: (publicId) => `/zh-CN/giveaways/${publicId}`,
      },
    );

    expect(result).toMatchObject({
      status: "success",
      kind: "already_created",
      publicId: "stored-public-id",
    });
    expect(repository.createEventWithAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({
        encryptedCredential: "",
        scopeSet: [],
      }),
    );
  });

  it("maps a used link without its event to an integrity failure", async () => {
    const repository = createRepository();
    vi.mocked(repository.findCreationLinkByTokenDigest).mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "post-1",
      organizerAccountId: "account-1",
      instanceConnectionId: "connection-1",
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: new Date("2026-07-18T02:01:00.000Z"),
      aiAssistanceAttemptCount: 0,
    });
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });
    vi.mocked(repository.createEventWithAuthorization).mockRejectedValue(
      new Error("CREATION_LINK_INTEGRITY_ERROR"),
    );

    const result = await confirmPublicGiveawayWithDependencies(
      {
        token: TOKEN,
        sessionReference: SESSION_REFERENCE,
        formData: validFormData(),
        now: NOW,
      },
      {
        repository,
        pendingGrants: createMemoryPendingGrantStore(),
        authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
        credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        revalidatePendingGrant: acceptPendingGrant,
        discardPendingGrant,
        createPublicUrl: (publicId) => `/zh-CN/giveaways/${publicId}`,
      },
    );

    expect(result).toMatchObject({
      status: "error",
      code: "integrity_failure",
    });
  });
});

function validFormData(rules: readonly string[] = ["favorite"]): FormData {
  const formData = new FormData();
  formData.set("deadline", "2026-07-18T10:10");
  formData.set("displayTimezone", "Asia/Shanghai");
  formData.set("winnerCount", "1");
  formData.set("title", "Summer giveaway");
  for (const rule of rules) formData.append("eligibilityRules", rule);
  return formData;
}

async function confirm(formData: FormData) {
  return (await confirmWithRepository(formData)).result;
}

async function confirmWithRepository(formData: FormData) {
  const repository = createRepository();
  vi.mocked(repository.findWebSession).mockResolvedValue({
    organizerAccountId: "account-1",
  });
  const pendingGrants = createMemoryPendingGrantStore();
  pendingGrants.set(SESSION_REFERENCE, {
    creationLinkId: "link-1",
    organizerAccountId: "account-1",
    targetPostId: "post-1",
    instanceConnectionId: "connection-1",
    origin: "https://social.example",
    statusUrl: "https://social.example/@organizer/1",
    sourceMastodonAccountId: "mastodon-account-1",
    sourceMastodonStatusId: "status-1",
    canonicalActorUri: null,
    canonicalStatusUri: null,
    credential: "organizer-access-token",
    scopes: [
      "read:accounts",
      "read:statuses",
      "read:favourites",
      "read:blocks",
    ],
    expiresAt: new Date("2026-07-18T02:30:00.000Z"),
  });

  const result = await confirmPublicGiveawayWithDependencies(
    {
      token: TOKEN,
      sessionReference: SESSION_REFERENCE,
      formData,
      now: NOW,
    },
    {
      repository,
      pendingGrants,
      authorizationCheckLeadTimeMs: AUTHORIZATION_CHECK_LEAD_TIME_MS,
      credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      revalidatePendingGrant: acceptPendingGrant,
      discardPendingGrant,
      createPublicId: () => "public-1",
      createPublicUrl: (publicId) => `/zh-CN/giveaways/${publicId}`,
    },
  );
  return { result, repository };
}

function authorizedAssistanceRepository(): CreationFlowRepository {
  const repository = createRepository();
  vi.mocked(repository.findWebSession).mockResolvedValue({
    organizerAccountId: "account-1",
  });
  vi.mocked(repository.reserveAiAssistanceAttempt).mockResolvedValue({
    kind: "reserved",
    creationLinkId: "link-1",
    targetPostId: "post-1",
    attemptNumber: 1,
    attemptsRemaining: 4,
  });
  return repository;
}

function authorizedPendingGrants() {
  const pendingGrants = createMemoryPendingGrantStore();
  pendingGrants.set(SESSION_REFERENCE, {
    creationLinkId: "link-1",
    organizerAccountId: "account-1",
    targetPostId: "post-1",
    instanceConnectionId: "connection-1",
    origin: "https://social.example",
    statusUrl: "https://social.example/@organizer/1",
    sourceMastodonAccountId: "mastodon-account-1",
    sourceMastodonStatusId: "status-1",
    canonicalActorUri: null,
    canonicalStatusUri: null,
    credential: "organizer-access-token",
    scopes: [
      "read:accounts",
      "read:statuses",
      "read:favourites",
      "read:blocks",
    ],
    expiresAt: new Date("2026-07-18T02:30:00.000Z"),
  });
  return pendingGrants;
}

function enabledModelConfiguration() {
  return {
    state: "enabled" as const,
    baseUrl: "https://model.example/v1",
    token: "secret-token",
    model: "model-name",
    maxRequestsPerCreationLink: 5,
    timeoutMs: 15_000,
  };
}

function validAssistanceRequest() {
  return {
    requestId: 1,
    disclosureAccepted: true,
    selectedTimezone: "Asia/Shanghai",
    fields: {
      title: { revision: 0, provenance: "empty" as const },
      deadline: { revision: 0, provenance: "empty" as const },
      winnerCount: { revision: 0, provenance: "empty" as const },
      displayTimezone: { revision: 1, provenance: "automatic" as const },
      eligibilityRules: { revision: 0, provenance: "empty" as const },
    },
  };
}

function fullProposal() {
  return {
    title: { disposition: "explicit" as const, value: "周末抽奖" },
    deadline: { disposition: "explicit" as const, value: "2026-07-19T12:00" },
    winnerCount: { disposition: "explicit" as const, value: 2 },
    timezone: { disposition: "explicit" as const, value: "Asia/Shanghai" },
    eligibilityRules: { disposition: "explicit" as const, value: ["favorite"] },
  };
}
