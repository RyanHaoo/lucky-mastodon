import { describe, expect, it, vi } from "vitest";
import { createCleanupEventAuthorizationHandler } from "./public-giveaway-authorization.js";

function createRepository() {
  return {
    findEventAuthorization: vi.fn().mockResolvedValue({
      encryptedCredential: "encrypted-token",
      credentialState: "cleanup_pending",
      instanceOrigin: "https://remote.example",
      oauthRegistrationId: "registration-1",
    }),
    findRemoteOauthRegistration: vi.fn().mockResolvedValue({
      instanceOrigin: "https://remote.example",
      clientId: "client-1",
      encryptedClientSecret: "encrypted-secret",
    }),
    deleteEventAuthorizationCredential: vi.fn().mockResolvedValue(true),
  };
}

describe("cleanup_event_authorization", () => {
  it("revokes a remote token once and always deletes its ciphertext", async () => {
    const repository = createRepository();
    const revokeRemoteToken = vi.fn().mockResolvedValue(undefined);
    const handler = createCleanupEventAuthorizationHandler({
      repository,
      decryptCredential: (value) => `plain:${value}`,
      revokeRemoteToken,
      clock: () => new Date("2030-01-01T00:00:00.000Z"),
    });

    await handler({ eventId: "event-1" });

    expect(revokeRemoteToken).toHaveBeenCalledOnce();
    expect(revokeRemoteToken).toHaveBeenCalledWith({
      instanceOrigin: "https://remote.example",
      accessToken: "plain:encrypted-token",
      clientId: "client-1",
      clientSecret: "plain:encrypted-secret",
    });
    expect(repository.deleteEventAuthorizationCredential).toHaveBeenCalledWith({
      eventId: "event-1",
      outcomeCode: "remote_revoked",
      attemptedAt: new Date("2030-01-01T00:00:00.000Z"),
    });
  });

  it("deletes ciphertext after an unconfirmed revocation without retrying", async () => {
    const repository = createRepository();
    const revokeRemoteToken = vi.fn().mockRejectedValue(new Error("outage"));
    const handler = createCleanupEventAuthorizationHandler({
      repository,
      decryptCredential: (value) => value,
      revokeRemoteToken,
    });

    await expect(handler({ eventId: "event-1" })).resolves.toBeUndefined();

    expect(revokeRemoteToken).toHaveBeenCalledOnce();
    expect(repository.deleteEventAuthorizationCredential).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "event-1",
        outcomeCode: "remote_revocation_unconfirmed",
      }),
    );
  });

  it("is a no-op after deletion and directly deletes local credentials", async () => {
    const repository = createRepository();
    const revokeRemoteToken = vi.fn();
    const handler = createCleanupEventAuthorizationHandler({
      repository,
      decryptCredential: (value) => value,
      revokeRemoteToken,
    });

    vi.mocked(repository.findEventAuthorization).mockResolvedValueOnce({
      encryptedCredential: null,
      credentialState: "deleted",
      instanceOrigin: "https://remote.example",
      oauthRegistrationId: "registration-1",
    });
    await handler({ eventId: "event-1" });
    expect(
      repository.deleteEventAuthorizationCredential,
    ).not.toHaveBeenCalled();

    vi.mocked(repository.findEventAuthorization).mockResolvedValueOnce({
      encryptedCredential: "encrypted-token",
      credentialState: "cleanup_pending",
      instanceOrigin: "https://bot.example",
      oauthRegistrationId: null,
    });
    await handler({ eventId: "event-2" });
    expect(revokeRemoteToken).not.toHaveBeenCalled();
    expect(repository.deleteEventAuthorizationCredential).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "event-2",
        outcomeCode: "authorization_deleted",
      }),
    );
  });

  it("ignores missing or active authorization and deletes when registration is missing", async () => {
    const repository = createRepository();
    const revokeRemoteToken = vi.fn();
    const handler = createCleanupEventAuthorizationHandler({
      repository,
      decryptCredential: (value) => value,
      revokeRemoteToken,
    });

    vi.mocked(repository.findEventAuthorization).mockResolvedValueOnce(null);
    await handler({ eventId: "missing" });
    vi.mocked(repository.findEventAuthorization).mockResolvedValueOnce({
      encryptedCredential: "token",
      credentialState: "active",
      instanceOrigin: "https://remote.example",
      oauthRegistrationId: "registration-1",
    });
    await handler({ eventId: "active" });
    expect(
      repository.deleteEventAuthorizationCredential,
    ).not.toHaveBeenCalled();

    vi.mocked(repository.findEventAuthorization).mockResolvedValueOnce({
      encryptedCredential: "token",
      credentialState: "cleanup_pending",
      instanceOrigin: "https://remote.example",
      oauthRegistrationId: "registration-1",
    });
    vi.mocked(repository.findRemoteOauthRegistration).mockResolvedValueOnce(
      null,
    );
    await handler({ eventId: "missing-registration" });
    expect(repository.deleteEventAuthorizationCredential).toHaveBeenCalledWith(
      expect.objectContaining({
        eventId: "missing-registration",
        outcomeCode: "remote_revocation_unconfirmed",
      }),
    );
  });
});
