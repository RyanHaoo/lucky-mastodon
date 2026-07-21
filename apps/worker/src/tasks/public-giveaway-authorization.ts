export interface EventAuthorizationCleanupRepository {
  findEventAuthorization(eventId: string): Promise<{
    encryptedCredential: string | null;
    credentialState: string;
    instanceOrigin: string | null;
    oauthRegistrationId: string | null;
  } | null>;
  findRemoteOauthRegistration(registrationId: string): Promise<{
    instanceOrigin: string;
    clientId: string;
    encryptedClientSecret: string;
  } | null>;
  deleteEventAuthorizationCredential(input: {
    eventId: string;
    outcomeCode: string;
    attemptedAt: Date;
  }): Promise<boolean>;
}

export function createCleanupEventAuthorizationHandler(dependencies: {
  repository: EventAuthorizationCleanupRepository;
  decryptCredential: (encryptedCredential: string) => string;
  revokeRemoteToken: (input: {
    instanceOrigin: string;
    accessToken: string;
    clientId: string;
    clientSecret: string;
  }) => Promise<void>;
  clock?: () => Date;
}) {
  return async ({ eventId }: { eventId: string }) => {
    const authorization =
      await dependencies.repository.findEventAuthorization(eventId);
    if (!authorization || authorization.credentialState === "deleted") {
      return;
    }
    if (
      authorization.credentialState !== "cleanup_pending" ||
      !authorization.encryptedCredential
    ) {
      return;
    }

    const attemptedAt = dependencies.clock?.() ?? new Date();
    let outcomeCode = "authorization_deleted";
    try {
      if (authorization.oauthRegistrationId && authorization.instanceOrigin) {
        const registration =
          await dependencies.repository.findRemoteOauthRegistration(
            authorization.oauthRegistrationId,
          );
        if (
          !registration ||
          registration.instanceOrigin !== authorization.instanceOrigin
        ) {
          throw new Error("Remote authorization registration is unavailable.");
        }
        await dependencies.revokeRemoteToken({
          instanceOrigin: authorization.instanceOrigin,
          accessToken: dependencies.decryptCredential(
            authorization.encryptedCredential,
          ),
          clientId: registration.clientId,
          clientSecret: dependencies.decryptCredential(
            registration.encryptedClientSecret,
          ),
        });
        outcomeCode = "remote_revoked";
      }
    } catch {
      outcomeCode = "remote_revocation_unconfirmed";
    } finally {
      await dependencies.repository.deleteEventAuthorizationCredential({
        eventId,
        outcomeCode,
        attemptedAt,
      });
    }
  };
}
