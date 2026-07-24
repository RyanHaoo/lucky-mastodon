import {
  INSTANCE_FAILURE_CODES,
  InstanceOperationError,
} from "@lucky-mastodon/mastodon";
import { describe, expect, it, vi } from "vitest";
import {
  type BotPublicationRepository,
  createBotPublicationService,
} from "./bot-publication.js";

const now = new Date("2026-07-18T04:00:00.000Z");
const publication = {
  publicationId: "10000000-0000-4000-8000-000000000001",
  kind: "creation_link",
  state: "pending",
  visibility: "direct",
  replyToStatusId: "status-1",
  idempotencyKey: "creation:link-1",
  contentFingerprint: "",
  firstAttemptAt: null,
};
const request = {
  kind: "creation_link" as const,
  status: "@organizer Create: https://giveaway.test/create/token",
  visibility: "direct" as const,
  inReplyToStatusId: "status-1",
  idempotencyKey: "creation:link-1",
};

function repository(): BotPublicationRepository {
  return {
    findPublication: vi.fn().mockResolvedValue(publication),
    prepareBotPublicationAttempt: vi.fn().mockImplementation(async (input) => ({
      ...publication,
      state: "attempting",
      contentFingerprint: input.contentFingerprint,
      firstAttemptAt: now,
    })),
    markBotPublicationAmbiguous: vi.fn(),
    markBotPublicationDeferred: vi.fn(),
    markBotPublicationPermanentFailed: vi.fn(),
    acceptBotPublication: vi.fn(),
    markBotPublicationReconciled: vi.fn(),
    recordInstanceRecoveryFailure: vi.fn().mockResolvedValue({
      recoveryId: "10000000-0000-4000-8000-000000000002",
      nextProbeAt: new Date("2026-07-18T04:00:30.000Z"),
    }),
    markInstanceRecoveryRecovered: vi.fn(),
    enqueueJob: vi.fn(),
  };
}

function service(
  repo: BotPublicationRepository,
  overrides: Record<string, unknown> = {},
) {
  return createBotPublicationService({
    repository: repo,
    botAccountId: "bot-1",
    botInstanceConnectionId: "connection-bot",
    creationLinkValiditySeconds: 172_800,
    publish: vi.fn().mockResolvedValue({
      statusId: "published-1",
      url: "https://mastodon.test/@bot/1",
      acceptedAt: now,
    }),
    listStatusesPage: vi
      .fn()
      .mockResolvedValue({ statuses: [], nextCursor: null }),
    clock: () => now,
    ...overrides,
  });
}

describe("Bot publication service", () => {
  it.each(["published", "permanent_failed"] as const)(
    "returns an existing terminal %s publication without posting again",
    async (state) => {
      const repo = repository();
      vi.mocked(repo.findPublication).mockResolvedValue({
        ...publication,
        state,
      });
      const publish = vi.fn();

      await expect(
        service(repo, { publish }).execute({
          publicationId: publication.publicationId,
          request,
        }),
      ).resolves.toBe(state);

      expect(publish).not.toHaveBeenCalled();
      expect(repo.prepareBotPublicationAttempt).not.toHaveBeenCalled();
      if (state === "published") {
        expect(repo.markInstanceRecoveryRecovered).toHaveBeenCalled();
      } else {
        expect(repo.markInstanceRecoveryRecovered).not.toHaveBeenCalled();
      }
    },
  );

  it.each(["published", "permanent_failed"] as const)(
    "honors a concurrent transition to %s while preparing an attempt",
    async (state) => {
      const repo = repository();
      vi.mocked(repo.prepareBotPublicationAttempt).mockResolvedValue({
        ...publication,
        state,
      });
      const publish = vi.fn();

      await expect(
        service(repo, { publish }).execute({
          publicationId: publication.publicationId,
          request,
        }),
      ).resolves.toBe(state);

      expect(publish).not.toHaveBeenCalled();
    },
  );

  it("rejects missing publications before and during attempt preparation", async () => {
    const missingRepo = repository();
    vi.mocked(missingRepo.findPublication).mockResolvedValue(null);
    await expect(
      service(missingRepo).execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).rejects.toThrow("PUBLICATION_NOT_FOUND");
    await expect(
      service(missingRepo).reconcile(publication.publicationId),
    ).rejects.toThrow("PUBLICATION_NOT_FOUND");

    const concurrentlyMissingRepo = repository();
    vi.mocked(
      concurrentlyMissingRepo.prepareBotPublicationAttempt,
    ).mockResolvedValue(null);
    await expect(
      service(concurrentlyMissingRepo).execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).rejects.toThrow("PUBLICATION_NOT_FOUND");
  });

  it.each([
    { kind: "result" },
    { visibility: "public" },
    { replyToStatusId: "different-status" },
    { idempotencyKey: "different-key" },
  ])("rejects a publication binding mismatch %#", async (change) => {
    const repo = repository();
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      ...change,
    });

    await expect(
      service(repo).execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).rejects.toThrow("PUBLICATION_BINDING_MISMATCH");
  });

  it("records one accepted POST with its original acceptance timestamp", async () => {
    const repo = repository();

    await expect(
      service(repo).execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).resolves.toBe("published");

    expect(repo.prepareBotPublicationAttempt).toHaveBeenCalledWith({
      publicationId: publication.publicationId,
      contentFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      now,
    });
    expect(repo.acceptBotPublication).toHaveBeenCalledWith({
      publicationId: publication.publicationId,
      mastodonStatusId: "published-1",
      mastodonStatusUrl: "https://mastodon.test/@bot/1",
      acceptedAt: now,
      creationLinkValiditySeconds: 172_800,
    });
    expect(repo.markInstanceRecoveryRecovered).toHaveBeenCalledWith({
      instanceConnectionId: "connection-bot",
      operationFamily: "bot_publication",
      now,
    });
  });

  it("defers a definite outage behind one durable recovery episode", async () => {
    const repo = repository();
    const publish = vi.fn().mockRejectedValue(
      new InstanceOperationError({
        classification: "recoverable_definite",
        code: INSTANCE_FAILURE_CODES.timeout,
      }),
    );

    await expect(
      service(repo, { publish }).execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).resolves.toBe("deferred");

    expect(repo.markBotPublicationDeferred).toHaveBeenCalled();
    expect(repo.enqueueJob).toHaveBeenCalledWith({
      taskType: "recover_instance_operation",
      entityId: "10000000-0000-4000-8000-000000000002",
      startAfter: new Date("2026-07-18T04:00:30.000Z"),
    });
  });

  it("enqueues an immediate recovery probe when no deferred time is returned", async () => {
    const repo = repository();
    vi.mocked(repo.recordInstanceRecoveryFailure).mockResolvedValue({
      recoveryId: "10000000-0000-4000-8000-000000000002",
      nextProbeAt: null,
    });
    const publish = vi.fn().mockRejectedValue(
      new InstanceOperationError({
        classification: "recoverable_definite",
        code: INSTANCE_FAILURE_CODES.connection,
      }),
    );

    await expect(
      service(repo, { publish }).execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).resolves.toBe("deferred");

    expect(repo.enqueueJob).toHaveBeenCalledWith({
      taskType: "recover_instance_operation",
      entityId: "10000000-0000-4000-8000-000000000002",
      startAfter: undefined,
    });
  });

  it("propagates errors outside the classified failure boundary", async () => {
    const genericRepo = repository();
    const genericError = new Error("programming defect");
    await expect(
      service(genericRepo, {
        publish: vi.fn().mockRejectedValue(genericError),
      }).execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).rejects.toBe(genericError);

    const successRepo = repository();
    const invalidSuccessError = new InstanceOperationError({
      classification: "success",
      code: INSTANCE_FAILURE_CODES.success,
    });
    await expect(
      service(successRepo, {
        publish: vi.fn().mockRejectedValue(invalidSuccessError),
      }).execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).rejects.toBe(invalidSuccessError);
  });

  it("never blindly reposts an ambiguous publication", async () => {
    const repo = repository();
    const publish = vi.fn().mockRejectedValue(
      new InstanceOperationError({
        classification: "recoverable_ambiguous",
        code: INSTANCE_FAILURE_CODES.connection,
      }),
    );
    const boundary = service(repo, { publish });

    await expect(
      boundary.execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).resolves.toBe("ambiguous");
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      state: "ambiguous",
      contentFingerprint: "fingerprint",
      firstAttemptAt: now,
    });
    await expect(
      boundary.execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).resolves.toBe("ambiguous");

    expect(publish).toHaveBeenCalledTimes(1);
    expect(repo.enqueueJob).toHaveBeenCalledWith({
      taskType: "reconcile_bot_publication",
      entityId: publication.publicationId,
    });
  });

  it.each([
    INSTANCE_FAILURE_CODES.authorizationInvalid,
    INSTANCE_FAILURE_CODES.permissionDenied,
    INSTANCE_FAILURE_CODES.requestInvalid,
    INSTANCE_FAILURE_CODES.resourceMissing,
    INSTANCE_FAILURE_CODES.identityMismatch,
    INSTANCE_FAILURE_CODES.unsafe,
    INSTANCE_FAILURE_CODES.incompatible,
    INSTANCE_FAILURE_CODES.responseInvalid,
  ])("stops immediately on permanent rejection %s", async (code) => {
    const repo = repository();
    const publish = vi.fn().mockRejectedValue(
      new InstanceOperationError({
        classification: "permanent",
        code,
      }),
    );

    await expect(
      service(repo, { publish }).execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).resolves.toBe("permanent_failed");

    expect(repo.markBotPublicationPermanentFailed).toHaveBeenCalledWith({
      publicationId: publication.publicationId,
      errorCode: code,
      now,
    });
    expect(repo.enqueueJob).not.toHaveBeenCalled();
    expect(repo.markInstanceRecoveryRecovered).not.toHaveBeenCalled();
  });

  it("accepts exactly one reconciliation match using its original created_at", async () => {
    const repo = repository();
    const acceptedAt = new Date("2026-07-18T04:00:05.000Z");
    await service(repo).execute({
      publicationId: publication.publicationId,
      request,
    });
    const fingerprintCall = vi.mocked(repo.prepareBotPublicationAttempt).mock
      .calls[0]?.[0];
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      state: "ambiguous",
      contentFingerprint: fingerprintCall?.contentFingerprint ?? "",
      firstAttemptAt: now,
    });
    const listStatusesPage = vi.fn().mockResolvedValue({
      statuses: [
        {
          statusId: "matched-1",
          uri: null,
          url: "https://mastodon.test/@bot/matched-1",
          visibility: "direct",
          replyToStatusId: "status-1",
          normalizedContent: request.status,
          acceptedAt,
        },
      ],
      nextCursor: null,
    });

    await expect(
      service(repo, { listStatusesPage }).reconcile(publication.publicationId),
    ).resolves.toBe("published");

    expect(repo.acceptBotPublication).toHaveBeenCalledWith({
      publicationId: publication.publicationId,
      mastodonStatusId: "matched-1",
      mastodonStatusUrl: "https://mastodon.test/@bot/matched-1",
      acceptedAt,
      reconciledAt: now,
      creationLinkValiditySeconds: 172_800,
    });
  });

  it("returns an already-published reconciliation without searching", async () => {
    const repo = repository();
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      state: "published",
    });
    const listStatusesPage = vi.fn();

    await expect(
      service(repo, { listStatusesPage }).reconcile(publication.publicationId),
    ).resolves.toBe("published");

    expect(listStatusesPage).not.toHaveBeenCalled();
  });

  it.each([
    { state: "pending", firstAttemptAt: now, contentFingerprint: "expected" },
    {
      state: "ambiguous",
      firstAttemptAt: null,
      contentFingerprint: "expected",
    },
    { state: "ambiguous", firstAttemptAt: now, contentFingerprint: "" },
  ])("rejects an invalid reconciliation state %#", async (change) => {
    const repo = repository();
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      ...change,
    });

    await expect(
      service(repo).reconcile(publication.publicationId),
    ).rejects.toThrow("PUBLICATION_RECONCILIATION_INVALID");
  });

  it("treats statuses older than the attempt boundary as definitive absence", async () => {
    const repo = repository();
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      state: "ambiguous",
      contentFingerprint: "expected",
      firstAttemptAt: now,
    });
    const listStatusesPage = vi.fn().mockResolvedValue({
      statuses: [
        {
          statusId: "older",
          uri: null,
          url: null,
          visibility: "direct",
          replyToStatusId: "status-1",
          normalizedContent: request.status,
          acceptedAt: new Date("2026-07-18T03:59:59.000Z"),
        },
      ],
      nextCursor: "unused-after-boundary",
    });

    await expect(
      service(repo, { listStatusesPage }).reconcile(publication.publicationId),
    ).resolves.toBe("definitive_absence");

    expect(listStatusesPage).toHaveBeenCalledTimes(1);
  });

  it("defers classified reconciliation transport failures", async () => {
    const repo = repository();
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      state: "ambiguous",
      contentFingerprint: "expected",
      firstAttemptAt: now,
    });
    const error = new InstanceOperationError({
      classification: "recoverable_definite",
      code: INSTANCE_FAILURE_CODES.timeout,
    });

    await expect(
      service(repo, {
        listStatusesPage: vi.fn().mockRejectedValue(error),
      }).reconcile(publication.publicationId),
    ).resolves.toBe("deferred");

    expect(repo.markBotPublicationDeferred).toHaveBeenCalledWith({
      publicationId: publication.publicationId,
      errorCode: INSTANCE_FAILURE_CODES.timeout,
      now,
    });
  });

  it("propagates unclassified reconciliation failures", async () => {
    const repo = repository();
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      state: "ambiguous",
      contentFingerprint: "expected",
      firstAttemptAt: now,
    });
    const error = new Error("unexpected parser defect");

    await expect(
      service(repo, {
        listStatusesPage: vi.fn().mockRejectedValue(error),
      }).reconcile(publication.publicationId),
    ).rejects.toBe(error);
  });

  it("keeps multiple reconciliation matches operator-visible", async () => {
    const repo = repository();
    await service(repo).execute({
      publicationId: publication.publicationId,
      request,
    });
    const fingerprintCall = vi.mocked(repo.prepareBotPublicationAttempt).mock
      .calls[0]?.[0];
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      state: "ambiguous",
      contentFingerprint: fingerprintCall?.contentFingerprint ?? "",
      firstAttemptAt: now,
    });
    const matchingStatus = {
      statusId: "matched-1",
      uri: null,
      url: null,
      visibility: "direct",
      replyToStatusId: "status-1",
      normalizedContent: request.status,
      acceptedAt: now,
    };

    await expect(
      service(repo, {
        listStatusesPage: vi.fn().mockResolvedValue({
          statuses: [
            matchingStatus,
            { ...matchingStatus, statusId: "matched-2" },
          ],
          nextCursor: null,
        }),
      }).reconcile(publication.publicationId),
    ).resolves.toBe("uncertain");

    expect(repo.markBotPublicationAmbiguous).toHaveBeenCalledWith({
      publicationId: publication.publicationId,
      errorCode: "publication_multiple_matches",
      now,
    });
  });

  it("supports the system clock and reconciles fingerprints without a reply target", async () => {
    const repo = repository();
    await expect(
      service(repo, { clock: undefined }).execute({
        publicationId: publication.publicationId,
        request,
      }),
    ).resolves.toBe("published");

    expect(repo.prepareBotPublicationAttempt).toHaveBeenCalledWith({
      publicationId: publication.publicationId,
      contentFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
      now: expect.any(Date),
    });

    const reconciliationRepo = repository();
    vi.mocked(reconciliationRepo.findPublication).mockResolvedValue({
      ...publication,
      state: "ambiguous",
      replyToStatusId: null,
      contentFingerprint: "different-fingerprint",
      firstAttemptAt: now,
    });
    await expect(
      service(reconciliationRepo, {
        listStatusesPage: vi.fn().mockResolvedValue({
          statuses: [
            {
              statusId: "unrelated",
              uri: null,
              url: null,
              visibility: "direct",
              replyToStatusId: null,
              normalizedContent: request.status,
              acceptedAt: now,
            },
          ],
          nextCursor: null,
        }),
      }).reconcile(publication.publicationId),
    ).resolves.toBe("definitive_absence");
  });

  it("requires definitive absence before allowing the owning handler to retry", async () => {
    const repo = repository();
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      state: "ambiguous",
      contentFingerprint: "expected",
      firstAttemptAt: now,
    });

    await expect(
      service(repo).reconcile(publication.publicationId),
    ).resolves.toBe("definitive_absence");

    expect(repo.markBotPublicationDeferred).toHaveBeenCalledWith({
      publicationId: publication.publicationId,
      errorCode: "publication_definitively_absent",
      now,
    });
  });

  it("keeps operator-visible uncertainty when the safety bound cannot prove absence", async () => {
    const repo = repository();
    vi.mocked(repo.findPublication).mockResolvedValue({
      ...publication,
      state: "ambiguous",
      contentFingerprint: "expected",
      firstAttemptAt: new Date("2026-07-18T02:00:00.000Z"),
    });
    const listStatusesPage = vi.fn().mockResolvedValue({
      statuses: [
        {
          statusId: "unrelated",
          uri: null,
          url: null,
          visibility: "public",
          replyToStatusId: null,
          normalizedContent: "unrelated",
          acceptedAt: new Date("2026-07-18T04:00:00.000Z"),
        },
      ],
      nextCursor: "more-retained-statuses",
    });

    await expect(
      service(repo, {
        listStatusesPage,
        reconciliationPageLimit: 1,
      }).reconcile(publication.publicationId),
    ).resolves.toBe("uncertain");

    expect(repo.markBotPublicationAmbiguous).toHaveBeenCalledWith({
      publicationId: publication.publicationId,
      errorCode: "publication_search_bound_exhausted",
      now,
    });
    expect(repo.markBotPublicationDeferred).not.toHaveBeenCalled();
  });
});
