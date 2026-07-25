import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import {
  type CreationFlowRepository,
  completeMastodonOAuth,
  createMemoryOAuthAttemptStore,
  createMemoryPendingGrantStore,
  type MastodonOAuthClient,
} from "@/app/[locale]/create/[token]/create-flow";
import { RenewalFeedback } from "./feedback";
import {
  classifyRenewalOAuthFailure,
  loadRenewalFlow,
  startMastodonRenewal,
} from "./renewal-flow";

const now = new Date("2030-01-01T00:00:00.000Z");
const origins = ["https://bot.example", "https://other.example"] as const;

function repository(origin: string = origins[1]): CreationFlowRepository {
  return {
    findValidCreationLink: vi.fn(),
    findCreationLinkByTokenDigest: vi.fn(),
    findTargetPost: vi.fn(),
    findAccount: vi.fn(),
    findAccountRepresentation: vi
      .fn()
      .mockImplementation(async ({ mastodonAccountId }) =>
        mastodonAccountId === "source-organizer"
          ? {
              account: { accountId: "organizer-1" },
              representation: { mastodonAccountId },
            }
          : null,
      ),
    findAccountRepresentationForConnection: vi.fn().mockResolvedValue({
      account: { accountId: "organizer-1" },
      representation: { mastodonAccountId: "source-organizer" },
    }),
    findTargetPostRepresentation: vi.fn(),
    findTargetPostRepresentationForConnection: vi.fn(),
    findWebSession: vi.fn(),
    createWebSession: vi.fn(),
    upsertConfirmationDraft: vi.fn(),
    findConfirmationDraft: vi.fn(),
    deleteConfirmationDraft: vi.fn(),
    bindResolvedInstanceRepresentations: vi.fn(),
    upsertAccountIdentity: vi.fn(),
    createEventWithAuthorization: vi.fn(),
    reserveAiAssistanceAttempt: vi.fn(),
    findAuthorizationRenewalContextByTokenDigest: vi.fn().mockResolvedValue({
      link: {
        renewalLinkId: "renewal-1",
        eventId: "event-1",
        organizerAccountId: "organizer-1",
        instanceConnectionId: "connection-1",
        expiresAt: new Date("2030-01-01T01:00:00.000Z"),
        usedAt: null,
      },
      event: {
        state: "active",
        deadlineAt: new Date("2030-01-01T02:00:00.000Z"),
      },
      authorization: {
        instanceConnectionId: "connection-1",
        credentialState: "active",
      },
      organizer: {
        accountId: "organizer-1",
        acct: `organizer@${new URL(origin).hostname}`,
        canonicalActorUri: `${origin}/users/organizer`,
      },
      connection: {
        instanceConnectionId: "connection-1",
        instanceOrigin: origin,
        status: "active",
      },
    }),
    replaceEventAuthorizationFromRenewal: vi.fn(),
  };
}

function oauthClient(origin: string): MastodonOAuthClient {
  return {
    origin,
    requiredScopes: ["read:accounts", "read:statuses"],
    statusResolutionScopes: ["read:accounts", "read:search", "read:statuses"],
    createAuthorizationUrl: vi.fn(
      ({ state }) => `${origin}/oauth/authorize?state=${state}`,
    ),
    exchangeCode: vi.fn().mockResolvedValue({
      accessToken: "replacement-token",
      scopes: ["read:statuses", "read:accounts"],
    }),
    verifyCredentials: vi.fn().mockResolvedValue({
      id: "source-organizer",
      canonicalActorUri: `${origin}/users/organizer`,
    }),
    resolveStatus: vi.fn(),
    revoke: vi.fn(),
  };
}

async function start(
  repo: CreationFlowRepository,
  client: MastodonOAuthClient,
) {
  const attempts = createMemoryOAuthAttemptStore();
  const resolveInstanceOAuthClient = vi.fn().mockResolvedValue(client);
  const result = await startMastodonRenewal(
    { renewalToken: "renewal-token", locale: "zh-CN", now },
    { repository: repo, resolveInstanceOAuthClient, attempts },
  );
  if (!result.ok) throw new Error(`Expected OAuth start: ${result.code}`);
  expect(resolveInstanceOAuthClient).toHaveBeenCalledWith("connection-1");
  return { attempts, result };
}

describe("renewal flow", () => {
  it.each([
    ["instance_origin_blocked", "blocked"],
    ["instance_destination_unsafe", "unsafe"],
    ["instance_incompatible", "incompatible"],
    ["instance_unreachable", "unavailable"],
    ["instance_response_invalid", "malformed"],
    ["oauth_denied", "denied"],
    ["identity_mismatch", "identityMismatch"],
    ["target_mismatch", "identityMismatch"],
    ["insufficient_scope", "incompatible"],
    ["renewal_expired", "expired"],
    ["renewal_already_used", "alreadyUsed"],
    ["invalid_state", "restart"],
    ["browser_binding_mismatch", "restart"],
    ["renewal_failed", "failed"],
  ] as const)("maps %s to recovery copy %s", (code, messageKey) => {
    expect(classifyRenewalOAuthFailure(code)).toBe(messageKey);
    const message = getWebMessages("zh-CN").PublicGiveaway.renewal[messageKey];
    expect(message).toBeTruthy();
    expect(message).not.toMatch(
      /https?:\/\/|client[_ -]?secret|access[_ -]?token/i,
    );
  });

  it("collapses unknown provider detail to a stable failure message", () => {
    expect(classifyRenewalOAuthFailure("provider_body=secret")).toBe("failed");
  });

  it("associates the renewal stopping-state heading and recovery description", () => {
    const html = renderToStaticMarkup(
      createElement(RenewalFeedback, {
        kind: "error",
        title: "无法恢复授权",
        message: "请稍后重试。",
      }),
    );

    expect(html).toContain('role="alert"');
    expect(html).toContain('aria-labelledby="renewal-feedback-title"');
    expect(html).toContain('aria-describedby="renewal-feedback-description"');
    expect(html).toContain('id="renewal-feedback-title"');
    expect(html).toContain('id="renewal-feedback-description"');
  });

  it.each(origins)(
    "runs the same one-time renewal contract for %s",
    async (origin) => {
      const repo = repository(origin);
      vi.mocked(repo.replaceEventAuthorizationFromRenewal).mockResolvedValue(
        true,
      );
      const client = oauthClient(origin);
      await expect(
        loadRenewalFlow({ token: "renewal-token", now, repository: repo }),
      ).resolves.toEqual({
        status: "available",
        organizerAcct: `organizer@${new URL(origin).hostname}`,
      });
      const { attempts, result: started } = await start(repo, client);
      expect(client.createAuthorizationUrl).toHaveBeenCalledWith(
        expect.objectContaining({
          scopes: ["read:accounts", "read:statuses"],
        }),
      );

      const completed = await completeMastodonOAuth(
        {
          state: started.state,
          code: "authorization-code",
          browserNonce: started.browserNonce,
          now,
        },
        {
          repository: repo,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
          credentialEncryptionKey:
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
      );

      expect(completed).toEqual({
        ok: true,
        redirectPath: "/zh-CN/renew/renewal-token?renewalSuccess=1",
        expiresAt: now,
      });
      expect(repo.replaceEventAuthorizationFromRenewal).toHaveBeenCalledWith(
        expect.objectContaining({
          organizerAccountId: "organizer-1",
          instanceConnectionId: "connection-1",
          scopeSet: ["read:accounts", "read:statuses"],
          encryptedCredential: expect.not.stringContaining("replacement-token"),
        }),
      );
      expect(repo.createWebSession).not.toHaveBeenCalled();
    },
  );

  it("keeps renewal purpose and event binding isolated from creation attempts", async () => {
    const repo = repository();
    const client = oauthClient(origins[1]);
    const { attempts, result: started } = await start(repo, client);

    const consumed = attempts.consume(started.state, started.browserNonce, now);
    expect(consumed).toMatchObject({
      kind: "ok",
      attempt: {
        purpose: "renewal",
        renewalLinkId: "renewal-1",
        eventId: "event-1",
        instanceConnectionId: "connection-1",
        organizerAccountId: "organizer-1",
      },
    });
    if (consumed.kind !== "ok") throw new Error("Expected bound attempt");
    expect(consumed.attempt).not.toHaveProperty("creationLinkId");
    expect(consumed.attempt).not.toHaveProperty("targetPostId");
  });

  it("falls back to the exact connection representation when actor URI is unavailable", async () => {
    const repo = repository();
    const context =
      await repo.findAuthorizationRenewalContextByTokenDigest("ignored");
    if (!context) throw new Error("Expected renewal context");
    vi.mocked(
      repo.findAuthorizationRenewalContextByTokenDigest,
    ).mockResolvedValue({
      ...context,
      organizer: { ...context.organizer, canonicalActorUri: null },
    });
    vi.mocked(repo.replaceEventAuthorizationFromRenewal).mockResolvedValue(
      true,
    );
    const client = oauthClient(origins[1]);
    vi.mocked(client.verifyCredentials).mockResolvedValue({
      id: "source-organizer",
      canonicalActorUri: null,
    });
    const { attempts, result: started } = await start(repo, client);

    await expect(
      completeMastodonOAuth(
        {
          state: started.state,
          code: "authorization-code",
          browserNonce: started.browserNonce,
          now,
        },
        {
          repository: repo,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
          credentialEncryptionKey:
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
      ),
    ).resolves.toMatchObject({ ok: true });
    expect(repo.findAccountRepresentationForConnection).toHaveBeenCalledWith({
      accountId: "organizer-1",
      instanceConnectionId: "connection-1",
    });
  });

  it("revokes a wrong-account grant without replacing authorization", async () => {
    const repo = repository();
    const client = oauthClient(origins[1]);
    vi.mocked(client.verifyCredentials).mockResolvedValue({
      id: "another-account",
      canonicalActorUri: `${origins[1]}/users/someone-else`,
    });
    const { attempts, result: started } = await start(repo, client);

    await expect(
      completeMastodonOAuth(
        {
          state: started.state,
          code: "wrong-account-code",
          browserNonce: started.browserNonce,
          now,
        },
        {
          repository: repo,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
          credentialEncryptionKey:
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
      ),
    ).resolves.toEqual({
      ok: false,
      code: "identity_mismatch",
      redirectPath: "/zh-CN/renew/renewal-token",
    });
    expect(client.revoke).toHaveBeenCalledWith("replacement-token");
    expect(repo.replaceEventAuthorizationFromRenewal).not.toHaveBeenCalled();
  });

  it("refuses a swapped connection callback before token exchange", async () => {
    const repo = repository();
    const client = oauthClient(origins[1]);
    const { attempts, result: started } = await start(repo, client);
    const context =
      await repo.findAuthorizationRenewalContextByTokenDigest("ignored");
    if (!context) throw new Error("Expected renewal context");
    vi.mocked(
      repo.findAuthorizationRenewalContextByTokenDigest,
    ).mockResolvedValue({
      ...context,
      authorization: {
        ...context.authorization,
        instanceConnectionId: "connection-swapped",
      },
    });

    await expect(
      completeMastodonOAuth(
        {
          state: started.state,
          code: "authorization-code",
          browserNonce: started.browserNonce,
          now,
        },
        {
          repository: repo,
          attempts,
          pendingGrants: createMemoryPendingGrantStore(),
          credentialEncryptionKey:
            "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        },
      ),
    ).resolves.toMatchObject({ ok: false, code: "renewal_not_available" });
    expect(client.exchangeCode).not.toHaveBeenCalled();
  });

  it("consumes state once and rejects a replay", async () => {
    const repo = repository();
    vi.mocked(repo.replaceEventAuthorizationFromRenewal).mockResolvedValue(
      true,
    );
    const client = oauthClient(origins[1]);
    const { attempts, result: started } = await start(repo, client);
    const callback = {
      state: started.state,
      code: "authorization-code",
      browserNonce: started.browserNonce,
      now,
    };
    const dependencies = {
      repository: repo,
      attempts,
      pendingGrants: createMemoryPendingGrantStore(),
      credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    };

    await expect(
      completeMastodonOAuth(callback, dependencies),
    ).resolves.toMatchObject({
      ok: true,
    });
    await expect(
      completeMastodonOAuth(callback, dependencies),
    ).resolves.toEqual({
      ok: false,
      code: "invalid_state",
      redirectPath: "/zh-CN/create/invalid",
    });
  });

  it.each([
    ["wrong browser", "wrong-browser", now, "browser_binding_mismatch"],
    [
      "expired attempt",
      undefined,
      new Date(now.getTime() + 11 * 60 * 1_000),
      "invalid_state",
    ],
  ] as const)(
    "rejects a %s callback",
    async (_case, nonce, callbackNow, code) => {
      const repo = repository();
      const client = oauthClient(origins[1]);
      const { attempts, result: started } = await start(repo, client);

      await expect(
        completeMastodonOAuth(
          {
            state: started.state,
            code: "authorization-code",
            browserNonce: nonce ?? started.browserNonce,
            now: callbackNow,
          },
          {
            repository: repo,
            attempts,
            pendingGrants: createMemoryPendingGrantStore(),
            credentialEncryptionKey:
              "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
          },
        ),
      ).resolves.toMatchObject({ ok: false, code });
      expect(client.exchangeCode).not.toHaveBeenCalled();
    },
  );

  it.each([
    ["already_used", { usedAt: now }],
    ["expired", { expiresAt: now }],
  ] as const)("returns %s for an unavailable link", async (status, link) => {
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
  });

  it("stops renewal when the bound origin is newly blocked", async () => {
    await expect(
      loadRenewalFlow({
        token: "token",
        now,
        repository: repository(),
        blockedMastodonOrigins: new Set([origins[1]]),
      }),
    ).resolves.toEqual({ status: "blocked" });
  });
});
