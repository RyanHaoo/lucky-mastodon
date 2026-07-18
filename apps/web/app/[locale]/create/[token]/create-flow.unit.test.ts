import { getWebMessages } from "@lucky-mastodon/i18n/web";
import { beforeEach, describe, expect, it, vi } from "vitest";

import {
  type CreationFlowRepository,
  completeMastodonOAuth,
  confirmPublicGiveawayWithDependencies,
  createMemoryOAuthAttemptStore,
  createMemoryPendingGrantStore,
  loadCreationFlow,
  type MastodonOAuthClient,
  startMastodonOAuth,
} from "./create-flow";

const NOW = new Date("2026-07-18T02:00:00.000Z");
const TOKEN = "creation-token";
const SESSION_REFERENCE = "session-reference";

function createRepository(): CreationFlowRepository {
  return {
    findValidCreationLink: vi.fn().mockResolvedValue({
      creationLinkId: "link-1",
      targetPostId: "post-1",
      organizerAccountId: "account-1",
      expiresAt: new Date("2026-07-19T02:00:00.000Z"),
      usedAt: null,
    }),
    findTargetPost: vi.fn().mockResolvedValue({
      targetPostId: "post-1",
      instanceOrigin: "https://social.example",
      mastodonStatusId: "status-1",
      url: "https://social.example/@organizer/1",
      authorAccountId: "account-1",
      contentSnapshot: "Giveaway post",
      visibility: "public",
    }),
    findAccount: vi.fn().mockResolvedValue({
      accountId: "account-1",
      instanceOrigin: "https://social.example",
      mastodonAccountId: "mastodon-account-1",
      acct: "organizer",
    }),
    findWebSession: vi.fn().mockResolvedValue(null),
    createWebSession: vi.fn().mockResolvedValue({ sessionId: "session-1" }),
    createEventWithAuthorization: vi.fn().mockResolvedValue({
      eventId: "event-1",
      publicId: "public-1",
    }),
  };
}

function createOAuthClient(): MastodonOAuthClient {
  return {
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

    expect(repository.findValidCreationLink).toHaveBeenCalledWith(
      expect.not.stringContaining(TOKEN),
      NOW,
    );
  });

  it("rejects expired, used, or unknown tokens without exposing ownership", async () => {
    const repository = createRepository();
    vi.mocked(repository.findValidCreationLink).mockResolvedValue(null);

    await expect(
      loadCreationFlow({
        token: TOKEN,
        now: NOW,
        repository,
        pendingGrants: createMemoryPendingGrantStore(),
      }),
    ).resolves.toEqual({ status: "invalid_link" });
  });
});

describe("same-instance OAuth", () => {
  let repository: CreationFlowRepository;
  let oauthClient: MastodonOAuthClient;

  beforeEach(() => {
    repository = createRepository();
    oauthClient = createOAuthClient();
  });

  it("starts authorization with PKCE for a valid same-instance link", async () => {
    const attempts = createMemoryOAuthAttemptStore();

    const result = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        oauthClient,
        attempts,
        mastodonOrigin: "https://social.example",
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
        oauthClient,
        attempts,
        mastodonOrigin: "https://social.example",
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");

    const callback = await completeMastodonOAuth(
      { state: started.state, code: "authorization-code", now: NOW },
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

  it("returns a recoverable localized failure for a denied callback", async () => {
    const attempts = createMemoryOAuthAttemptStore();
    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        oauthClient,
        attempts,
        mastodonOrigin: "https://social.example",
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");

    const result = await completeMastodonOAuth(
      { state: started.state, error: "access_denied", now: NOW },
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

  it("rejects an authorized account that is not the target-post author", async () => {
    vi.mocked(oauthClient.verifyCredentials).mockResolvedValue({ id: "other" });
    const attempts = createMemoryOAuthAttemptStore();
    const started = await startMastodonOAuth(
      { creationToken: TOKEN, locale: "zh-CN", now: NOW },
      {
        repository,
        oauthClient,
        attempts,
        mastodonOrigin: "https://social.example",
      },
    );
    if (!started.ok) throw new Error("Expected OAuth start to succeed");

    const result = await completeMastodonOAuth(
      { state: started.state, code: "authorization-code", now: NOW },
      {
        repository,
        oauthClient,
        attempts,
        pendingGrants: createMemoryPendingGrantStore(),
      },
    );

    expect(result).toMatchObject({ ok: false, code: "author_mismatch" });
    expect(repository.createWebSession).not.toHaveBeenCalled();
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

  it("encrypts and commits the pending credential only inside event creation", async () => {
    const repository = createRepository();
    vi.mocked(repository.findWebSession).mockResolvedValue({
      organizerAccountId: "account-1",
    });
    const pendingGrants = createMemoryPendingGrantStore();
    pendingGrants.set(SESSION_REFERENCE, {
      creationLinkId: "link-1",
      organizerAccountId: "account-1",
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
        credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
        createPublicId: () => "public-1",
      },
    );

    expect(result).toEqual({ status: "success", publicId: "public-1" });
    expect(repository.createEventWithAuthorization).toHaveBeenCalledWith(
      expect.objectContaining({
        encryptedCredential: expect.not.stringContaining(
          "organizer-access-token",
        ),
        creationLinkId: "link-1",
        eventPublicationTaskIdempotencyKey: "publish_event_notification:link-1",
        winnerCount: 1,
      }),
    );
    expect(pendingGrants.get(SESSION_REFERENCE, NOW)).toBeNull();
  });
});

function validFormData(): FormData {
  const formData = new FormData();
  formData.set("deadline", "2026-07-18T10:10");
  formData.set("displayTimezone", "Asia/Shanghai");
  formData.set("winnerCount", "1");
  formData.set("title", "Summer giveaway");
  formData.set("eligibilityRule", "favorite_only");
  return formData;
}

async function confirm(formData: FormData) {
  const repository = createRepository();
  vi.mocked(repository.findWebSession).mockResolvedValue({
    organizerAccountId: "account-1",
  });
  const pendingGrants = createMemoryPendingGrantStore();
  pendingGrants.set(SESSION_REFERENCE, {
    creationLinkId: "link-1",
    organizerAccountId: "account-1",
    credential: "organizer-access-token",
    scopes: [
      "read:accounts",
      "read:statuses",
      "read:favourites",
      "read:blocks",
    ],
    expiresAt: new Date("2026-07-18T02:30:00.000Z"),
  });

  return confirmPublicGiveawayWithDependencies(
    {
      token: TOKEN,
      sessionReference: SESSION_REFERENCE,
      formData,
      now: NOW,
    },
    {
      repository,
      pendingGrants,
      credentialEncryptionKey: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
      createPublicId: () => "public-1",
    },
  );
}
