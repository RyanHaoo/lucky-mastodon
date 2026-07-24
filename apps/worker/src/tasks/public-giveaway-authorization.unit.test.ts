import {
  INSTANCE_FAILURE_CODES,
  InstanceOperationError,
} from "@lucky-mastodon/mastodon";
import { describe, expect, it, vi } from "vitest";
import {
  createCheckEventAuthorizationHandler,
  createCleanupEventAuthorizationHandler,
  createPublishAuthorizationRenewalHandler,
} from "./public-giveaway-authorization.js";
import { TaskHandlerError } from "./public-giveaway-creation.js";

function createRepository() {
  return {
    findEventAuthorization: vi.fn().mockResolvedValue({
      encryptedCredential: "encrypted-token",
      credentialState: "cleanup_pending",
      instanceConnectionId: "connection-1",
    }),
    deleteEventAuthorizationCredential: vi.fn().mockResolvedValue(true),
  };
}

describe("cleanup_event_authorization", () => {
  it.each(["configured", "dynamic"])(
    "revokes a %s connection token once and always deletes its ciphertext",
    async () => {
      const repository = createRepository();
      const revokeToken = vi.fn().mockResolvedValue(undefined);
      const handler = createCleanupEventAuthorizationHandler({
        repository,
        decryptCredential: (value) => `plain:${value}`,
        revokeToken,
        clock: () => new Date("2030-01-01T00:00:00.000Z"),
      });

      await handler({ eventId: "event-1" });

      expect(revokeToken).toHaveBeenCalledOnce();
      expect(revokeToken).toHaveBeenCalledWith({
        instanceConnectionId: "connection-1",
        accessToken: "plain:encrypted-token",
      });
      expect(
        repository.deleteEventAuthorizationCredential,
      ).toHaveBeenCalledWith({
        eventId: "event-1",
        outcomeCode: "instance_revoked",
        attemptedAt: new Date("2030-01-01T00:00:00.000Z"),
      });
    },
  );

  it("deletes ciphertext after an unconfirmed revocation without retrying", async () => {
    const repository = createRepository();
    const revokeToken = vi.fn().mockRejectedValue(new Error("outage"));
    const handler = createCleanupEventAuthorizationHandler({
      repository,
      decryptCredential: (value) => value,
      revokeToken,
    });

    await expect(handler({ eventId: "event-1" })).resolves.toBeUndefined();

    expect(revokeToken).toHaveBeenCalledOnce();
    expect(repository.deleteEventAuthorizationCredential).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "event-1",
        outcomeCode: "instance_revocation_unconfirmed",
      }),
    );
  });

  it("is a no-op after deletion", async () => {
    const repository = createRepository();
    const revokeToken = vi.fn();
    const handler = createCleanupEventAuthorizationHandler({
      repository,
      decryptCredential: (value) => value,
      revokeToken,
    });

    vi.mocked(repository.findEventAuthorization).mockResolvedValueOnce({
      encryptedCredential: null,
      credentialState: "deleted",
      instanceConnectionId: "connection-1",
    });
    await handler({ eventId: "event-1" });
    expect(
      repository.deleteEventAuthorizationCredential,
    ).not.toHaveBeenCalled();

    expect(revokeToken).not.toHaveBeenCalled();
  });

  it("ignores missing or active authorization", async () => {
    const repository = createRepository();
    const revokeToken = vi.fn();
    const handler = createCleanupEventAuthorizationHandler({
      repository,
      decryptCredential: (value) => value,
      revokeToken,
    });

    vi.mocked(repository.findEventAuthorization).mockResolvedValueOnce(null);
    await handler({ eventId: "missing" });
    vi.mocked(repository.findEventAuthorization).mockResolvedValueOnce({
      encryptedCredential: "token",
      credentialState: "active",
      instanceConnectionId: "connection-1",
    });
    await handler({ eventId: "active" });
    expect(
      repository.deleteEventAuthorizationCredential,
    ).not.toHaveBeenCalled();
  });
});

describe("check_event_authorization", () => {
  function healthRepository(
    instanceOrigin = "https://another.example",
    instanceConnectionId = "connection-1",
  ) {
    return {
      findEvent: vi.fn().mockResolvedValue({
        eventId: "event-1",
        state: "active",
        deadlineAt: new Date("2030-01-02T00:00:00.000Z"),
        organizerAccountId: "organizer-1",
      }),
      findEventAuthorization: vi.fn().mockResolvedValue({
        encryptedCredential: "encrypted-token",
        credentialState: "active",
        instanceConnectionId,
      }),
      findAccount: vi.fn().mockResolvedValue({
        canonicalActorUri: `${instanceOrigin}/users/organizer`,
      }),
      findAccountRepresentationForConnection: vi.fn().mockResolvedValue({
        representation: { mastodonAccountId: "instance-organizer" },
      }),
      findMastodonInstanceConnection: vi.fn().mockResolvedValue({
        instanceOrigin,
        status: "active",
      }),
      findAuthorizationRenewalLinkByEventId: vi.fn().mockResolvedValue(null),
      createOrGetAuthorizationRenewalLink: vi.fn().mockResolvedValue({}),
    };
  }

  it.each([
    ["configured", "https://bot.example", "connection-configured"],
    ["dynamic", "https://another.example", "connection-dynamic"],
  ] as const)(
    "uses the same valid and invalid health contract for a %s connection",
    async (_kind, instanceOrigin, instanceConnectionId) => {
      const repository = healthRepository(instanceOrigin, instanceConnectionId);
      const checkAuthorization = vi.fn().mockResolvedValueOnce("valid");
      const createRenewalSecret = vi.fn().mockReturnValue({
        tokenDigest: "digest",
        encryptedToken: "encrypted-renewal",
        expiresAt: new Date("2030-01-03T00:00:00.000Z"),
      });
      const handler = createCheckEventAuthorizationHandler({
        repository,
        decryptCredential: () => "token",
        createRenewalSecret,
        checkAuthorization,
        clock: () => new Date("2030-01-01T00:00:00.000Z"),
      });
      await handler({ eventId: "event-1" });
      expect(createRenewalSecret).not.toHaveBeenCalled();

      checkAuthorization.mockResolvedValueOnce("invalid");
      await handler({ eventId: "event-1" });
      expect(
        repository.createOrGetAuthorizationRenewalLink,
      ).toHaveBeenCalledWith({
        eventId: "event-1",
        organizerAccountId: "organizer-1",
        instanceConnectionId,
        tokenDigest: "digest",
        encryptedToken: "encrypted-renewal",
        expiresAt: new Date("2030-01-02T00:00:00.000Z"),
        publicationTaskRunAt: new Date("2030-01-01T00:00:00.000Z"),
      });
    },
  );

  it("applies operator blocks prospectively only when invalid authorization needs renewal", async () => {
    const repository = healthRepository();
    const handler = createCheckEventAuthorizationHandler({
      repository,
      decryptCredential: () => "token",
      createRenewalSecret: vi.fn(),
      checkAuthorization: vi.fn().mockResolvedValue("invalid"),
      blockedMastodonOrigins: new Set(["https://another.example"]),
    });
    await handler({ eventId: "event-1" });
    expect(
      repository.createOrGetAuthorizationRenewalLink,
    ).not.toHaveBeenCalled();
  });

  it("retries transient checks before the deadline and stops at the cutoff", async () => {
    const repository = healthRepository();
    const now = new Date("2030-01-01T00:00:00.000Z");
    const handler = createCheckEventAuthorizationHandler({
      repository,
      decryptCredential: () => "token",
      createRenewalSecret: vi.fn(),
      checkAuthorization: vi.fn().mockRejectedValue(
        new InstanceOperationError({
          classification: "recoverable_definite",
          code: INSTANCE_FAILURE_CODES.timeout,
        }),
      ),
      clock: () => now,
    });

    await expect(handler({ eventId: "event-1" })).rejects.toMatchObject({
      code: INSTANCE_FAILURE_CODES.timeout,
      retryable: true,
      retryAt: new Date("2030-01-01T00:05:00.000Z"),
    });

    vi.mocked(repository.findEvent).mockResolvedValueOnce({
      eventId: "event-1",
      state: "active",
      deadlineAt: new Date("2030-01-01T00:00:00.500Z"),
      organizerAccountId: "organizer-1",
    });
    const terminal = handler({ eventId: "event-1" });
    await expect(terminal).rejects.toBeInstanceOf(TaskHandlerError);
    await expect(terminal).rejects.toMatchObject({
      code: INSTANCE_FAILURE_CODES.timeout,
      retryable: false,
    });
  });

  it.each([
    INSTANCE_FAILURE_CODES.authorizationInvalid,
    INSTANCE_FAILURE_CODES.permissionDenied,
  ])(
    "turns permanent authorization outcome %s into one renewal without retry",
    async (code) => {
      const repository = healthRepository();
      const handler = createCheckEventAuthorizationHandler({
        repository,
        decryptCredential: () => "token",
        createRenewalSecret: () => ({
          tokenDigest: "digest",
          encryptedToken: "encrypted-renewal",
          expiresAt: new Date("2030-01-03T00:00:00.000Z"),
        }),
        checkAuthorization: vi.fn().mockRejectedValue(
          new InstanceOperationError({
            classification: "permanent",
            code,
          }),
        ),
        clock: () => new Date("2030-01-01T00:00:00.000Z"),
      });

      await expect(handler({ eventId: "event-1" })).resolves.toBeUndefined();
      expect(
        repository.createOrGetAuthorizationRenewalLink,
      ).toHaveBeenCalledOnce();
    },
  );

  it.each([
    INSTANCE_FAILURE_CODES.requestInvalid,
    INSTANCE_FAILURE_CODES.resourceMissing,
    INSTANCE_FAILURE_CODES.identityMismatch,
    INSTANCE_FAILURE_CODES.unsafe,
    INSTANCE_FAILURE_CODES.incompatible,
    INSTANCE_FAILURE_CODES.responseInvalid,
  ])("stops permanent authorization outcome %s without retry", async (code) => {
    const repository = healthRepository();
    const handler = createCheckEventAuthorizationHandler({
      repository,
      decryptCredential: () => "token",
      createRenewalSecret: vi.fn(),
      checkAuthorization: vi.fn().mockRejectedValue(
        new InstanceOperationError({
          classification: "permanent",
          code,
        }),
      ),
    });

    await expect(handler({ eventId: "event-1" })).rejects.toMatchObject({
      code,
      retryable: false,
    });
    expect(
      repository.createOrGetAuthorizationRenewalLink,
    ).not.toHaveBeenCalled();
  });
});

describe("publish_authorization_renewal", () => {
  it("publishes one direct event-bound warning and records delivery", async () => {
    const repository = {
      findAuthorizationRenewalLink: vi.fn().mockResolvedValue({
        renewalLinkId: "renewal-1",
        eventId: "event-1",
        organizerAccountId: "organizer-1",
        encryptedToken: "encrypted-renewal",
        expiresAt: new Date("2030-01-02T00:00:00.000Z"),
        usedAt: null,
        deliveryPublicationId: null,
      }),
      findEvent: vi.fn().mockResolvedValue({
        state: "active",
        latestEventPublicationId: "event-publication-1",
      }),
      findAccount: vi
        .fn()
        .mockResolvedValue({ acct: "organizer@remote.example" }),
      findPublication: vi.fn().mockResolvedValue({
        publicationId: "event-publication-1",
        state: "published",
        mastodonStatusId: "bot-event-status",
      }),
      createPublication: vi.fn().mockResolvedValue({
        publicationId: "renewal-publication-1",
        state: "pending",
      }),
      markPublicationPublished: vi.fn(),
      markPublicationFailed: vi.fn(),
      markAuthorizationRenewalLinkDelivered: vi.fn(),
    };
    const publish = vi.fn().mockResolvedValue({
      statusId: "warning-status",
      url: "https://bot.example/@bot/warning-status",
    });
    const handler = createPublishAuthorizationRenewalHandler({
      repository,
      decryptRenewalToken: () => "renewal-token",
      publish,
      publicWebOrigin: "https://app.example",
      locale: "zh-CN",
      clock: () => new Date("2030-01-01T00:00:00.000Z"),
    });

    await handler({ renewalLinkId: "renewal-1" });

    expect(publish).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "authorization_renewal",
        visibility: "direct",
        inReplyToStatusId: "bot-event-status",
        status: expect.stringContaining(
          "https://app.example/zh-CN/renew/renewal-token",
        ),
      }),
    );
    expect(
      repository.markAuthorizationRenewalLinkDelivered,
    ).toHaveBeenCalledWith("renewal-1", "renewal-publication-1");
  });

  it.each([
    ["expired", { expiresAt: new Date("2030-01-01T00:00:00.000Z") }],
    ["used", { usedAt: new Date("2029-12-31T23:59:00.000Z") }],
    ["delivered", { deliveryPublicationId: "publication-existing" }],
  ] as const)("does not republish a %s renewal", async (_name, override) => {
    const repository = {
      findAuthorizationRenewalLink: vi.fn().mockResolvedValue({
        renewalLinkId: "renewal-1",
        eventId: "event-1",
        organizerAccountId: "organizer-1",
        encryptedToken: "encrypted-renewal",
        expiresAt: new Date("2030-01-02T00:00:00.000Z"),
        usedAt: null,
        deliveryPublicationId: null,
        ...override,
      }),
      findEvent: vi.fn().mockResolvedValue({
        state: "active",
        latestEventPublicationId: "event-publication-1",
      }),
      findAccount: vi
        .fn()
        .mockResolvedValue({ acct: "organizer@remote.example" }),
      findPublication: vi.fn().mockResolvedValue({
        mastodonStatusId: "bot-event-status",
      }),
      createPublication: vi.fn(),
      markPublicationPublished: vi.fn(),
      markPublicationFailed: vi.fn(),
      markAuthorizationRenewalLinkDelivered: vi.fn(),
    };
    const publish = vi.fn();
    const handler = createPublishAuthorizationRenewalHandler({
      repository,
      decryptRenewalToken: () => "renewal-token",
      publish,
      publicWebOrigin: "https://app.example",
      locale: "zh-CN",
      clock: () => new Date("2030-01-01T00:00:00.000Z"),
    });

    await handler({ renewalLinkId: "renewal-1" });

    expect(publish).not.toHaveBeenCalled();
    expect(repository.createPublication).not.toHaveBeenCalled();
  });
});
