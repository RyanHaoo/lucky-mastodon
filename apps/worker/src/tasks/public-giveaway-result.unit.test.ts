import { describe, expect, it, vi } from "vitest";
import {
  createClosePublicGiveawayHandler,
  createFinalizePublicGiveawaySnapshotHandler,
  createFreezeFavoriteCandidatesHandler,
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
    findCandidateSnapshot: vi.fn(),
    startCandidateFreeze: vi.fn(),
    persistFreezePage: vi.fn(),
    listEligibleCandidateInputs: vi.fn(),
    completeCandidateSnapshot: vi.fn(),
    failCandidateFreeze: vi.fn(),
    failEvent: vi.fn(),
    upsertAccount: vi.fn(),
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
  };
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
      drawRuleVersion: "0.1.0",
      initialCursor: "blocks:",
      now,
    });
  });
});

describe("freeze_favorite_candidates", () => {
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
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      mastodonStatusId: "status-1",
      authorAccountId: "organizer-1",
      visibility: "public",
    });
    vi.mocked(repository.findAccount).mockResolvedValue({
      accountId: "organizer-1",
      mastodonAccountId: "organizer-external",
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
      blockedMastodonAccountIds: ["blocked-1"],
      candidateAccountIds: [],
      now,
    });
  });

  it("fails gracefully when a required external collection call fails", async () => {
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
      collectionCursor: "favorites:",
      drawRuleVersion: "0.1.0",
    });
    vi.mocked(repository.findEventAuthorization).mockResolvedValue({
      encryptedCredential: "encrypted-token",
    });
    vi.mocked(repository.findTargetPost).mockResolvedValue({
      targetPostId: "target-1",
      mastodonStatusId: "status-1",
      authorAccountId: "organizer-1",
      visibility: "public",
    });
    vi.mocked(repository.findAccount).mockResolvedValue({
      accountId: "organizer-1",
      mastodonAccountId: "organizer-external",
    });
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
      failureCode: "favorite_collection_failed",
      now,
    });
  });
});

describe("snapshot finalization and randomness", () => {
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
});

describe("publish_result_notification", () => {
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
      mastodonStatusId: "status-1",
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
      mastodonStatusId: "status-1",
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
});
