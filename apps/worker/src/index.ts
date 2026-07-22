import { createHash, randomUUID } from "node:crypto";
import type { Server } from "node:http";
import {
  decryptCredential,
  encryptCredential,
  openPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "@lucky-mastodon/db";
import { defaultLocale } from "@lucky-mastodon/i18n";
import {
  assertMastodonInstanceOriginAllowed,
  createMastodonInstanceClient,
  createSystemTestRemoteMastodonFetch,
  parseBlockedMastodonOrigins,
  REMOTE_MASTODON_REQUIRED_SCOPES,
} from "@lucky-mastodon/mastodon";
import express from "express";
import rootPackage from "../../../package.json" with { type: "json" };
import { parseWorkerHealthPort } from "./health-port.js";
import { createMastoWorkerAdapter } from "./mastodon/masto-worker-adapter.js";
import { createNotificationSupervisor } from "./mastodon/notification-supervisor.js";
import { assertConfiguredMastodonOriginAllowed } from "./mastodon-origin-config.js";
import {
  createQuicknetRandomnessBoundary,
  createSystemTestRandomnessBoundary,
} from "./randomness/drand-randomness.js";
import { createDurableTaskExecutor } from "./tasks/durable-task-executor.js";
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
} from "./tasks/public-giveaway-creation.js";
import {
  createPublishUnsupportedFeedbackHandler,
  type PublicGiveawayFeedbackRepository,
} from "./tasks/public-giveaway-feedback.js";
import {
  createClosePublicGiveawayHandler,
  createFinalizePublicGiveawaySnapshotHandler,
  createFreezeFavoriteCandidatesHandler,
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
  readonly credentialEncryptionKey: string;
  readonly databaseUrl: string;
  readonly mastodonAccessToken: string;
  readonly mastodonApiOrigin: string;
  readonly mastodonOrigin: string;
  readonly blockedMastodonOrigins: ReadonlySet<string>;
  readonly healthPort: number;
  readonly systemTestRemoteOrigin?: string;
  readonly systemTestRemoteTransportOrigin?: string;
  readonly systemTestRemoteTransportEnabled: boolean;
}

async function main(useSystemTestRandomness: boolean): Promise<void> {
  const config = loadRuntimeConfig();
  const server = startHealthServer(config.healthPort);
  const shutdownController = new AbortController();
  const databaseConnection = openPublicGiveawayDatabase(config.databaseUrl);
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
    const repository = new PublicGiveawayRepository(
      databaseConnection.database,
    );
    const creationRepository: PublicGiveawayCreationRepository = repository;
    const feedbackRepository: PublicGiveawayFeedbackRepository = repository;
    const resultRepository: PublicGiveawayResultRepository = repository;
    const mastodon = createMastoWorkerAdapter({
      mastodonApiOrigin: config.mastodonApiOrigin,
      mastodonOrigin: config.mastodonOrigin,
      accessToken: config.mastodonAccessToken,
    });
    const botAccountId = await mastodon.getBotAccountId();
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
    const registrationVersion = "instance-connection-v1";
    const registrationKeyFor = (origin: string, credentialSource: string) =>
      createHash("sha256")
        .update(
          JSON.stringify({
            origin,
            credentialSource,
            redirectUri,
            scopes: REMOTE_MASTODON_REQUIRED_SCOPES,
            registrationVersion,
          }),
        )
        .digest("hex");
    const configuredConnection =
      await repository.createOrGetMastodonInstanceConnection({
        instanceOrigin: config.mastodonOrigin,
        credentialSource: "configured",
        registrationKey: registrationKeyFor(
          config.mastodonOrigin,
          "configured",
        ),
        redirectUri,
        scopeSet: [...REMOTE_MASTODON_REQUIRED_SCOPES],
        registrationVersion,
      });

    const prepareSourceConnection = async ({ origin }: { origin: string }) => {
      if (origin === config.mastodonOrigin) {
        return {
          instanceConnectionId: configuredConnection.instanceConnectionId,
          legacyOauthRegistrationId: null,
        };
      }

      const allowedOrigin = assertMastodonInstanceOriginAllowed(
        origin,
        config.blockedMastodonOrigins,
      );
      const registrationKey = registrationKeyFor(allowedOrigin, "dynamic");
      const [existingConnection, existingLegacyRegistration] =
        await Promise.all([
          repository.findMastodonInstanceConnectionByKey(registrationKey),
          repository.findRemoteOauthRegistrationByKey(registrationKey),
        ]);
      if (
        existingConnection?.status === "active" &&
        existingLegacyRegistration?.status === "active"
      ) {
        return {
          instanceConnectionId: existingConnection.instanceConnectionId,
          legacyOauthRegistrationId: existingLegacyRegistration.registrationId,
        };
      }

      let clientId =
        existingConnection?.clientId ?? existingLegacyRegistration?.clientId;
      let encryptedClientSecret =
        existingConnection?.encryptedClientSecret ??
        existingLegacyRegistration?.encryptedClientSecret;
      if (!clientId || !encryptedClientSecret) {
        const instance = createMastodonInstanceClient({
          origin: allowedOrigin,
          fetch: systemTestRemoteFetch,
        });
        await instance.discoverOAuthMetadata();
        const registered = await instance.registerApplication({
          callbackUri: redirectUri,
          website: config.appOrigin,
        });
        clientId = registered.clientId;
        encryptedClientSecret = JSON.stringify(
          encryptCredential(
            registered.clientSecret,
            config.credentialEncryptionKey,
          ),
        );
      }

      const connection =
        existingConnection?.status === "active"
          ? existingConnection
          : await repository.createOrGetMastodonInstanceConnection({
              instanceOrigin: allowedOrigin,
              credentialSource: "dynamic",
              registrationKey,
              redirectUri,
              scopeSet: [...REMOTE_MASTODON_REQUIRED_SCOPES],
              registrationVersion,
              clientId,
              encryptedClientSecret,
            });
      const legacyRegistration =
        existingLegacyRegistration?.status === "active"
          ? existingLegacyRegistration
          : await repository.createOrGetRemoteOauthRegistration({
              registrationKey,
              instanceOrigin: allowedOrigin,
              redirectUri,
              scopeSet: [...REMOTE_MASTODON_REQUIRED_SCOPES],
              registrationVersion,
              clientId,
              encryptedClientSecret,
            });
      return {
        instanceConnectionId: connection.instanceConnectionId,
        legacyOauthRegistrationId: legacyRegistration.registrationId,
      };
    };

    const handlers = {
      process_mention_notification: createProcessMentionNotificationHandler({
        repository: creationRepository,
        botAccountId,
        botObservationConnectionId: configuredConnection.instanceConnectionId,
        loadNotification: (notificationId) =>
          mastodon.loadNotification(notificationId),
        createCreationSecret: (createdAt) =>
          createEncryptedCreationSecret(
            createdAt,
            config.credentialEncryptionKey,
          ),
        prepareSourceConnection,
      }),
      publish_creation_link: createPublishCreationLinkHandler({
        repository: creationRepository,
        publish: (request) => mastodon.publish(request),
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
        publish: (request) => mastodon.publish(request),
        publicWebOrigin: config.appOrigin,
        locale: defaultLocale,
      }),
      publish_unsupported_feedback: createPublishUnsupportedFeedbackHandler({
        repository: feedbackRepository,
        publish: (request) => mastodon.publish(request),
        locale: defaultLocale,
      }),
      close_public_giveaway: createClosePublicGiveawayHandler({
        repository: resultRepository,
        applicationVersion: rootPackage.version,
      }),
      freeze_favorite_candidates: createFreezeFavoriteCandidatesHandler({
        repository: resultRepository,
        decryptCredential: (encryptedCredential) =>
          decryptStoredCreationToken(
            encryptedCredential,
            config.credentialEncryptionKey,
          ),
        createReader: async (accessToken, context) => {
          if (!context.oauthRegistrationId) {
            return mastodon.createEventReader(accessToken);
          }
          const registration = await repository.findRemoteOauthRegistration(
            context.oauthRegistrationId,
          );
          if (
            !registration ||
            registration.status !== "active" ||
            registration.instanceOrigin !== context.instanceOrigin ||
            context.targetPost.homeInstanceOrigin !== context.instanceOrigin ||
            context.organizer.homeInstanceOrigin !== context.instanceOrigin ||
            !context.targetPost.homeMastodonStatusId ||
            !context.targetPost.canonicalStatusUri ||
            !context.organizer.homeMastodonAccountId ||
            !context.organizer.canonicalActorUri
          ) {
            throw new Error("Remote event authorization binding is invalid.");
          }
          const remote = createMastodonInstanceClient({
            origin: registration.instanceOrigin,
            fetch: systemTestRemoteFetch,
          });
          const binding = {
            canonicalStatusUri: context.targetPost.canonicalStatusUri,
            canonicalActorUri: context.organizer.canonicalActorUri,
            homeMastodonAccountId: context.organizer.homeMastodonAccountId,
            visibility: context.targetPost.visibility as "public" | "unlisted",
          };
          return {
            readTargetStatus: () =>
              remote.readAuthoritativeStatus(
                accessToken,
                context.targetPost.homeMastodonStatusId as string,
                binding,
              ),
            listOrganizerBlocks: ({ cursor }) =>
              remote.listBlocks(accessToken, cursor),
            listFavoriteAccounts: ({ cursor }) =>
              remote.listFavorites(
                accessToken,
                context.targetPost.homeMastodonStatusId as string,
                cursor,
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
        publish: (request) => mastodon.publish(request),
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
        revokeRemoteToken: async (input) => {
          await createMastodonInstanceClient({
            origin: input.instanceOrigin,
            fetch: systemTestRemoteFetch,
          }).revokeToken(input);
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
          const registration = await repository.findRemoteOauthRegistration(
            input.oauthRegistrationId,
          );
          if (
            !registration ||
            registration.status !== "active" ||
            registration.instanceOrigin !== input.instanceOrigin
          ) {
            return "invalid";
          }
          try {
            const identity = await createMastodonInstanceClient({
              origin: input.instanceOrigin,
              fetch: systemTestRemoteFetch,
            }).verifyCredentials(input.accessToken, {
              canonicalActorUri: input.canonicalActorUri,
              mastodonAccountId: input.homeMastodonAccountId,
            });
            return identity.mastodonAccountId === input.homeMastodonAccountId
              ? "valid"
              : "invalid";
          } catch (error) {
            if (
              typeof error === "object" &&
              error !== null &&
              "code" in error &&
              error.code === "remote_denied"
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
        publish: (request) => mastodon.publish(request),
        publicWebOrigin: config.appOrigin,
        locale: defaultLocale,
      }),
    };
    const executor = createDurableTaskExecutor({
      taskStore: repository,
      handlers,
      leaseOwner: `worker-${randomUUID()}`,
      logger: console,
    });
    const supervisor = createNotificationSupervisor({
      connect: () => mastodon.connectNotifications(),
      onNotification: async (notification) => {
        await repository.enqueueTask({
          taskType: "process_mention_notification",
          idempotencyKey: `process_mention_notification:${notification.notificationId}`,
          payload: { notificationId: notification.notificationId },
          runAt: new Date(),
        });
      },
      logger: console,
    });

    console.info(
      `Worker business runtime started for ${config.mastodonOrigin}.`,
    );
    await Promise.all([
      executor.run(shutdownController.signal),
      supervisor.run(shutdownController.signal),
    ]);
  } finally {
    process.off("SIGINT", onSigint);
    process.off("SIGTERM", onSigterm);
    shutdownController.abort();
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
  assertConfiguredMastodonOriginAllowed(mastodonOrigin, blockedMastodonOrigins);

  return {
    appOrigin: requiredUrlEnvironment("APP_ORIGIN"),
    credentialEncryptionKey: requiredEnvironment("CREDENTIAL_ENCRYPTION_KEY"),
    databaseUrl: requiredEnvironment("DATABASE_URL"),
    mastodonAccessToken: requiredEnvironment("MASTODON_BOT_ACCESS_TOKEN"),
    mastodonApiOrigin: optionalUrlEnvironment(
      "MASTODON_API_ORIGIN",
      mastodonOrigin,
    ),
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
  await main(command.useSystemTestRandomness);
}

start().catch((error) => {
  console.error("Worker failed.", error);
  process.exitCode = 1;
});
