import type { Server } from "node:http";
import {
  assertLegacyTaskBridgeComplete,
  createJobQueue,
  decryptCredential,
  encryptCredential,
  openPublicGiveawayDatabase,
  PublicGiveawayRepository,
  verifyJobQueueRuntime,
} from "@lucky-mastodon/db";
import {
  isMastodonInstanceResultCode,
  MASTODON_INSTANCE_RESULT_CODES,
  type MastodonInstanceResultCode,
} from "@lucky-mastodon/domain";
import { defaultLocale } from "@lucky-mastodon/i18n";
import {
  assertMastodonInstanceOriginAllowed,
  createMastodonInstanceClient,
  createSystemTestRemoteMastodonFetch,
  InstanceOperationError,
  MASTODON_EVENT_BASE_SCOPES,
  MASTODON_EVENT_RESOLUTION_SCOPES,
  parseBlockedMastodonOrigins,
  REMOTE_MASTODON_ERROR_CODES,
  REMOTE_MASTODON_ORIGIN_ERROR_CODES,
} from "@lucky-mastodon/mastodon";
import express from "express";
import rootPackage from "../../../package.json" with { type: "json" };
import { parseAvailabilityConfig } from "./availability-config.js";
import { parseWorkerHealthPort } from "./health-port.js";
import {
  CONFIGURED_INSTANCE_REGISTRATION_VERSION,
  createInstanceRegistrationKey,
  DYNAMIC_INSTANCE_REGISTRATION_VERSION,
} from "./instance-registration-policy.js";
import { createMastoWorkerAdapter } from "./mastodon/masto-worker-adapter.js";
import { createNotificationSupervisor } from "./mastodon/notification-supervisor.js";
import { assertConfiguredMastodonOriginAllowed } from "./mastodon-origin-config.js";
import {
  createQuicknetRandomnessBoundary,
  createSystemTestRandomnessBoundary,
} from "./randomness/drand-randomness.js";
import { createBotPublicationService } from "./tasks/bot-publication.js";
import {
  createJobDispatcher,
  type JobDispatcher,
  type JobHandlerRegistry,
} from "./tasks/job-dispatcher.js";
import {
  createCheckEventAuthorizationHandler,
  createCleanupEventAuthorizationHandler,
  createPublishAuthorizationRenewalHandler,
} from "./tasks/public-giveaway-authorization.js";
import {
  createEncryptedCreationSecret,
  createProcessMentionNotificationHandler,
  createPublishCreationLinkHandler,
  createPublishEventNotificationHandler,
  decryptStoredCreationToken,
  type PublicGiveawayCreationRepository,
  TaskHandlerError,
} from "./tasks/public-giveaway-creation.js";
import {
  createPublishUnsupportedFeedbackHandler,
  type PublicGiveawayFeedbackRepository,
} from "./tasks/public-giveaway-feedback.js";
import {
  createClosePublicGiveawayHandler,
  createFinalizePublicGiveawaySnapshotHandler,
  createFreezeFavoriteCandidatesHandler,
  createPublishEventFailureHandler,
  createPublishResultNotificationHandler,
  createWaitPublicRandomnessHandler,
  type PublicGiveawayResultRepository,
} from "./tasks/public-giveaway-result.js";
import {
  parseWorkerCommand,
  runPublicRandomnessCheck,
} from "./worker-command.js";

const host = "0.0.0.0";

interface WorkerRuntimeConfig {
  readonly appOrigin: string;
  readonly creationLinkValiditySeconds: number;
  readonly credentialEncryptionKey: string;
  readonly databaseUrl: string;
  readonly freezeRecoveryWindowSeconds: number;
  readonly mastodonAccessToken: string;
  readonly mastodonApiOrigin: string;
  readonly mastodonClientId: string;
  readonly mastodonClientSecret: string;
  readonly mastodonOrigin: string;
  readonly blockedMastodonOrigins: ReadonlySet<string>;
  readonly healthPort: number;
  readonly systemTestRemoteOrigin?: string;
  readonly systemTestRemoteTransportOrigin?: string;
  readonly systemTestRemoteTransportEnabled: boolean;
}

async function verifyConfiguredMastodonApplication(
  config: WorkerRuntimeConfig,
  redirectUri: string,
): Promise<void> {
  const client = createMastodonInstanceClient({
    origin: config.mastodonOrigin,
    trustedApiOrigin: config.mastodonApiOrigin,
  });
  await client.verifyApplicationRegistration(config.mastodonAccessToken, {
    callbackUri: redirectUri,
    requiredScopes: MASTODON_EVENT_BASE_SCOPES,
  });
}

async function main(useSystemTestRandomness: boolean): Promise<void> {
  const config = loadRuntimeConfig();
  const server = startHealthServer(config.healthPort);
  const shutdownController = new AbortController();
  const databaseConnection = openPublicGiveawayDatabase(config.databaseUrl);
  const jobQueue = createJobQueue(config.databaseUrl, "worker");
  let jobQueueStarted = false;
  let dispatcher: JobDispatcher | undefined;
  let shutdownSignal: NodeJS.Signals | undefined;

  const requestShutdown = (signal: NodeJS.Signals) => {
    if (shutdownSignal) {
      return;
    }
    shutdownSignal = signal;
    console.info(`Worker received ${signal}; shutting down.`);
    shutdownController.abort();
  };
  const onSigint = () => requestShutdown("SIGINT");
  const onSigterm = () => requestShutdown("SIGTERM");
  process.on("SIGINT", onSigint);
  process.on("SIGTERM", onSigterm);

  try {
    await jobQueue.start();
    jobQueueStarted = true;
    await verifyJobQueueRuntime(jobQueue);
    await assertLegacyTaskBridgeComplete(databaseConnection.database);
    const repository = new PublicGiveawayRepository(
      databaseConnection.database,
      jobQueue,
    );
    const creationRepository: PublicGiveawayCreationRepository = repository;
    const feedbackRepository: PublicGiveawayFeedbackRepository = repository;
    const resultRepository: PublicGiveawayResultRepository = repository;
    const mastodon = createMastoWorkerAdapter({
      mastodonApiOrigin: config.mastodonApiOrigin,
      mastodonOrigin: config.mastodonOrigin,
      accessToken: config.mastodonAccessToken,
    });
    const botAccount = await mastodon.getBotAccount();
    if (!botAccount.canonicalActorUri) {
      throw new Error("Configured Bot account has no canonical actor URI.");
    }
    const randomness = useSystemTestRandomness
      ? createSystemTestRandomnessBoundary()
      : createQuicknetRandomnessBoundary();
    const systemTestRemoteFetch = createSystemTestRemoteMastodonFetch({
      enabled:
        useSystemTestRandomness && config.systemTestRemoteTransportEnabled,
      appOrigin: config.appOrigin,
      botOrigin: config.mastodonOrigin,
      botApiOrigin: config.mastodonApiOrigin,
      remoteOrigin: config.systemTestRemoteOrigin,
      transportOrigin: config.systemTestRemoteTransportOrigin,
    });

    if (shutdownController.signal.aborted) {
      return;
    }

    const redirectUri = new URL(
      "/api/auth/mastodon/callback",
      config.appOrigin,
    ).toString();
    await verifyConfiguredMastodonApplication(config, redirectUri);
    const configuredConnection =
      await repository.reconcileConfiguredMastodonInstanceConnection({
        instanceOrigin: config.mastodonOrigin,
        credentialSource: "configured",
        registrationKey: createInstanceRegistrationKey({
          origin: config.mastodonOrigin,
          credentialSource: "configured",
          redirectUri,
          scopes: MASTODON_EVENT_BASE_SCOPES,
          registrationVersion: CONFIGURED_INSTANCE_REGISTRATION_VERSION,
        }),
        redirectUri,
        scopeSet: [...MASTODON_EVENT_BASE_SCOPES],
        registrationVersion: CONFIGURED_INSTANCE_REGISTRATION_VERSION,
        lastValidatedAt: new Date(),
      });
    const botIdentity = await repository.upsertAccountIdentity({
      instanceConnectionId: configuredConnection.instanceConnectionId,
      mastodonAccountId: botAccount.mastodonAccountId,
      canonicalActorUri: botAccount.canonicalActorUri,
      acct: botAccount.acct,
      url: botAccount.url,
    });
    if (botIdentity.kind !== "resolved") {
      throw new Error("Configured Bot identity conflicts with stored state.");
    }
    const botAccountId = botAccount.mastodonAccountId;
    const boundBotAccountId = botIdentity.account.accountId;
    await repository.reconcileUnusedCreationLinkBotBindings(boundBotAccountId);

    const provisionSourceConnection = async ({
      origin,
    }: {
      origin: string;
    }) => {
      if (origin === config.mastodonOrigin) {
        return {
          instanceConnectionId: configuredConnection.instanceConnectionId,
        };
      }

      const allowedOrigin = assertMastodonInstanceOriginAllowed(
        origin,
        config.blockedMastodonOrigins,
      );
      const registrationKey = createInstanceRegistrationKey({
        origin: allowedOrigin,
        credentialSource: "dynamic",
        redirectUri,
        scopes: MASTODON_EVENT_RESOLUTION_SCOPES,
        registrationVersion: DYNAMIC_INSTANCE_REGISTRATION_VERSION,
      });
      const existingConnection =
        await repository.findMastodonInstanceConnectionByKey(registrationKey);
      if (existingConnection?.status === "active") {
        return {
          instanceConnectionId: existingConnection.instanceConnectionId,
        };
      }

      let clientId = existingConnection?.clientId;
      let encryptedClientSecret = existingConnection?.encryptedClientSecret;
      if (!clientId || !encryptedClientSecret) {
        const instance = createMastodonInstanceClient({
          origin: allowedOrigin,
          fetch: systemTestRemoteFetch,
        });
        await instance.discoverOAuthMetadata(MASTODON_EVENT_RESOLUTION_SCOPES);
        const registered = await instance.registerApplication({
          callbackUri: redirectUri,
          website: config.appOrigin,
          scopes: MASTODON_EVENT_RESOLUTION_SCOPES,
        });
        clientId = registered.clientId;
        encryptedClientSecret = JSON.stringify(
          encryptCredential(
            registered.clientSecret,
            config.credentialEncryptionKey,
          ),
        );
      }

      const connection = await repository.createOrGetMastodonInstanceConnection(
        {
          instanceOrigin: allowedOrigin,
          credentialSource: "dynamic",
          registrationKey,
          redirectUri,
          scopeSet: [...MASTODON_EVENT_RESOLUTION_SCOPES],
          registrationVersion: DYNAMIC_INSTANCE_REGISTRATION_VERSION,
          clientId,
          encryptedClientSecret,
        },
      );
      return {
        instanceConnectionId: connection.instanceConnectionId,
      };
    };
    const prepareSourceConnection = async (input: { origin: string }) => {
      try {
        return await provisionSourceConnection(input);
      } catch (error) {
        throw normalizeInstanceConnectionError(error);
      }
    };

    const resolveEventConnection = async (instanceConnectionId: string) => {
      const connection =
        await repository.findMastodonInstanceConnection(instanceConnectionId);
      if (!connection || connection.status !== "active") {
        throw new Error("Mastodon instance connection is unavailable");
      }
      if (connection.credentialSource === "configured") {
        if (
          connection.instanceOrigin !== config.mastodonOrigin ||
          connection.clientId !== null ||
          connection.encryptedClientSecret !== null
        ) {
          throw new Error("Configured Mastodon instance connection is invalid");
        }
        return {
          connection,
          client: createMastodonInstanceClient({
            origin: connection.instanceOrigin,
            trustedApiOrigin: config.mastodonApiOrigin,
          }),
          clientId: config.mastodonClientId,
          clientSecret: config.mastodonClientSecret,
        };
      }
      if (!connection.clientId || !connection.encryptedClientSecret) {
        throw new Error("Dynamic Mastodon instance connection is invalid");
      }
      return {
        connection,
        client: createMastodonInstanceClient({
          origin: connection.instanceOrigin,
          fetch: systemTestRemoteFetch,
        }),
        clientId: connection.clientId,
        clientSecret: decryptCredential(
          JSON.parse(connection.encryptedClientSecret),
          config.credentialEncryptionKey,
        ),
      };
    };

    const botPublication = createBotPublicationService({
      repository,
      botAccountId,
      botInstanceConnectionId: configuredConnection.instanceConnectionId,
      creationLinkValiditySeconds: config.creationLinkValiditySeconds,
      publish: (request) => mastodon.publish(request),
      listStatusesPage: (cursor) =>
        mastodon.listBotPublicationStatusesPage(botAccountId, cursor),
    });

    const domainHandlers = {
      process_mention_notification: createProcessMentionNotificationHandler({
        repository: creationRepository,
        botAccountId,
        boundBotAccountId,
        createCreationSecret: (createdAt) =>
          createEncryptedCreationSecret(
            createdAt,
            config.credentialEncryptionKey,
          ),
        prepareSourceConnection,
      }),
      publish_creation_link: createPublishCreationLinkHandler({
        repository: creationRepository,
        botObservationConnectionId: configuredConnection.instanceConnectionId,
        botPublication,
        decryptCreationToken: (encryptedToken) =>
          decryptStoredCreationToken(
            encryptedToken,
            config.credentialEncryptionKey,
          ),
        publicWebOrigin: config.appOrigin,
        locale: defaultLocale,
      }),
      publish_event_notification: createPublishEventNotificationHandler({
        repository: creationRepository,
        botObservationConnectionId: configuredConnection.instanceConnectionId,
        botPublication,
        publicWebOrigin: config.appOrigin,
        locale: defaultLocale,
      }),
      publish_unsupported_feedback: createPublishUnsupportedFeedbackHandler({
        repository: feedbackRepository,
        botPublication,
        locale: defaultLocale,
      }),
      close_public_giveaway: createClosePublicGiveawayHandler({
        repository: resultRepository,
        applicationVersion: rootPackage.version,
      }),
      freeze_favorite_candidates: createFreezeFavoriteCandidatesHandler({
        repository: resultRepository,
        freezeRecoveryWindowSeconds: config.freezeRecoveryWindowSeconds,
        decryptCredential: (encryptedCredential) =>
          decryptStoredCreationToken(
            encryptedCredential,
            config.credentialEncryptionKey,
          ),
        createReader: async (accessToken, context) => {
          const resolved = await resolveEventConnection(
            context.instanceConnectionId,
          );
          const binding = {
            canonicalStatusUri: context.targetPost.canonicalStatusUri,
            statusUrl: context.targetPost.url,
            mastodonStatusId: context.targetRepresentation.mastodonStatusId,
            canonicalActorUri: context.organizer.canonicalActorUri,
            mastodonAccountId:
              context.organizerRepresentation.mastodonAccountId,
            visibility: context.targetPost.visibility as "public" | "unlisted",
          };
          return {
            readTargetStatus: () =>
              resolved.client.readAuthoritativeStatus(
                accessToken,
                context.targetRepresentation.mastodonStatusId,
                binding,
              ),
            listOrganizerBlocks: ({ cursor }) =>
              resolved.client.listBlocks(accessToken, cursor),
            listFavoriteAccounts: ({ cursor }) =>
              resolved.client.listFavorites(
                accessToken,
                context.targetRepresentation.mastodonStatusId,
                cursor,
              ),
            listBoostAccounts: ({ cursor }) =>
              resolved.client.listBoosts(
                accessToken,
                context.targetRepresentation.mastodonStatusId,
                cursor,
              ),
            readReplyContext: () =>
              resolved.client.readReplyContext(
                accessToken,
                context.targetRepresentation.mastodonStatusId,
              ),
          };
        },
      }),
      finalize_public_giveaway_snapshot:
        createFinalizePublicGiveawaySnapshotHandler({
          repository: resultRepository,
          randomness,
          applicationVersion: rootPackage.version,
        }),
      wait_public_randomness: createWaitPublicRandomnessHandler({
        repository: resultRepository,
        randomness,
      }),
      publish_result_notification: createPublishResultNotificationHandler({
        repository: resultRepository,
        botPublication,
        publicWebOrigin: config.appOrigin,
        locale: defaultLocale,
      }),
      publish_failure_feedback: createPublishEventFailureHandler({
        repository: resultRepository,
        botPublication,
        publicWebOrigin: config.appOrigin,
        locale: defaultLocale,
      }),
      cleanup_event_authorization: createCleanupEventAuthorizationHandler({
        repository,
        decryptCredential: (encryptedCredential) =>
          decryptCredential(
            JSON.parse(encryptedCredential),
            config.credentialEncryptionKey,
          ),
        revokeToken: async (input) => {
          const resolved = await resolveEventConnection(
            input.instanceConnectionId,
          );
          await resolved.client.revokeToken({
            accessToken: input.accessToken,
            clientId: resolved.clientId,
            clientSecret: resolved.clientSecret,
          });
        },
      }),
      check_event_authorization: createCheckEventAuthorizationHandler({
        repository,
        decryptCredential: (encryptedCredential) =>
          decryptStoredCreationToken(
            encryptedCredential,
            config.credentialEncryptionKey,
          ),
        createRenewalSecret: (createdAt) =>
          createEncryptedCreationSecret(
            createdAt,
            config.credentialEncryptionKey,
          ),
        blockedMastodonOrigins: config.blockedMastodonOrigins,
        checkAuthorization: async (input) => {
          const resolved = await resolveEventConnection(
            input.instanceConnectionId,
          );
          try {
            const identity = await resolved.client.verifyCredentials(
              input.accessToken,
              {
                canonicalActorUri: input.canonicalActorUri,
                mastodonAccountId: input.mastodonAccountId,
              },
            );
            return identity.mastodonAccountId === input.mastodonAccountId
              ? "valid"
              : "invalid";
          } catch (error) {
            if (
              typeof error === "object" &&
              error !== null &&
              "code" in error &&
              error.code === REMOTE_MASTODON_ERROR_CODES.denied
            ) {
              return "invalid";
            }
            throw error;
          }
        },
      }),
      publish_authorization_renewal: createPublishAuthorizationRenewalHandler({
        repository,
        decryptRenewalToken: (encryptedToken) =>
          decryptStoredCreationToken(
            encryptedToken,
            config.credentialEncryptionKey,
          ),
        botPublication,
        publicWebOrigin: config.appOrigin,
        locale: defaultLocale,
      }),
    };

    const resumeBotPublication = async (
      publication: Awaited<
        ReturnType<PublicGiveawayRepository["findPublication"]>
      >,
    ) => {
      if (!publication) return;
      switch (publication.kind) {
        case "creation_link": {
          const link = await repository.findCreationLinkByDeliveryPublication(
            publication.publicationId,
          );
          if (link) {
            await domainHandlers.publish_creation_link({
              creationLinkId: link.creationLinkId,
            });
          }
          return;
        }
        case "unsupported_feedback":
          if (publication.inboundNotificationId) {
            await domainHandlers.publish_unsupported_feedback({
              inboundNotificationId: publication.inboundNotificationId,
            });
          }
          return;
        case "event_notification":
          if (publication.eventId) {
            await domainHandlers.publish_event_notification({
              eventId: publication.eventId,
            });
          }
          return;
        case "result_notification":
          if (publication.eventId) {
            await domainHandlers.publish_result_notification({
              eventId: publication.eventId,
            });
          }
          return;
        case "authorization_renewal": {
          const link = publication.eventId
            ? await repository.findAuthorizationRenewalLinkByEventId(
                publication.eventId,
              )
            : null;
          if (link) {
            await domainHandlers.publish_authorization_renewal({
              renewalLinkId: link.renewalLinkId,
            });
          }
          return;
        }
        case "failure_feedback":
          if (publication.eventId) {
            await domainHandlers.publish_failure_feedback({
              eventId: publication.eventId,
            });
          }
          return;
      }
    };

    const runFreezeFavoriteCandidates = async (
      eventId: string,
      snapshotId: string,
    ) => {
      while (true) {
        const [event, snapshot] = await Promise.all([
          repository.findEvent(eventId),
          repository.findCandidateSnapshot(eventId),
        ]);
        if (
          !event ||
          event.state === "freeze_delayed" ||
          event.state === "failed" ||
          !snapshot ||
          snapshot.snapshotId !== snapshotId
        ) {
          return;
        }
        if (snapshot.collectionCursor === "ready") {
          await domainHandlers.finalize_public_giveaway_snapshot({
            eventId,
            snapshotId,
          });
          return;
        }
        if (snapshot.status !== "collecting") return;
        await domainHandlers.freeze_favorite_candidates({
          eventId,
          snapshotId,
        });
      }
    };

    const handlers: JobHandlerRegistry = {
      process_mention_notification: async ({ entityId }) => {
        await domainHandlers.process_mention_notification({
          inboundNotificationId: entityId,
        });
      },
      publish_creation_link: ({ entityId }) =>
        domainHandlers.publish_creation_link({ creationLinkId: entityId }),
      publish_event_notification: ({ entityId }) =>
        domainHandlers.publish_event_notification({ eventId: entityId }),
      publish_unsupported_feedback: ({ entityId }) =>
        domainHandlers.publish_unsupported_feedback({
          inboundNotificationId: entityId,
        }),
      close_public_giveaway: ({ entityId }) =>
        domainHandlers.close_public_giveaway({ eventId: entityId }),
      check_event_authorization: ({ entityId }) =>
        domainHandlers.check_event_authorization({ eventId: entityId }),
      publish_authorization_renewal: ({ entityId }) =>
        domainHandlers.publish_authorization_renewal({
          renewalLinkId: entityId,
        }),
      freeze_favorite_candidates: async ({ entityId, secondaryId }) => {
        if (!secondaryId) {
          throw new TaskHandlerError("invalid_task_payload");
        }
        await runFreezeFavoriteCandidates(entityId, secondaryId);
      },
      finalize_public_giveaway_snapshot: async ({ entityId, secondaryId }) => {
        const snapshot = await repository.findCandidateSnapshotById(entityId);
        const eventId = snapshot?.eventId ?? secondaryId;
        if (!eventId) {
          throw new TaskHandlerError("invalid_task_payload");
        }
        await domainHandlers.finalize_public_giveaway_snapshot({
          eventId,
          snapshotId: entityId,
        });
      },
      wait_public_randomness: ({ entityId }) =>
        domainHandlers.wait_public_randomness({ eventId: entityId }),
      publish_result_notification: ({ entityId }) =>
        domainHandlers.publish_result_notification({ eventId: entityId }),
      publish_failure_feedback: ({ entityId }) =>
        domainHandlers.publish_failure_feedback({ eventId: entityId }),
      cleanup_event_authorization: ({ entityId }) =>
        domainHandlers.cleanup_event_authorization({ eventId: entityId }),
      recover_instance_operation: async ({ entityId }) => {
        const recovery =
          await repository.findInstanceOperationRecovery(entityId);
        if (
          !recovery ||
          recovery.state === "recovered" ||
          recovery.state === "permanent_failure"
        ) {
          return;
        }
        if (recovery.operationFamily === "bot_publication") {
          const publications = await repository.listDeferredBotPublications();
          await repository.markInstanceRecoveryRecovered({
            instanceConnectionId: recovery.instanceConnectionId,
            operationFamily: "bot_publication",
          });
          for (const publication of publications) {
            await resumeBotPublication(publication);
          }
          return;
        }
        if (recovery.operationFamily === "organizer_freeze") {
          const delayed = await repository.listDelayedCandidateFreezes(
            recovery.instanceConnectionId,
          );
          const now = new Date();
          await repository.markInstanceRecoveryRecovered({
            instanceConnectionId: recovery.instanceConnectionId,
            operationFamily: "organizer_freeze",
            now,
          });
          for (const freeze of delayed) {
            const outcome = await repository.resumeCandidateFreeze({
              eventId: freeze.eventId,
              now,
              enqueueJob: false,
            });
            if (outcome === "resumed") {
              await runFreezeFavoriteCandidates(
                freeze.eventId,
                freeze.snapshotId,
              );
            }
          }
        }
      },
      reconcile_bot_publication: async ({ entityId }) => {
        const outcome = await botPublication.reconcile(entityId);
        if (outcome === "definitive_absence") {
          await resumeBotPublication(
            await repository.findPublication(entityId),
          );
        }
      },
    };
    dispatcher = createJobDispatcher({
      queue: jobQueue,
      handlers,
      logger: console,
    });
    await dispatcher.start();
    const supervisor = createNotificationSupervisor({
      connect: (signal) => mastodon.connectNotifications(signal),
      findCheckpoint: () =>
        repository.findNotificationCheckpoint(
          configuredConnection.instanceConnectionId,
        ),
      findStoredBaselineNotificationId: () =>
        repository.findNewestStoredInboundNotificationId(
          configuredConnection.instanceConnectionId,
        ),
      initializeCheckpoint: (apiBaselineNotificationId) =>
        repository.initializeNotificationCheckpoint({
          botInstanceConnectionId: configuredConnection.instanceConnectionId,
          apiBaselineNotificationId,
        }),
      findNewestMentionNotificationId: (signal) =>
        mastodon.findNewestMentionNotificationId(signal),
      listMentionNotificationsPage: (minId, signal) =>
        mastodon.listMentionNotificationsPage(minId, signal),
      markCatchupStarted: () =>
        repository.markNotificationCatchupStarted({
          botInstanceConnectionId: configuredConnection.instanceConnectionId,
        }),
      markCatchupCompleted: () =>
        repository.markNotificationCatchupCompleted({
          botInstanceConnectionId: configuredConnection.instanceConnectionId,
        }),
      onNotification: async (notification, receivedVia) => {
        await repository.ingestNotification({
          botInstanceConnectionId: configuredConnection.instanceConnectionId,
          notification,
          receivedVia,
        });
      },
      recordRecoveryFailure: async (error) => {
        const outcome =
          error instanceof InstanceOperationError
            ? error.instanceOutcome
            : undefined;
        return repository.recordInstanceRecoveryFailure({
          instanceConnectionId: configuredConnection.instanceConnectionId,
          operationFamily: "bot_notifications",
          failureCode: outcome?.code ?? "notification_stream_disconnected",
          retryAfterAt: outcome?.retryAfterAt,
        });
      },
      markRecoveryRecovered: () =>
        repository.markInstanceRecoveryRecovered({
          instanceConnectionId: configuredConnection.instanceConnectionId,
          operationFamily: "bot_notifications",
        }),
      logger: console,
    });

    console.info(
      `Worker business runtime started for ${config.mastodonOrigin}.`,
    );
    await supervisor.run(shutdownController.signal);
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
    shutdownController.abort();
    await dispatcher?.stop();
    if (jobQueueStarted) {
      await jobQueue.stop({ graceful: true, timeout: 15_000 });
    }
    await databaseConnection.close();
    await closeServer(server);
    console.info("Worker stopped.");
  }
}

function loadRuntimeConfig(): WorkerRuntimeConfig {
  const mastodonOrigin = requiredUrlEnvironment("MASTODON_ORIGIN");
  const blockedMastodonOrigins = parseBlockedMastodonOrigins(
    process.env.MASTODON_BLOCKED_ORIGINS,
  );
  const availabilityConfig = parseAvailabilityConfig(process.env);
  assertConfiguredMastodonOriginAllowed(mastodonOrigin, blockedMastodonOrigins);

  return {
    appOrigin: requiredUrlEnvironment("APP_ORIGIN"),
    ...availabilityConfig,
    credentialEncryptionKey: requiredEnvironment("CREDENTIAL_ENCRYPTION_KEY"),
    databaseUrl: requiredEnvironment("DATABASE_URL"),
    mastodonAccessToken: requiredEnvironment("MASTODON_BOT_ACCESS_TOKEN"),
    mastodonApiOrigin: optionalUrlEnvironment(
      "MASTODON_API_ORIGIN",
      mastodonOrigin,
    ),
    mastodonClientId: requiredEnvironment("MASTODON_CLIENT_ID"),
    mastodonClientSecret: requiredEnvironment("MASTODON_CLIENT_SECRET"),
    mastodonOrigin,
    blockedMastodonOrigins,
    healthPort: parseWorkerHealthPort(process.env.WORKER_HEALTH_PORT),
    systemTestRemoteOrigin:
      process.env.MASTODON_SYSTEM_TEST_REMOTE_ORIGIN?.trim() || undefined,
    systemTestRemoteTransportOrigin:
      process.env.MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT_ORIGIN?.trim() ||
      undefined,
    systemTestRemoteTransportEnabled:
      process.env.MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT_ENABLED === "true",
  };
}

function requiredEnvironment(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) {
    throw new Error(`${name} is required.`);
  }
  return value;
}

function requiredUrlEnvironment(name: string): string {
  return new URL(requiredEnvironment(name)).origin;
}

function optionalUrlEnvironment(name: string, fallback: string): string {
  const value = process.env[name]?.trim();
  return value ? new URL(value).origin : fallback;
}

function startHealthServer(healthPort: number): Server {
  const app = express();
  app.disable("x-powered-by");
  app.get("/health/live", (_request, response) => {
    response.set("cache-control", "no-store");
    response.status(200).json({ service: "worker", status: "ok" });
  });
  app.use((_request, response) => {
    response.set("cache-control", "no-store");
    response.status(404).json({ status: "not-found" });
  });

  const server = app.listen(healthPort, host, () => {
    console.info(`Worker listening on ${host}:${healthPort}.`);
  });
  server.on("error", (error) => {
    console.error("Worker health server failed.", error);
    process.exitCode = 1;
  });
  return server;
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve, reject) => {
    server.close((error) => {
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    });
  });
}

async function start(): Promise<void> {
  const command = parseWorkerCommand(process.argv.slice(2));
  if (command.mode === "check-public-randomness") {
    process.exitCode = await runPublicRandomnessCheck({
      randomness: createQuicknetRandomnessBoundary(),
      logger: console,
    });
    return;
  }
  if (command.mode === "check-configured-mastodon") {
    const config = loadRuntimeConfig();
    try {
      await verifyConfiguredMastodonApplication(
        config,
        new URL("/api/auth/mastodon/callback", config.appOrigin).toString(),
      );
      console.info("Configured Mastodon application verified.");
      process.exitCode = 0;
    } catch (error) {
      const code =
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        typeof error.code === "string"
          ? error.code
          : "configured_mastodon_check_failed";
      console.error(`Configured Mastodon application check failed: ${code}.`);
      process.exitCode = 1;
    }
    return;
  }
  await main(command.useSystemTestRandomness);
}

const guardedInstanceCodeMap: Readonly<
  Record<string, MastodonInstanceResultCode>
> = Object.freeze({
  [REMOTE_MASTODON_ORIGIN_ERROR_CODES.blocked]:
    MASTODON_INSTANCE_RESULT_CODES.originBlocked,
  [REMOTE_MASTODON_ORIGIN_ERROR_CODES.invalid]:
    MASTODON_INSTANCE_RESULT_CODES.originInvalid,
  [REMOTE_MASTODON_ORIGIN_ERROR_CODES.unsafe]:
    MASTODON_INSTANCE_RESULT_CODES.destinationUnsafe,
  [REMOTE_MASTODON_ORIGIN_ERROR_CODES.crossOriginRedirect]:
    MASTODON_INSTANCE_RESULT_CODES.crossOriginRedirect,
  [REMOTE_MASTODON_ERROR_CODES.appRegistrationFailed]:
    MASTODON_INSTANCE_RESULT_CODES.appRegistrationFailed,
  [REMOTE_MASTODON_ERROR_CODES.authorMismatch]:
    MASTODON_INSTANCE_RESULT_CODES.identityMismatch,
  [REMOTE_MASTODON_ERROR_CODES.denied]: MASTODON_INSTANCE_RESULT_CODES.denied,
  [REMOTE_MASTODON_ERROR_CODES.metadataIncompatible]:
    MASTODON_INSTANCE_RESULT_CODES.metadataIncompatible,
  [REMOTE_MASTODON_ERROR_CODES.networkError]:
    MASTODON_INSTANCE_RESULT_CODES.networkError,
  [REMOTE_MASTODON_ERROR_CODES.notFound]:
    MASTODON_INSTANCE_RESULT_CODES.notFound,
  [REMOTE_MASTODON_ERROR_CODES.oauthExchangeFailed]:
    MASTODON_INSTANCE_RESULT_CODES.oauthExchangeFailed,
  [REMOTE_MASTODON_ERROR_CODES.oauthScopeInsufficient]:
    MASTODON_INSTANCE_RESULT_CODES.oauthScopeInsufficient,
  [REMOTE_MASTODON_ERROR_CODES.pkceUnsupported]:
    MASTODON_INSTANCE_RESULT_CODES.pkceUnsupported,
  [REMOTE_MASTODON_ERROR_CODES.rateLimited]:
    MASTODON_INSTANCE_RESULT_CODES.rateLimited,
  [REMOTE_MASTODON_ERROR_CODES.responseInvalid]:
    MASTODON_INSTANCE_RESULT_CODES.responseInvalid,
  [REMOTE_MASTODON_ERROR_CODES.responseTooLarge]:
    MASTODON_INSTANCE_RESULT_CODES.responseTooLarge,
  [REMOTE_MASTODON_ERROR_CODES.revocationUnconfirmed]:
    MASTODON_INSTANCE_RESULT_CODES.revocationUnconfirmed,
  [REMOTE_MASTODON_ERROR_CODES.scopeUnsupported]:
    MASTODON_INSTANCE_RESULT_CODES.scopeUnsupported,
  [REMOTE_MASTODON_ERROR_CODES.serverError]:
    MASTODON_INSTANCE_RESULT_CODES.serverError,
  [REMOTE_MASTODON_ERROR_CODES.statusMismatch]:
    MASTODON_INSTANCE_RESULT_CODES.targetMismatch,
  [REMOTE_MASTODON_ERROR_CODES.statusUnavailable]:
    MASTODON_INSTANCE_RESULT_CODES.targetUnavailable,
  [REMOTE_MASTODON_ERROR_CODES.timeout]: MASTODON_INSTANCE_RESULT_CODES.timeout,
});

function normalizeInstanceConnectionError(error: unknown): {
  readonly code: MastodonInstanceResultCode;
  readonly retryable: boolean;
} {
  const adapterCode =
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    typeof error.code === "string"
      ? error.code
      : null;
  const mappedCode =
    adapterCode && isMastodonInstanceResultCode(adapterCode)
      ? adapterCode
      : adapterCode
        ? guardedInstanceCodeMap[adapterCode]
        : undefined;
  const code =
    mappedCode ?? MASTODON_INSTANCE_RESULT_CODES.metadataIncompatible;
  return {
    code,
    retryable:
      mappedCode !== undefined &&
      typeof error === "object" &&
      error !== null &&
      "retryable" in error &&
      error.retryable === true,
  };
}

start().catch((error) => {
  console.error("Worker failed.", error);
  process.exitCode = 1;
});
