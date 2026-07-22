import { describe, expect, it, vi } from "vitest";
import {
  type CreationFlowRepository,
  completeMastodonOAuth,
  createMemoryOAuthAttemptStore,
  createMemoryPendingGrantStore,
  type MastodonOAuthClient,
} from "@/app/[locale]/create/[token]/create-flow";
import {
  classifyRenewalOAuthFailure,
  loadRenewalFlow,
  startMastodonRenewal,
} from "./renewal-flow";

const now = new Date("2030-01-01T00:00:00.000Z");

type RenewalRepository = CreationFlowRepository &
  Required<
    Pick<
      CreationFlowRepository,
      | "findAuthorizationRenewalContextByTokenDigest"
      | "replaceEventAuthorizationFromRenewal"
    >
  >;

function repository(): RenewalRepository {
  return {
    findValidCreationLink: vi.fn(),
    findCreationLinkByTokenDigest: vi.fn(),
    findTargetPost: vi.fn(),
    findAccount: vi.fn(),
    findWebSession: vi.fn(),
    createWebSession: vi.fn(),
    createEventWithAuthorization: vi.fn(),
    reserveAiAssistanceAttempt: vi.fn(),
    findAuthorizationRenewalContextByTokenDigest: vi.fn().mockResolvedValue({
      link: {
        renewalLinkId: "renewal-1",
        eventId: "event-1",
        organizerAccountId: "organizer-1",
        oauthRegistrationId: "registration-1",
        expiresAt: new Date("2030-01-01T01:00:00.000Z"),
        usedAt: null,
      },
      event: {
        state: "active",
        deadlineAt: new Date("2030-01-01T02:00:00.000Z"),
      },
      authorization: {
        instanceOrigin: "https://remote.example",
        oauthRegistrationId: "registration-1",
        credentialState: "active",
      },
      organizer: {
        accountId: "organizer-1",
        instanceOrigin: "https://bot.example",
        mastodonAccountId: "bot-copy",
        acct: "organizer@remote.example",
        canonicalActorUri: "https://remote.example/users/organizer",
        homeInstanceOrigin: "https://remote.example",
        homeMastodonAccountId: "home-organizer",
      },
      registration: {
        registrationId: "registration-1",
        instanceOrigin: "https://remote.example",
        status: "active",
      },
    }),
    replaceEventAuthorizationFromRenewal: vi.fn(),
  };
}

describe("renewal flow", () => {
  it.each([
    ["instance_origin_blocked", "blocked"],
    ["oauth_denied", "denied"],
    ["author_mismatch", "identityMismatch"],
    ["target_mismatch", "identityMismatch"],
    ["insufficient_scope", "incompatible"],
    ["renewal_expired", "expired"],
    ["renewal_already_used", "alreadyUsed"],
    ["invalid_state", "restart"],
    ["browser_binding_mismatch", "restart"],
    ["renewal_failed", "failed"],
  ] as const)("maps %s to accessible recovery copy %s", (code, messageKey) => {
    expect(classifyRenewalOAuthFailure(code)).toBe(messageKey);
  });

  it("loads an exact active event binding and starts a browser-bound renewal attempt", async () => {
    const repo = repository();
    const oauthClient: MastodonOAuthClient = {
      requiredScopes: ["read:accounts"],
      createAuthorizationUrl: vi.fn(
        ({ state }) => `https://remote.example/oauth/authorize?state=${state}`,
      ),
      exchangeCode: vi.fn(),
      verifyCredentials: vi.fn(),
    };
    const attempts = createMemoryOAuthAttemptStore();
    await expect(
      loadRenewalFlow({ token: "renewal-token", now, repository: repo }),
    ).resolves.toEqual({
      status: "available",
      organizerAcct: "organizer@remote.example",
    });
    const result = await startMastodonRenewal(
      { renewalToken: "renewal-token", locale: "zh-CN", now },
      {
        repository: repo,
        resolveOAuthClient: vi.fn().mockResolvedValue(oauthClient),
        attempts,
      },
    );
    expect(result).toMatchObject({ ok: true });
    if (!result.ok) throw new Error("Expected OAuth start");
    expect(
      attempts.consume(result.state, result.browserNonce, now),
    ).toMatchObject({
      kind: "ok",
      attempt: {
        purpose: "renewal",
        renewalLinkId: "renewal-1",
        eventId: "event-1",
        expectedHomeMastodonAccountId: "home-organizer",
      },
    });
  });

  it("atomically replaces a valid renewal credential without creating a web session", async () => {
    const repo = repository();
    vi.mocked(repo.replaceEventAuthorizationFromRenewal).mockResolvedValue(
      true,
    );
    const oauthClient: MastodonOAuthClient = {
      requiredScopes: ["read:accounts", "read:statuses"],
      createAuthorizationUrl: vi.fn(
        ({ state }) => `https://remote.example/oauth/authorize?state=${state}`,
      ),
      exchangeCode: vi.fn().mockResolvedValue({
        accessToken: "new-remote-token",
        scopes: ["read:statuses", "read:accounts"],
      }),
      verifyCredentials: vi.fn().mockResolvedValue({
        id: "home-organizer",
        canonicalActorUri: "https://remote.example/users/organizer",
      }),
      revoke: vi.fn(),
    };
    const attempts = createMemoryOAuthAttemptStore();
    const start = await startMastodonRenewal(
      { renewalToken: "renewal-token", locale: "zh-CN", now },
      {
        repository: repo,
        resolveOAuthClient: vi.fn().mockResolvedValue(oauthClient),
        attempts,
      },
    );
    if (!start.ok) throw new Error("Expected OAuth start");

    const result = await completeMastodonOAuth(
      {
        state: start.state,
        code: "code-1",
        browserNonce: start.browserNonce,
        now,
      },
      {
        repository: repo,
        oauthClient,
        attempts,
        pendingGrants: createMemoryPendingGrantStore(),
        credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      },
    );

    expect(result).toEqual({
      ok: true,
      redirectPath: "/zh-CN/renew/renewal-token?renewalSuccess=1",
      expiresAt: now,
    });
    expect(repo.replaceEventAuthorizationFromRenewal).toHaveBeenCalledWith(
      expect.objectContaining({
        organizerAccountId: "organizer-1",
        oauthRegistrationId: "registration-1",
        scopeSet: ["read:accounts", "read:statuses"],
        encryptedCredential: expect.not.stringContaining("new-remote-token"),
      }),
    );
    expect(repo.createWebSession).not.toHaveBeenCalled();
  });

  it("revokes a wrong-account grant and leaves authorization unchanged", async () => {
    const repo = repository();
    const oauthClient: MastodonOAuthClient = {
      requiredScopes: ["read:accounts"],
      createAuthorizationUrl: vi.fn(
        ({ state }) => `https://remote.example/oauth/authorize?state=${state}`,
      ),
      exchangeCode: vi.fn().mockResolvedValue({
        accessToken: "wrong-account-token",
        scopes: ["read:accounts"],
      }),
      verifyCredentials: vi.fn().mockResolvedValue({
        id: "another-home-account",
        canonicalActorUri: "https://remote.example/users/someone-else",
      }),
      revoke: vi.fn(),
    };
    const attempts = createMemoryOAuthAttemptStore();
    const start = await startMastodonRenewal(
      { renewalToken: "renewal-token", locale: "zh-CN", now },
      {
        repository: repo,
        resolveOAuthClient: vi.fn().mockResolvedValue(oauthClient),
        attempts,
      },
    );
    if (!start.ok) throw new Error("Expected OAuth start");

    await expect(
      completeMastodonOAuth(
        {
          state: start.state,
          code: "wrong-account-code",
          browserNonce: start.browserNonce,
          now,
        },
        {
          repository: repo,
          oauthClient,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
          credentialEncryptionKey:
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
      ),
    ).resolves.toEqual({
      ok: false,
      code: "author_mismatch",
      redirectPath: "/zh-CN/renew/renewal-token",
    });
    expect(oauthClient.revoke).toHaveBeenCalledWith("wrong-account-token");
    expect(repo.replaceEventAuthorizationFromRenewal).not.toHaveBeenCalled();
    expect(repo.createWebSession).not.toHaveBeenCalled();
  });

  it("refuses a callback after the event origin binding changes", async () => {
    const repo = repository();
    const oauthClient: MastodonOAuthClient = {
      requiredScopes: ["read:accounts"],
      createAuthorizationUrl: vi.fn(
        ({ state }) => `https://remote.example/oauth/authorize?state=${state}`,
      ),
      exchangeCode: vi.fn(),
      verifyCredentials: vi.fn(),
      revoke: vi.fn(),
    };
    const attempts = createMemoryOAuthAttemptStore();
    const start = await startMastodonRenewal(
      { renewalToken: "renewal-token", locale: "zh-CN", now },
      {
        repository: repo,
        resolveOAuthClient: vi.fn().mockResolvedValue(oauthClient),
        attempts,
      },
    );
    if (!start.ok) throw new Error("Expected OAuth start");
    const context =
      await repo.findAuthorizationRenewalContextByTokenDigest("ignored");
    if (!context) throw new Error("Expected renewal context");
    vi.mocked(
      repo.findAuthorizationRenewalContextByTokenDigest,
    ).mockResolvedValue({
      ...context,
      authorization: {
        ...context.authorization,
        instanceOrigin: "https://changed.example",
      },
    });

    await expect(
      completeMastodonOAuth(
        {
          state: start.state,
          code: "code-after-origin-change",
          browserNonce: start.browserNonce,
          now,
        },
        {
          repository: repo,
          oauthClient,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
          credentialEncryptionKey:
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
      ),
    ).resolves.toEqual({
      ok: false,
      code: "renewal_not_available",
      redirectPath: "/zh-CN/renew/renewal-token",
    });
    expect(oauthClient.exchangeCode).not.toHaveBeenCalled();
    expect(repo.replaceEventAuthorizationFromRenewal).not.toHaveBeenCalled();
  });

  it.each([
    ["already_used", { usedAt: now }],
    ["expired", { expiresAt: now }],
  ] as const)(
    "returns %s for an unavailable one-time link",
    async (status, link) => {
      const repo = repository();
      const context =
        await repo.findAuthorizationRenewalContextByTokenDigest("ignored");
      if (!context) throw new Error("Expected renewal context");
      vi.mocked(
        repo.findAuthorizationRenewalContextByTokenDigest,
      ).mockResolvedValue({
        ...context,
        link: { ...context.link, ...link },
      });
      await expect(
        loadRenewalFlow({ token: "token", now, repository: repo }),
      ).resolves.toEqual({ status });
    },
  );

  it("stops at a prospective operator block", async () => {
    await expect(
      loadRenewalFlow({
        token: "token",
        now,
        repository: repository(),
        blockedMastodonOrigins: new Set(["https://remote.example"]),
      }),
    ).resolves.toEqual({ status: "blocked" });
  });
});
