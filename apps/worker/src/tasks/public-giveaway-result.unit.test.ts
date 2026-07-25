import {
  INSTANCE_FAILURE_CODES,
  InstanceOperationError,
} from "@lucky-mastodon/mastodon";
import { describe, expect, it, vi } from "vitest";
import {
  createClosePublicGiveawayHandler,
  createFinalizePublicGiveawaySnapshotHandler,
  createFreezeFavoriteCandidatesHandler,
  createPublishEventFailureHandler,
  createPublishResultNotificationHandler,
  createWaitPublicRandomnessHandler,
  type PublicGiveawayResultRepository,
} from "./public-giveaway-result.js";

const now = new Date("2030-01-01T01:00:01.000Z");

function createRepository(): PublicGiveawayResultRepository {
  return {
    findEvent: vi.fn(),
    findTargetPost: vi.fn(),
    findAccount: vi.fn(),
    findEventAuthorization: vi.fn(),
    findAccountRepresentationForConnection: vi.fn(),
    findTargetPostRepresentationForConnection: vi.fn(),
    findCandidateSnapshot: vi.fn(),
    startCandidateFreeze: vi.fn(),
    persistFreezePage: vi.fn(),
    listEligibleCandidateInputs: vi.fn(),
    completeCandidateSnapshot: vi.fn(),
    failCandidateFreeze: vi.fn(),
    deferCandidateFreeze: vi.fn(),
    listDelayedCandidateFreezes: vi.fn(),
    resumeCandidateFreeze: vi.fn(),
    failEvent: vi.fn(),
    upsertAccountIdentity: vi.fn(),
    findRandomnessRecord: vi.fn(),
    lockPublicRandomness: vi.fn(),
    listCandidates: vi.fn(),
    findWinnerResult: vi.fn(),
    recordWinnerResult: vi.fn(),
    listWinners: vi.fn(),
    createPublication: vi.fn(),
    findPublication: vi.fn(),
    markPublicationPublished: vi.fn(),
    markPublicationFailed: vi.fn(),
    markResultPublication: vi.fn(),
    markResultPublicationFailed: vi.fn(),
  };
}

function arrangeCollectingFreeze(
  repository: PublicGiveawayResultRepository,
  collectionCursor: string,
) {
  vi.mocked(repository.findEvent).mockResolvedValue({
    eventId: "event-1",
    state: "freezing",
    winnerCount: 1,
    targetPostId: "target-1",
    organizerAccountId: "organizer-1",
  });
  vi.mocked(repository.findCandidateSnapshot).mockResolvedValue({
    snapshotId: "snapshot-1",
    status: "collecting",
    collectionCursor,
    drawRuleVersion: "0.1.0",
  });
  vi.mocked(repository.findEventAuthorization).mockResolvedValue({
    encryptedCredential: "encrypted-token",
    instanceConnectionId: "connection-1",
  });
  vi.mocked(repository.findTargetPost).mockResolvedValue({
    targetPostId: "target-1",
    authorAccountId: "organizer-1",
    visibility: "public",
    canonicalStatusUri: "https://social.test/users/organizer/statuses/1",
    url: "https://social.test/@organizer/1",
  });
  vi.mocked(repository.findAccount).mockResolvedValue({
    accountId: "organizer-1",
    canonicalActorUri: "https://social.test/users/organizer",
  });
  vi.mocked(
    repository.findTargetPostRepresentationForConnection,
  ).mockResolvedValue({
    targetPost: {
      targetPostId: "target-1",
      authorAccountId: "organizer-1",
      visibility: "public",
    },
    representation: {
      targetPostId: "target-1",
      instanceConnectionId: "connection-1",
      mastodonStatusId: "status-1",
    },
  });
  vi.mocked(
    repository.findAccountRepresentationForConnection,
  ).mockResolvedValue({
    account: { accountId: "organizer-1" },
    representation: {
      accountId: "organizer-1",
      instanceConnectionId: "connection-1",
      mastodonAccountId: "organizer-external",
    },
  });
}

function arrangeFinalization(
  repository: PublicGiveawayResultRepository,
  candidates: {
    accountId: string;
    canonicalMaterial: string;
    displayAcct: string;
  }[],
  winnerCount: number,
) {
  vi.mocked(repository.findEvent).mockResolvedValue({
    eventId: "event-1",
    state: "freezing",
    winnerCount,
    targetPostId: "target-1",
    organizerAccountId: "organizer-1",
  });
  vi.mocked(repository.findCandidateSnapshot).mockResolvedValue({
    snapshotId: "snapshot-1",
    status: "collecting",
    collectionCursor: "ready",
    drawRuleVersion: "0.1.0",
  });
  vi.mocked(repository.listEligibleCandidateInputs).mockResolvedValue(
    candidates,
  );
  vi.mocked(repository.completeCandidateSnapshot).mockResolvedValue({
    snapshotId: "snapshot-1",
    status: "complete",
    collectionCursor: null,
    candidateCount: candidates.length,
    snapshotDigest: "snapshot-digest",
    drawRuleVersion: "0.1.0",
  });
}

function arrangePublication(
  repository: PublicGiveawayResultRepository,
  outcome:
    | "no_winner"
    | "everyone_wins"
    | "selected_winners" = "selected_winners",
) {
  vi.mocked(repository.findEvent).mockResolvedValue({
    eventId: "event-1",
    state: "drawn",
    winnerCount: 1,
    targetPostId: "target-1",
    organizerAccountId: "organizer-1",
    latestEventPublicationId: "event-publication-1",
  });
  vi.mocked(repository.findWinnerResult).mockResolvedValue({
    resultId: "result-1",
    outcome,
    winnerCount: outcome === "no_winner" ? 0 : 1,
  });
  vi.mocked(repository.findTargetPost).mockResolvedValue({
    targetPostId: "target-1",
    visibility: "public",
  });
  vi.mocked(repository.findPublication).mockResolvedValue({
    publicationId: "event-publication-1",
    mastodonStatusId: "event-status-1",
    mastodonStatusUrl: "https://social.test/@bot/event-status-1",
    state: "published",
  });
  vi.mocked(repository.listWinners).mockResolvedValue(
    outcome === "no_winner"
      ? []
      : [{ accountId: "winner-1", winnerPosition: 1 }],
  );
  vi.mocked(repository.findAccount)
    .mockResolvedValueOnce({ accountId: "organizer-1", acct: "@organizer" })
    .mockResolvedValue({ accountId: "winner-1", acct: "winner" });
}

describe("close_public_giveaway", () => {
  it("starts one durable freeze pass at the deadline", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "active",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    const handler = createClosePublicGiveawayHandler({
      repository,
      applicationVersion: "0.1.0",
      clock: () => now,
    });

    await handler({ eventId: "event-1" });

    expect(repository.startCandidateFreeze).toHaveBeenCalledWith({
      eventId: "event-1",
      drawRuleVersion: "0.1.0/canonical-actor-v2",
      initialCursor: "blocks:",
      now,
    });
  });

  it("is idempotent when the event is missing or no longer active", async () => {
    const repository = createRepository();
    const handler = createClosePublicGiveawayHandler({
      repository,
      applicationVersion: "0.1.0",
      clock: () => now,
    });

    vi.mocked(repository.findEvent).mockResolvedValueOnce(null);
    await handler({ eventId: "missing-event" });
    vi.mocked(repository.findEvent).mockResolvedValueOnce({
      eventId: "event-1",
      state: "freezing",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    await handler({ eventId: "event-1" });

    expect(repository.startCandidateFreeze).not.toHaveBeenCalled();
  });

  it("uses the system clock when closing an active event", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "active",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    const handler = createClosePublicGiveawayHandler({
      repository,
      applicationVersion: "0.1.0",
    });

    await handler({ eventId: "event-1" });

    expect(repository.startCandidateFreeze).toHaveBeenCalledWith(
      expect.objectContaining({ now: expect.any(Date) }),
    );
  });
});

describe("publish_failure_feedback", () => {
  it("publishes one localized freeze-boundary failure without raw instance detail", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      publicId: "public-1",
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      winnerCount: 1,
      state: "failed",
      failureCode: "freeze_instance_unavailable",
      latestEventPublicationId: "event-publication-1",
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      visibility: "public",
    });
    vi.mocked(repository.findAccount).mockResolvedValue({
      accountId: "organizer-1",
      acct: "organizer@example.test",
    });
    vi.mocked(repository.findPublication).mockResolvedValue({
      publicationId: "event-publication-1",
      state: "published",
      mastodonStatusId: "status-1",
    });
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "failure-publication-1",
      state: "pending",
    });
    const execute = vi.fn().mockResolvedValue("published");
    const handler = createPublishEventFailureHandler({
      repository,
      botPublication: {
        execute,
        reconcile: vi.fn(),
      },
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(execute).toHaveBeenCalledWith({
      publicationId: "failure-publication-1",
      request: expect.objectContaining({
        kind: "failure_feedback",
        status: expect.stringContaining(
          "https://giveaway.test/zh-CN/giveaways/public-1",
        ),
      }),
    });
    expect(JSON.stringify(execute.mock.calls)).not.toContain(
      "instance_timeout",
    );
  });

  it.each([
    null,
    {
      eventId: "event-1",
      state: "drawn",
      failureCode: "freeze_instance_unavailable",
      latestEventPublicationId: "event-publication-1",
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      winnerCount: 1,
    },
    {
      eventId: "event-1",
      state: "failed",
      failureCode: "different_failure",
      latestEventPublicationId: "event-publication-1",
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      winnerCount: 1,
    },
    {
      eventId: "event-1",
      state: "failed",
      failureCode: "freeze_instance_unavailable",
      latestEventPublicationId: null,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      winnerCount: 1,
    },
  ])("ignores an inapplicable failure event %#", async (event) => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue(event);
    const execute = vi.fn();
    const handler = createPublishEventFailureHandler({
      repository,
      botPublication: { execute, reconcile: vi.fn() },
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(repository.findTargetPost).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
  });

  it.each(["published", "permanent_failed"] as const)(
    "does not repeat a terminal %s failure notification",
    async (state) => {
      const repository = createRepository();
      vi.mocked(repository.findEvent).mockResolvedValue({
        eventId: "event-1",
        state: "failed",
        failureCode: "freeze_instance_unavailable",
        latestEventPublicationId: "event-publication-1",
        targetPostId: "target-1",
        organizerAccountId: "organizer-1",
        winnerCount: 1,
      });
      vi.mocked(repository.findTargetPost).mockResolvedValue({
        targetPostId: "target-1",
        visibility: "public",
      });
      vi.mocked(repository.findAccount).mockResolvedValue({
        accountId: "organizer-1",
        acct: "organizer",
      });
      vi.mocked(repository.findPublication).mockResolvedValue({
        publicationId: "event-publication-1",
        state: "published",
        mastodonStatusId: "event-status-1",
      });
      vi.mocked(repository.createPublication).mockResolvedValue({
        publicationId: "failure-publication-1",
        state,
      });
      const execute = vi.fn();
      const handler = createPublishEventFailureHandler({
        repository,
        botPublication: { execute, reconcile: vi.fn() },
        publicWebOrigin: "https://giveaway.test",
        locale: "zh-CN",
      });

      await handler({ eventId: "event-1" });

      expect(execute).not.toHaveBeenCalled();
    },
  );
});

describe("freeze_favorite_candidates", () => {
  it("rejects a malformed persisted collection cursor using the system clock", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "malformed");
    const createReader = vi.fn();
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn(),
      createReader,
    });

    await expect(
      handler({ eventId: "event-1", snapshotId: "snapshot-1" }),
    ).rejects.toThrow("Invalid freeze cursor");

    expect(createReader).not.toHaveBeenCalled();
  });

  it("defers the first target/block read when the organizer connection resets", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "blocks:");
    vi.mocked(repository.deferCandidateFreeze).mockResolvedValue({
      kind: "deferred",
      recoveryId: "recovery-1",
      freezeRecoveryExpiresAt: new Date("2030-01-01T02:00:01.000Z"),
    });
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: () => "event-token",
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn().mockRejectedValue(
          new InstanceOperationError({
            classification: "recoverable_definite",
            code: INSTANCE_FAILURE_CODES.connection,
          }),
        ),
        listOrganizerBlocks: vi.fn(),
        listFavoriteAccounts: vi.fn(),
      }),
      freezeRecoveryWindowSeconds: 3_600,
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.deferCandidateFreeze).toHaveBeenCalledWith(
      expect.objectContaining({
        failureCode: INSTANCE_FAILURE_CODES.connection,
        recoveryWindowSeconds: 3_600,
      }),
    );
    expect(repository.persistFreezePage).not.toHaveBeenCalled();
  });

  it.each([
    INSTANCE_FAILURE_CODES.timeout,
    INSTANCE_FAILURE_CODES.connection,
    INSTANCE_FAILURE_CODES.serverUnavailable,
    INSTANCE_FAILURE_CODES.rateLimited,
  ])("defers recoverable %s without failing the snapshot", async (code) => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "favorites:cursor-1");
    vi.mocked(repository.deferCandidateFreeze).mockResolvedValue({
      kind: "deferred",
      recoveryId: "recovery-1",
      freezeRecoveryExpiresAt: new Date("2030-01-02T01:00:01.000Z"),
    });
    const error = new InstanceOperationError({
      classification: "recoverable_definite",
      code,
      ...(code === INSTANCE_FAILURE_CODES.rateLimited
        ? { retryAfterAt: new Date("2030-01-01T01:02:01.000Z") }
        : {}),
    });
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      freezeRecoveryWindowSeconds: 86_400,
      decryptCredential: () => "event-token",
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn(),
        listOrganizerBlocks: vi.fn(),
        listFavoriteAccounts: vi.fn().mockRejectedValue(error),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.deferCandidateFreeze).toHaveBeenCalledWith({
      eventId: "event-1",
      instanceConnectionId: "connection-1",
      failureCode: code,
      recoveryWindowSeconds: 86_400,
      retryAfterAt:
        code === INSTANCE_FAILURE_CODES.rateLimited
          ? new Date("2030-01-01T01:02:01.000Z")
          : undefined,
      now,
    });
    expect(repository.failCandidateFreeze).not.toHaveBeenCalled();
  });

  it.each([
    ["favorites", ["favorite"]],
    ["boosts", ["boost"]],
    ["replies", ["reply"]],
  ] as const)(
    "defers an interrupted %s source without advancing its exact phase",
    async (phase, eligibilityRules) => {
      const repository = createRepository();
      arrangeCollectingFreeze(repository, `${phase}:`);
      vi.mocked(repository.findEvent).mockResolvedValue({
        eventId: "event-1",
        state: "freezing",
        winnerCount: 1,
        targetPostId: "target-1",
        organizerAccountId: "organizer-1",
        eligibilityRules,
        candidatePolicyVersion: "engagement_or_v1",
        boundBotAccountId: "bot-1",
      });
      const interrupted = new InstanceOperationError({
        classification: "recoverable_definite",
        code: INSTANCE_FAILURE_CODES.timeout,
      });
      const handler = createFreezeFavoriteCandidatesHandler({
        repository,
        decryptCredential: () => "token",
        createReader: vi.fn().mockReturnValue({
          readTargetStatus: vi.fn(),
          listOrganizerBlocks: vi.fn(),
          listFavoriteAccounts:
            phase === "favorites"
              ? vi.fn().mockRejectedValue(interrupted)
              : vi.fn(),
          listBoostAccounts:
            phase === "boosts"
              ? vi.fn().mockRejectedValue(interrupted)
              : vi.fn(),
          readReplyContext:
            phase === "replies"
              ? vi.fn().mockRejectedValue(interrupted)
              : vi.fn(),
        }),
        clock: () => now,
      });

      await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

      expect(repository.persistFreezePage).not.toHaveBeenCalled();
      expect(repository.deferCandidateFreeze).toHaveBeenCalledWith(
        expect.objectContaining({
          eventId: "event-1",
          failureCode: INSTANCE_FAILURE_CODES.timeout,
        }),
      );
      expect(repository.failCandidateFreeze).not.toHaveBeenCalled();
    },
  );

  it.each([
    INSTANCE_FAILURE_CODES.authorizationInvalid,
    INSTANCE_FAILURE_CODES.permissionDenied,
    INSTANCE_FAILURE_CODES.requestInvalid,
    INSTANCE_FAILURE_CODES.resourceMissing,
    INSTANCE_FAILURE_CODES.identityMismatch,
    INSTANCE_FAILURE_CODES.unsafe,
    INSTANCE_FAILURE_CODES.incompatible,
    INSTANCE_FAILURE_CODES.responseInvalid,
  ])("fails immediately on permanent freeze outcome %s", async (code) => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "favorites:cursor-1");
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: () => "event-token",
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn(),
        listOrganizerBlocks: vi.fn(),
        listFavoriteAccounts: vi.fn().mockRejectedValue(
          new InstanceOperationError({
            classification: "permanent",
            code,
          }),
        ),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.failCandidateFreeze).toHaveBeenCalledWith({
      eventId: "event-1",
      failureCode: code,
      now,
    });
    expect(repository.deferCandidateFreeze).not.toHaveBeenCalled();
  });

  it("persists a block page before collecting favorite accounts", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "freezing",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    vi.mocked(repository.findCandidateSnapshot).mockResolvedValue({
      snapshotId: "snapshot-1",
      status: "collecting",
      collectionCursor: "blocks:",
      drawRuleVersion: "0.1.0",
    });
    vi.mocked(repository.findEventAuthorization).mockResolvedValue({
      encryptedCredential: "encrypted-token",
      instanceConnectionId: "connection-1",
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      authorAccountId: "organizer-1",
      visibility: "public",
    });
    vi.mocked(repository.findAccount).mockResolvedValue({
      accountId: "organizer-1",
    });
    vi.mocked(
      repository.findTargetPostRepresentationForConnection,
    ).mockResolvedValue({
      targetPost: { targetPostId: "target-1" },
      representation: {
        targetPostId: "target-1",
        instanceConnectionId: "connection-1",
        mastodonStatusId: "status-1",
      },
    });
    vi.mocked(
      repository.findAccountRepresentationForConnection,
    ).mockResolvedValue({
      account: { accountId: "organizer-1" },
      representation: {
        accountId: "organizer-1",
        instanceConnectionId: "connection-1",
        mastodonAccountId: "organizer-external",
      },
    });
    vi.mocked(repository.upsertAccountIdentity).mockResolvedValue({
      kind: "resolved",
      account: { accountId: "blocked-account-1" },
    });
    vi.mocked(repository.persistFreezePage).mockResolvedValue({
      applied: true,
      observationCount: 0,
    });
    const listOrganizerBlocks = vi.fn().mockResolvedValue({
      accounts: [
        {
          mastodonAccountId: "blocked-1",
          instanceOrigin: "https://social.test",
          acct: "blocked",
          username: "blocked",
          displayName: "Blocked",
          url: "https://social.test/@blocked",
        },
      ],
      nextCursor: null,
    });
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn().mockReturnValue("organizer-token"),
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn().mockResolvedValue({
          mastodonStatusId: "status-1",
          visibility: "public",
          author: { mastodonAccountId: "organizer-external" },
        }),
        listOrganizerBlocks,
        listFavoriteAccounts: vi.fn(),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(listOrganizerBlocks).toHaveBeenCalledWith({
      cursor: null,
      limit: 80,
    });
    expect(repository.persistFreezePage).toHaveBeenCalledWith({
      snapshotId: "snapshot-1",
      expectedCursor: "blocks:",
      nextCursor: "favorites:",
      blockedAccountIds: ["blocked-account-1"],
      candidateAccountIds: [],
      now,
    });
  });

  it("routes boost and reply phases in canonical order without persisting pending reply refreshes", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "boosts:");
    const event = {
      eventId: "event-1",
      state: "freezing",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      eligibilityRules: ["favorite", "boost", "reply"],
      candidatePolicyVersion: "engagement_or_v1",
      boundBotAccountId: "bot-1",
    } as const;
    vi.mocked(repository.findEvent).mockResolvedValue(event);
    vi.mocked(repository.upsertAccountIdentity).mockResolvedValue({
      kind: "resolved",
      account: { accountId: "boost-account-1" },
    });
    vi.mocked(repository.persistFreezePage).mockResolvedValue({
      applied: true,
      observationCount: 1,
      eligibleCount: 1,
    });
    const listBoostAccounts = vi.fn().mockResolvedValue({
      accounts: [
        {
          mastodonAccountId: "boost-external-1",
          canonicalActorUri: "https://social.test/users/boost",
          instanceOrigin: "https://social.test",
          acct: "boost@social.test",
          username: "boost",
          displayName: "Boost",
          url: "https://social.test/@boost",
        },
      ],
      nextCursor: null,
    });
    const readReplyContext = vi.fn();
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn().mockReturnValue("organizer-token"),
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn(),
        listOrganizerBlocks: vi.fn(),
        listFavoriteAccounts: vi.fn(),
        listBoostAccounts,
        readReplyContext,
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(listBoostAccounts).toHaveBeenCalledWith({
      targetStatusId: "status-1",
      cursor: null,
      limit: 80,
    });
    expect(repository.persistFreezePage).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedCursor: "boosts:",
        nextCursor: "replies:",
        candidateAccountIds: ["boost-account-1"],
      }),
    );

    arrangeCollectingFreeze(repository, "replies:");
    vi.mocked(repository.findEvent).mockResolvedValue(event);
    readReplyContext.mockResolvedValue({
      accounts: [{ mastodonAccountId: "reply-1" }],
      asyncRefresh: { pending: true, retryAfterSeconds: 7 },
      saturated: false,
    });
    vi.mocked(repository.persistFreezePage).mockClear();
    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });
    expect(repository.persistFreezePage).not.toHaveBeenCalled();
    expect(repository.deferCandidateFreeze).toHaveBeenCalledWith(
      expect.objectContaining({
        failureCode: "reply_context_refresh_pending",
        retryAfterAt: new Date(now.getTime() + 7_000),
      }),
    );
  });

  it("skips unselected sources without calling their external readers", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "favorites:");
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "freezing",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      eligibilityRules: ["reply"],
      candidatePolicyVersion: "engagement_or_v1",
      boundBotAccountId: "bot-1",
    });
    vi.mocked(repository.persistFreezePage).mockResolvedValue({
      applied: true,
      observationCount: 0,
      eligibleCount: 0,
    });
    const listFavoriteAccounts = vi.fn();
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: () => "token",
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn(),
        listOrganizerBlocks: vi.fn(),
        listFavoriteAccounts,
        readReplyContext: vi.fn(),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(listFavoriteAccounts).not.toHaveBeenCalled();
    expect(repository.persistFreezePage).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedCursor: "favorites:",
        nextCursor: "replies:",
        candidateAccountIds: [],
      }),
    );
  });

  it("fails a saturated reply context without persisting partial observations", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "replies:");
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "freezing",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      eligibilityRules: ["reply"],
      candidatePolicyVersion: "engagement_or_v1",
      boundBotAccountId: "bot-1",
    });
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: () => "token",
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn(),
        listOrganizerBlocks: vi.fn(),
        listFavoriteAccounts: vi.fn(),
        readReplyContext: vi.fn().mockResolvedValue({
          accounts: [{ mastodonAccountId: "must-not-persist" }],
          asyncRefresh: { pending: false, retryAfterSeconds: null },
          saturated: true,
        }),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.persistFreezePage).not.toHaveBeenCalled();
    expect(repository.upsertAccountIdentity).not.toHaveBeenCalled();
    expect(repository.failCandidateFreeze).toHaveBeenCalledWith({
      eventId: "event-1",
      failureCode: "reply_context_saturated",
      now,
    });
  });

  it.each([
    [4_095, false],
    [4_096, true],
  ] as const)(
    "accepts an eligible union of %i only when it is within the global limit",
    async (eligibleCount, shouldFail) => {
      const repository = createRepository();
      arrangeCollectingFreeze(repository, "replies:");
      vi.mocked(repository.findEvent).mockResolvedValue({
        eventId: "event-1",
        state: "freezing",
        winnerCount: 1,
        targetPostId: "target-1",
        organizerAccountId: "organizer-1",
        eligibilityRules: ["reply"],
        candidatePolicyVersion: "engagement_or_v1",
        boundBotAccountId: "bot-1",
      });
      vi.mocked(repository.persistFreezePage).mockResolvedValue({
        applied: true,
        observationCount: eligibleCount + 2,
        eligibleCount,
      });
      const handler = createFreezeFavoriteCandidatesHandler({
        repository,
        decryptCredential: () => "token",
        createReader: vi.fn().mockReturnValue({
          readTargetStatus: vi.fn(),
          listOrganizerBlocks: vi.fn(),
          listFavoriteAccounts: vi.fn(),
          readReplyContext: vi.fn().mockResolvedValue({
            accounts: [],
            asyncRefresh: { pending: false, retryAfterSeconds: null },
            saturated: false,
          }),
        }),
        clock: () => now,
      });

      await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

      if (shouldFail) {
        expect(repository.failCandidateFreeze).toHaveBeenCalledWith({
          eventId: "event-1",
          failureCode: "candidate_limit_exceeded",
          now,
        });
      } else {
        expect(repository.failCandidateFreeze).not.toHaveBeenCalled();
      }
    },
  );

  it("maps a missing selected-source capability to a stable source failure", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "boosts:");
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "freezing",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      eligibilityRules: ["boost"],
      candidatePolicyVersion: "engagement_or_v1",
      boundBotAccountId: "bot-1",
    });
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: () => "token",
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn(),
        listOrganizerBlocks: vi.fn(),
        listFavoriteAccounts: vi.fn(),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.failCandidateFreeze).toHaveBeenCalledWith({
      eventId: "event-1",
      failureCode: "freeze_boosts_source_failed",
      now,
    });
  });

  it.each([
    ["configured", "connection-configured", "https://bot.test"],
    ["dynamic", "connection-dynamic", "https://another.test"],
  ] as const)(
    "validates and excludes global identities through a %s connection",
    async (_kind, instanceConnectionId, instanceOrigin) => {
      const repository = createRepository();
      arrangeCollectingFreeze(repository, "blocks:");
      vi.mocked(repository.findEventAuthorization).mockResolvedValue({
        encryptedCredential: "encrypted-token",
        instanceConnectionId,
      });
      const targetPost = {
        targetPostId: "target-1",
        canonicalStatusUri: `${instanceOrigin}/users/organizer/statuses/status-1`,
        url: `${instanceOrigin}/@organizer/status-1`,
        authorAccountId: "organizer-1",
        visibility: "public",
      } as const;
      const organizer = {
        accountId: "organizer-1",
        canonicalActorUri: `${instanceOrigin}/users/organizer`,
      } as const;
      const targetRepresentation = {
        targetPostId: "target-1",
        instanceConnectionId,
        mastodonStatusId: "status-1",
      };
      const organizerRepresentation = {
        accountId: "organizer-1",
        instanceConnectionId,
        mastodonAccountId: "organizer-instance-id",
      };
      vi.mocked(repository.findTargetPost).mockResolvedValue(targetPost);
      vi.mocked(repository.findAccount).mockResolvedValue(organizer);
      vi.mocked(
        repository.findTargetPostRepresentationForConnection,
      ).mockResolvedValue({ targetPost, representation: targetRepresentation });
      vi.mocked(
        repository.findAccountRepresentationForConnection,
      ).mockResolvedValue({
        account: organizer,
        representation: organizerRepresentation,
      });
      vi.mocked(repository.upsertAccountIdentity).mockResolvedValue({
        kind: "resolved",
        account: { accountId: "blocked-account-1" },
      });
      vi.mocked(repository.persistFreezePage).mockResolvedValue({
        applied: true,
        observationCount: 0,
      });
      const createReader = vi.fn().mockReturnValue({
        readTargetStatus: vi.fn().mockResolvedValue({
          mastodonStatusId: "status-1",
          visibility: "public",
          author: { mastodonAccountId: "organizer-instance-id" },
        }),
        listOrganizerBlocks: vi.fn().mockResolvedValue({
          accounts: [
            {
              mastodonAccountId: "blocked-instance-id",
              canonicalActorUri: `${instanceOrigin}/users/blocked`,
              instanceOrigin,
              acct: `blocked@${new URL(instanceOrigin).hostname}`,
              username: "blocked",
              displayName: "Blocked",
              url: `${instanceOrigin}/@blocked`,
            },
          ],
          nextCursor: null,
        }),
        listFavoriteAccounts: vi.fn(),
      });
      const handler = createFreezeFavoriteCandidatesHandler({
        repository,
        decryptCredential: vi.fn().mockReturnValue("event-token"),
        createReader,
        clock: () => now,
      });

      await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

      expect(createReader).toHaveBeenCalledWith("event-token", {
        instanceConnectionId,
        targetPost,
        targetRepresentation,
        organizer,
        organizerRepresentation,
      });
      expect(repository.upsertAccountIdentity).toHaveBeenCalledWith(
        expect.objectContaining({
          instanceConnectionId,
          mastodonAccountId: "blocked-instance-id",
        }),
      );
      expect(repository.persistFreezePage).toHaveBeenCalledWith(
        expect.objectContaining({ blockedAccountIds: ["blocked-account-1"] }),
      );
    },
  );

  it("fails gracefully when a required external collection call fails", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "favorites:");
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn().mockReturnValue("organizer-token"),
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn(),
        listOrganizerBlocks: vi.fn(),
        listFavoriteAccounts: vi.fn().mockRejectedValue(new Error("503")),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.failCandidateFreeze).toHaveBeenCalledWith({
      eventId: "event-1",
      failureCode: "freeze_favorites_source_failed",
      now,
    });
  });

  it("returns without external work when the freeze task is stale", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "drawn",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    vi.mocked(repository.findCandidateSnapshot).mockResolvedValue(null);
    vi.mocked(repository.findEventAuthorization).mockResolvedValue(null);
    const createReader = vi.fn();
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn(),
      createReader,
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(createReader).not.toHaveBeenCalled();
    expect(repository.findTargetPost).not.toHaveBeenCalled();
  });

  it("fails the freeze when persisted target or organizer context is missing", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "blocks:");
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
    });
    const createReader = vi.fn();
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn(),
      createReader,
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.failCandidateFreeze).toHaveBeenCalledWith({
      eventId: "event-1",
      failureCode: "freeze_context_missing",
      now,
    });
    expect(createReader).not.toHaveBeenCalled();
  });

  it("continues paginated block collection without re-reading the target", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "blocks:block-cursor");
    vi.mocked(repository.persistFreezePage).mockResolvedValue({
      applied: true,
      observationCount: 0,
    });
    const readTargetStatus = vi.fn();
    const listOrganizerBlocks = vi.fn().mockResolvedValue({
      accounts: [],
      nextCursor: "next-block-cursor",
    });
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn().mockReturnValue("token"),
      createReader: vi.fn().mockReturnValue({
        readTargetStatus,
        listOrganizerBlocks,
        listFavoriteAccounts: vi.fn(),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(readTargetStatus).not.toHaveBeenCalled();
    expect(repository.persistFreezePage).toHaveBeenCalledWith(
      expect.objectContaining({
        expectedCursor: "blocks:block-cursor",
        nextCursor: "blocks:next-block-cursor",
      }),
    );
  });

  it("rejects a target status that no longer belongs to the organizer", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "blocks:");
    const listOrganizerBlocks = vi.fn();
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn().mockReturnValue("token"),
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn().mockResolvedValue({
          mastodonStatusId: "status-1",
          visibility: "public",
          author: { mastodonAccountId: "different-organizer" },
        }),
        listOrganizerBlocks,
        listFavoriteAccounts: vi.fn(),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.failCandidateFreeze).toHaveBeenCalledWith({
      eventId: "event-1",
      failureCode: "target_post_access_failed",
      now,
    });
    expect(listOrganizerBlocks).not.toHaveBeenCalled();
  });

  it("classifies block pagination failures separately", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "blocks:block-cursor");
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn().mockReturnValue("token"),
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn(),
        listOrganizerBlocks: vi.fn().mockRejectedValue(new Error("503")),
        listFavoriteAccounts: vi.fn(),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.failCandidateFreeze).toHaveBeenCalledWith({
      eventId: "event-1",
      failureCode: "freeze_blocks_source_failed",
      now,
    });
  });

  it("persists favorite identities and blocks oversized snapshots", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "favorites:favorite-cursor");
    vi.mocked(repository.upsertAccountIdentity).mockResolvedValue({
      kind: "resolved",
      account: { accountId: "candidate-1" },
    });
    vi.mocked(repository.persistFreezePage).mockResolvedValue({
      applied: true,
      observationCount: 4_096,
    });
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn().mockReturnValue("token"),
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn(),
        listOrganizerBlocks: vi.fn(),
        listFavoriteAccounts: vi.fn().mockResolvedValue({
          accounts: [
            {
              mastodonAccountId: "candidate-external-1",
              instanceOrigin: "https://remote.test",
              acct: "candidate@remote.test",
              username: "candidate",
              displayName: "Candidate",
              url: "https://remote.test/@candidate",
            },
          ],
          nextCursor: "next-favorite-cursor",
        }),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.upsertAccountIdentity).toHaveBeenCalledWith({
      instanceConnectionId: "connection-1",
      mastodonAccountId: "candidate-external-1",
      canonicalActorUri: undefined,
      acct: "candidate@remote.test",
      url: "https://remote.test/@candidate",
      observedAt: now,
    });
    expect(repository.persistFreezePage).toHaveBeenCalledWith(
      expect.objectContaining({
        nextCursor: "favorites:next-favorite-cursor",
        candidateAccountIds: ["candidate-1"],
      }),
    );
    expect(repository.failCandidateFreeze).toHaveBeenCalledWith({
      eventId: "event-1",
      failureCode: "candidate_limit_exceeded",
      now,
    });
  });

  it("completes a below-limit final favorites page without failing the snapshot", async () => {
    const repository = createRepository();
    arrangeCollectingFreeze(repository, "favorites:final-cursor");
    vi.mocked(repository.persistFreezePage).mockResolvedValue({
      applied: true,
      observationCount: 2,
    });
    const handler = createFreezeFavoriteCandidatesHandler({
      repository,
      decryptCredential: vi.fn().mockReturnValue("token"),
      createReader: vi.fn().mockReturnValue({
        readTargetStatus: vi.fn(),
        listOrganizerBlocks: vi.fn(),
        listFavoriteAccounts: vi.fn().mockResolvedValue({
          accounts: [],
          nextCursor: null,
        }),
      }),
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.persistFreezePage).toHaveBeenCalledWith(
      expect.objectContaining({
        nextCursor: "ready",
        candidateAccountIds: [],
      }),
    );
    expect(repository.failCandidateFreeze).not.toHaveBeenCalled();
  });
});

describe("snapshot finalization and randomness", () => {
  it("does not finalize or draw a partially collected source union", async () => {
    const repository = createRepository();
    arrangeFinalization(repository, [], 1);
    vi.mocked(repository.findCandidateSnapshot).mockResolvedValue({
      snapshotId: "snapshot-1",
      status: "collecting",
      collectionCursor: "boosts:opaque-next-page",
      drawRuleVersion: "0.1.0",
    });
    const lockFutureRound = vi.fn();
    const handler = createFinalizePublicGiveawaySnapshotHandler({
      repository,
      randomness: { lockFutureRound, get: vi.fn() },
      applicationVersion: "0.1.0",
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.listEligibleCandidateInputs).not.toHaveBeenCalled();
    expect(repository.completeCandidateSnapshot).not.toHaveBeenCalled();
    expect(lockFutureRound).not.toHaveBeenCalled();
  });

  it("freezes canonical candidates before locking a future round", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "freezing",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    vi.mocked(repository.findCandidateSnapshot).mockResolvedValue({
      snapshotId: "snapshot-1",
      status: "collecting",
      collectionCursor: "ready",
      drawRuleVersion: "0.1.0",
    });
    vi.mocked(repository.listEligibleCandidateInputs).mockResolvedValue([
      {
        accountId: "candidate-2",
        canonicalMaterial: "origin\n2",
        displayAcct: "second@example.test",
      },
      {
        accountId: "candidate-1",
        canonicalMaterial: "origin\n1",
        displayAcct: "first@example.test",
      },
    ]);
    vi.mocked(repository.completeCandidateSnapshot).mockResolvedValue({
      snapshotId: "snapshot-1",
      status: "complete",
      collectionCursor: null,
      candidateCount: 2,
      snapshotDigest: "digest",
      drawRuleVersion: "0.1.0",
    });
    const lockFutureRound = vi.fn().mockResolvedValue({
      round: "42",
      availableAt: new Date("2030-01-01T01:00:03.000Z"),
    });
    const handler = createFinalizePublicGiveawaySnapshotHandler({
      repository,
      randomness: { lockFutureRound, get: vi.fn() },
      applicationVersion: "0.1.0",
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.completeCandidateSnapshot).toHaveBeenCalledWith(
      expect.objectContaining({
        candidates: [
          expect.objectContaining({
            accountId: "candidate-1",
            canonicalPosition: 1,
            displayAcct: "first@example.test",
          }),
          expect.objectContaining({
            accountId: "candidate-2",
            canonicalPosition: 2,
            displayAcct: "second@example.test",
          }),
        ],
      }),
    );
    expect(lockFutureRound).toHaveBeenCalledWith(now);
    expect(repository.lockPublicRandomness).toHaveBeenCalledWith({
      eventId: "event-1",
      provider: "drand",
      round: "42",
      lockedAt: now,
      availableAt: new Date("2030-01-01T01:00:03.000Z"),
    });
  });

  it("uses the locked beacon once and records selected winners", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "awaiting_randomness",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    vi.mocked(repository.findCandidateSnapshot).mockResolvedValue({
      snapshotId: "snapshot-1",
      status: "complete",
      collectionCursor: null,
      candidateCount: 2,
      snapshotDigest: "snapshot-digest",
      drawRuleVersion: "0.1.0",
    });
    vi.mocked(repository.listCandidates).mockResolvedValue([
      {
        accountId: "candidate-1",
        canonicalPosition: 1,
        canonicalMaterial: "one",
      },
      {
        accountId: "candidate-2",
        canonicalPosition: 2,
        canonicalMaterial: "two",
      },
    ]);
    vi.mocked(repository.findRandomnessRecord).mockResolvedValue({
      randomnessId: "randomness-1",
      round: "42",
      value: null,
      status: "locked",
    });
    vi.mocked(repository.findWinnerResult).mockResolvedValue(null);
    const handler = createWaitPublicRandomnessHandler({
      repository,
      randomness: {
        lockFutureRound: vi.fn(),
        get: vi.fn().mockResolvedValue({ round: "42", value: "beacon" }),
      },
      clock: () => now,
    });

    await handler({ eventId: "event-1" });

    expect(repository.recordWinnerResult).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "event-1",
        snapshotId: "snapshot-1",
        randomnessId: "randomness-1",
        randomnessRound: "42",
        randomnessValue: "beacon",
        outcome: "selected_winners",
        winners: [expect.objectContaining({ winnerPosition: 1 })],
      }),
    );
  });

  it.each([
    { candidates: [], winnerCount: 1, outcome: "no_winner" },
    {
      candidates: [
        {
          accountId: "candidate-1",
          canonicalMaterial: "origin\\n1",
          displayAcct: "candidate@example.test",
        },
      ],
      winnerCount: 2,
      outcome: "everyone_wins",
    },
  ] as const)(
    "records $outcome without requesting public randomness",
    async ({ candidates, winnerCount, outcome }) => {
      const repository = createRepository();
      arrangeFinalization(repository, [...candidates], winnerCount);
      const lockFutureRound = vi.fn();
      const handler = createFinalizePublicGiveawaySnapshotHandler({
        repository,
        randomness: { lockFutureRound, get: vi.fn() },
        applicationVersion: "0.1.0",
        clock: () => now,
      });

      await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

      expect(repository.recordWinnerResult).toHaveBeenCalledWith(
        expect.objectContaining({ outcome }),
      );
      expect(lockFutureRound).not.toHaveBeenCalled();
      expect(repository.lockPublicRandomness).not.toHaveBeenCalled();
    },
  );

  it("fails the event when locking the future randomness round fails", async () => {
    const repository = createRepository();
    arrangeFinalization(
      repository,
      [
        {
          accountId: "candidate-1",
          canonicalMaterial: "origin\\n1",
          displayAcct: "first@example.test",
        },
        {
          accountId: "candidate-2",
          canonicalMaterial: "origin\\n2",
          displayAcct: "second@example.test",
        },
      ],
      1,
    );
    const handler = createFinalizePublicGiveawaySnapshotHandler({
      repository,
      randomness: {
        lockFutureRound: vi.fn().mockRejectedValue(new Error("unavailable")),
        get: vi.fn(),
      },
      applicationVersion: "0.1.0",
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.failEvent).toHaveBeenCalledWith(
      "event-1",
      "public_randomness_failed",
    );
  });

  it("ignores a stale finalization task before mutating the snapshot", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue(null);
    vi.mocked(repository.findCandidateSnapshot).mockResolvedValue(null);
    vi.mocked(repository.listEligibleCandidateInputs).mockResolvedValue([]);
    const handler = createFinalizePublicGiveawaySnapshotHandler({
      repository,
      randomness: { lockFutureRound: vi.fn(), get: vi.fn() },
      applicationVersion: "0.1.0",
      clock: () => now,
    });

    await handler({ eventId: "event-1", snapshotId: "snapshot-1" });

    expect(repository.completeCandidateSnapshot).not.toHaveBeenCalled();
    expect(repository.recordWinnerResult).not.toHaveBeenCalled();
  });

  it("does not fetch randomness after a result already exists", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "awaiting_randomness",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    vi.mocked(repository.findCandidateSnapshot).mockResolvedValue(null);
    vi.mocked(repository.findRandomnessRecord).mockResolvedValue(null);
    vi.mocked(repository.findWinnerResult).mockResolvedValue({
      resultId: "result-1",
      outcome: "selected_winners",
      winnerCount: 1,
    });
    const get = vi.fn();
    const handler = createWaitPublicRandomnessHandler({
      repository,
      randomness: { lockFutureRound: vi.fn(), get },
      clock: () => now,
    });

    await handler({ eventId: "event-1" });

    expect(get).not.toHaveBeenCalled();
    expect(repository.recordWinnerResult).not.toHaveBeenCalled();
  });

  it("waits when the randomness context is incomplete", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "awaiting_randomness",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    vi.mocked(repository.findCandidateSnapshot).mockResolvedValue({
      snapshotId: "snapshot-1",
      status: "complete",
      collectionCursor: null,
      candidateCount: null,
      snapshotDigest: null,
      drawRuleVersion: "0.1.0",
    });
    vi.mocked(repository.findRandomnessRecord).mockResolvedValue({
      randomnessId: "randomness-1",
      round: null,
      value: null,
      status: "locked",
    });
    vi.mocked(repository.findWinnerResult).mockResolvedValue(null);
    const get = vi.fn();
    const handler = createWaitPublicRandomnessHandler({
      repository,
      randomness: { lockFutureRound: vi.fn(), get },
      clock: () => now,
    });

    await handler({ eventId: "event-1" });

    expect(get).not.toHaveBeenCalled();
    expect(repository.failEvent).not.toHaveBeenCalled();
  });

  it("fails safely when the provider returns the wrong locked round", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "awaiting_randomness",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    vi.mocked(repository.findCandidateSnapshot).mockResolvedValue({
      snapshotId: "snapshot-1",
      status: "complete",
      collectionCursor: null,
      candidateCount: 2,
      snapshotDigest: "snapshot-digest",
      drawRuleVersion: "0.1.0",
    });
    vi.mocked(repository.findRandomnessRecord).mockResolvedValue({
      randomnessId: "randomness-1",
      round: "42",
      value: null,
      status: "locked",
    });
    vi.mocked(repository.findWinnerResult).mockResolvedValue(null);
    const handler = createWaitPublicRandomnessHandler({
      repository,
      randomness: {
        lockFutureRound: vi.fn(),
        get: vi.fn().mockResolvedValue({ round: "43", value: "beacon" }),
      },
      clock: () => now,
    });

    await handler({ eventId: "event-1" });

    expect(repository.listCandidates).not.toHaveBeenCalled();
    expect(repository.failEvent).toHaveBeenCalledWith(
      "event-1",
      "public_randomness_failed",
    );
  });
});

describe("publish_result_notification", () => {
  it("ignores a result task when the event no longer exists", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue(null);
    vi.mocked(repository.findWinnerResult).mockResolvedValue({
      resultId: "result-1",
      outcome: "selected_winners",
      winnerCount: 1,
    });
    const publish = vi.fn();
    const handler = createPublishResultNotificationHandler({
      repository,
      publish,
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(repository.findTargetPost).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("publishes the persisted result with target visibility and never redraws", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "drawn",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      latestEventPublicationId: "event-publication-1",
      publicId: "public-1",
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      authorAccountId: "organizer-1",
      visibility: "unlisted",
    });
    vi.mocked(repository.findWinnerResult).mockResolvedValue({
      resultId: "result-1",
      outcome: "selected_winners",
      winnerCount: 1,
    });
    vi.mocked(repository.listWinners).mockResolvedValue([
      { accountId: "winner-1", winnerPosition: 1 },
    ]);
    vi.mocked(repository.findAccount)
      .mockResolvedValueOnce({ accountId: "organizer-1", acct: "organizer" })
      .mockResolvedValueOnce({ accountId: "winner-1", acct: "winner" });
    vi.mocked(repository.findPublication).mockResolvedValue({
      publicationId: "event-publication-1",
      mastodonStatusId: "event-status-1",
      state: "published",
    });
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "result-publication-1",
      state: "pending",
    });
    const publish = vi.fn().mockResolvedValue({
      statusId: "result-status-1",
      url: "https://social.test/@lucky/result-status-1",
    });
    const handler = createPublishResultNotificationHandler({
      repository,
      publish,
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        visibility: "unlisted",
        inReplyToStatusId: "event-status-1",
        kind: "result_notification",
        status:
          "叮叮！中奖者是：@winner！请联系发布者 @organizer 进行兑奖。\n详情：https://giveaway.test/zh-CN/giveaways/public-1",
      }),
    );
    expect(repository.recordWinnerResult).not.toHaveBeenCalled();
    expect(repository.markPublicationPublished).toHaveBeenCalledWith({
      publicationId: "result-publication-1",
      mastodonStatusId: "result-status-1",
      mastodonStatusUrl: "https://social.test/@lucky/result-status-1",
    });
    expect(repository.markResultPublication).toHaveBeenCalledWith(
      "event-1",
      "result-publication-1",
    );
  });

  it("fails the event when Mastodon omits the canonical result URL", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "drawn",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
      latestEventPublicationId: "event-publication-1",
      publicId: "public-1",
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      authorAccountId: "organizer-1",
      visibility: "public",
    });
    vi.mocked(repository.findWinnerResult).mockResolvedValue({
      resultId: "result-1",
      outcome: "selected_winners",
      winnerCount: 1,
    });
    vi.mocked(repository.listWinners).mockResolvedValue([
      { accountId: "winner-1", winnerPosition: 1 },
    ]);
    vi.mocked(repository.findAccount)
      .mockResolvedValueOnce({ accountId: "organizer-1", acct: "organizer" })
      .mockResolvedValueOnce({ accountId: "winner-1", acct: "winner" });
    vi.mocked(repository.findPublication).mockResolvedValue({
      publicationId: "event-publication-1",
      mastodonStatusId: "event-status-1",
      state: "published",
    });
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "result-publication-1",
      state: "pending",
    });
    const handler = createPublishResultNotificationHandler({
      repository,
      publish: vi.fn().mockResolvedValue({
        statusId: "result-status-1",
        url: null,
      }),
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await expect(handler({ eventId: "event-1" })).rejects.toThrow(
      "Published Mastodon status URL is missing.",
    );
    expect(repository.markPublicationPublished).not.toHaveBeenCalled();
    expect(repository.markResultPublication).not.toHaveBeenCalled();
    expect(repository.markPublicationFailed).toHaveBeenCalledWith({
      publicationId: "result-publication-1",
      errorCode: "mastodon_publication_failed",
    });
    expect(repository.failEvent).toHaveBeenCalledWith(
      "event-1",
      "result_notification_publication_failed",
    );
  });

  it("does nothing after the result was already published", async () => {
    const repository = createRepository();
    vi.mocked(repository.findEvent).mockResolvedValue({
      eventId: "event-1",
      state: "result_published",
      winnerCount: 1,
      targetPostId: "target-1",
      organizerAccountId: "organizer-1",
    });
    vi.mocked(repository.findWinnerResult).mockResolvedValue({
      resultId: "result-1",
      outcome: "selected_winners",
      winnerCount: 1,
    });
    const publish = vi.fn();
    const handler = createPublishResultNotificationHandler({
      repository,
      publish,
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(repository.findTargetPost).not.toHaveBeenCalled();
    expect(repository.createPublication).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("fails when the result publication context is not public and complete", async () => {
    const repository = createRepository();
    arrangePublication(repository);
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      visibility: "private",
    });
    const publish = vi.fn();
    const handler = createPublishResultNotificationHandler({
      repository,
      publish,
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(repository.failEvent).toHaveBeenCalledWith(
      "event-1",
      "result_publication_context_missing",
    );
    expect(repository.createPublication).not.toHaveBeenCalled();
    expect(publish).not.toHaveBeenCalled();
  });

  it("finalizes an already-published notification without republishing", async () => {
    const repository = createRepository();
    arrangePublication(repository, "no_winner");
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "result-publication-1",
      state: "published",
      mastodonStatusId: "result-status-1",
      mastodonStatusUrl: "https://social.test/@bot/result-status-1",
    });
    const publish = vi.fn();
    const handler = createPublishResultNotificationHandler({
      repository,
      publish,
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(repository.createPublication).toHaveBeenCalledWith(
      expect.objectContaining({
        messageKey: "PublicGiveaway.resultNoWinner",
      }),
    );
    expect(publish).not.toHaveBeenCalled();
    expect(repository.markResultPublication).toHaveBeenCalledWith(
      "event-1",
      "result-publication-1",
    );
  });

  it("links a permanently failed notification so the public timeline can disclose it", async () => {
    const repository = createRepository();
    arrangePublication(repository);
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "result-publication-1",
      state: "pending",
    });
    const execute = vi.fn().mockResolvedValue("permanent_failed");
    const handler = createPublishResultNotificationHandler({
      repository,
      botPublication: { execute },
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(repository.markResultPublicationFailed).toHaveBeenCalledWith(
      "event-1",
      "result-publication-1",
    );
  });

  it("links an already-permanently-failed notification without executing it", async () => {
    const repository = createRepository();
    arrangePublication(repository);
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "result-publication-1",
      state: "permanent_failed",
    });
    const execute = vi.fn();
    const handler = createPublishResultNotificationHandler({
      repository,
      botPublication: { execute },
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(execute).not.toHaveBeenCalled();
    expect(repository.markResultPublicationFailed).toHaveBeenCalledWith(
      "event-1",
      "result-publication-1",
    );
  });

  it("validates the accepted URL before finalizing a bot-published result", async () => {
    const repository = createRepository();
    arrangePublication(repository);
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "result-publication-1",
      state: "pending",
    });
    vi.mocked(repository.findPublication)
      .mockResolvedValueOnce({
        publicationId: "event-publication-1",
        mastodonStatusId: "event-status-1",
        mastodonStatusUrl: "https://social.test/@bot/event-status-1",
        state: "published",
      })
      .mockResolvedValueOnce({
        publicationId: "result-publication-1",
        mastodonStatusId: "result-status-1",
        mastodonStatusUrl: "https://social.test/@bot/result-status-1",
        state: "published",
      });
    const execute = vi.fn().mockResolvedValue("published");
    const handler = createPublishResultNotificationHandler({
      repository,
      botPublication: { execute },
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(repository.markResultPublication).toHaveBeenCalledWith(
      "event-1",
      "result-publication-1",
    );
  });

  it("separates everyone-wins mentions from the organizer and uses the event id URL fallback", async () => {
    const repository = createRepository();
    arrangePublication(repository, "everyone_wins");
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "result-publication-1",
      state: "pending",
    });
    const publish = vi.fn().mockResolvedValue({
      statusId: "result-status-1",
      url: "https://social.test/@bot/result-status-1",
    });
    const handler = createPublishResultNotificationHandler({
      repository,
      publish,
      publicWebOrigin: "https://giveaway.test/base",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(repository.createPublication).toHaveBeenCalledWith(
      expect.objectContaining({
        messageKey: "PublicGiveaway.resultEveryoneWins",
      }),
    );
    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        status:
          "叮叮！中奖者是：@winner！请联系发布者 @organizer 进行兑奖。\n详情：https://giveaway.test/zh-CN/giveaways/event-1",
      }),
    );
  });

  it("keeps the organizer-only no-winner announcement", async () => {
    const repository = createRepository();
    arrangePublication(repository, "no_winner");
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "result-publication-1",
      state: "pending",
    });
    const publish = vi.fn().mockResolvedValue({
      statusId: "result-status-1",
      url: "https://social.test/@bot/result-status-1",
    });
    const handler = createPublishResultNotificationHandler({
      repository,
      publish,
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await handler({ eventId: "event-1" });

    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        status:
          "@organizer 本次抽奖没有符合条件的参与者。\n详情：https://giveaway.test/zh-CN/giveaways/event-1",
      }),
    );
  });

  it("rejects a non-HTTP URL on an already-published notification", async () => {
    const repository = createRepository();
    arrangePublication(repository);
    vi.mocked(repository.createPublication).mockResolvedValue({
      publicationId: "result-publication-1",
      state: "published",
      mastodonStatusId: "result-status-1",
      mastodonStatusUrl: "ftp://social.test/result-status-1",
    });
    const publish = vi.fn();
    const handler = createPublishResultNotificationHandler({
      repository,
      publish,
      publicWebOrigin: "https://giveaway.test",
      locale: "zh-CN",
    });

    await expect(handler({ eventId: "event-1" })).rejects.toThrow(
      "Published Mastodon status URL must use HTTP or HTTPS.",
    );
    expect(publish).not.toHaveBeenCalled();
    expect(repository.markResultPublication).not.toHaveBeenCalled();
  });
});
