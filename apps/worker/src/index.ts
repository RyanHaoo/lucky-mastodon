import { randomUUID } from "node:crypto";
import type { Server } from "node:http";
import {
  openPublicGiveawayDatabase,
  PublicGiveawayRepository,
} from "@lucky-mastodon/db";
import { defaultLocale } from "@lucky-mastodon/i18n";
import { parseBlockedMastodonOrigins } from "@lucky-mastodon/mastodon";
import express from "express";
import rootPackage from "../../../package.json" with { type: "json" };
import { parseWorkerHealthPort } from "./health-port.js";
import { createMastoWorkerAdapter } from "./mastodon/masto-worker-adapter.js";
import { createNotificationSupervisor } from "./mastodon/notification-supervisor.js";
import {
  createQuicknetRandomnessBoundary,
  createSystemTestRandomnessBoundary,
} from "./randomness/drand-randomness.js";
import { createDurableTaskExecutor } from "./tasks/durable-task-executor.js";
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

    if (shutdownController.signal.aborted) {
      return;
    }

    const handlers = {
      process_mention_notification: createProcessMentionNotificationHandler({
        repository: creationRepository,
        botAccountId,
        instanceOrigin: config.mastodonOrigin,
        loadNotification: (notificationId) =>
          mastodon.loadNotification(notificationId),
        createCreationSecret: (createdAt) =>
          createEncryptedCreationSecret(
            createdAt,
            config.credentialEncryptionKey,
          ),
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
        createReader: (accessToken) => mastodon.createEventReader(accessToken),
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
  return {
    appOrigin: requiredUrlEnvironment("APP_ORIGIN"),
    credentialEncryptionKey: requiredEnvironment("CREDENTIAL_ENCRYPTION_KEY"),
    databaseUrl: requiredEnvironment("DATABASE_URL"),
    mastodonAccessToken: requiredEnvironment("MASTODON_BOT_ACCESS_TOKEN"),
    mastodonApiOrigin: optionalUrlEnvironment(
      "MASTODON_API_ORIGIN",
      requiredUrlEnvironment("MASTODON_ORIGIN"),
    ),
    mastodonOrigin: requiredUrlEnvironment("MASTODON_ORIGIN"),
    blockedMastodonOrigins: parseBlockedMastodonOrigins(
      process.env.MASTODON_BLOCKED_ORIGINS,
    ),
    healthPort: parseWorkerHealthPort(process.env.WORKER_HEALTH_PORT),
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
