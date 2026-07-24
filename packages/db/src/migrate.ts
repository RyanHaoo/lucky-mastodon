import { and, eq, inArray, isNull } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import {
  createJobQueue,
  enqueueJob,
  type LuckyMastodonJobPayload,
  type LuckyMastodonJobQueue,
  migrateJobQueueSchema,
  verifyJobQueueRuntime,
} from "./job-queue.js";
import * as schema from "./schema.js";

export interface MigrateDatabaseOptions {
  connectionString: string;
  migrationsFolder: string;
}

/**
 * Applies all pending Drizzle migrations and returns the recorded history size.
 */
export async function migrateDatabase({
  connectionString,
  migrationsFolder,
}: MigrateDatabaseOptions): Promise<number> {
  const pool = new Pool({ connectionString });

  try {
    await migrate(drizzle(pool), { migrationsFolder });
    await migrateJobQueueSchema(connectionString);
    const queue = createJobQueue(connectionString, "producer");
    await queue.start();
    try {
      const database = drizzle(pool, { schema });
      await bridgeLegacyDurableTasks(database, queue);
      await assertLegacyTaskBridgeComplete(database);
      await verifyJobQueueRuntime(queue);
    } finally {
      await queue.stop({ graceful: true });
    }

    const result = await pool.query<{ count: string }>(
      'SELECT COUNT(*) AS count FROM "drizzle"."__drizzle_migrations"',
    );
    const count = Number.parseInt(result.rows[0]?.count ?? "", 10);

    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error("Drizzle migration history returned an invalid count.");
    }

    return count;
  } finally {
    await pool.end();
  }
}

export async function bridgeLegacyDurableTasks(
  database: NodePgDatabase<typeof schema>,
  queue: LuckyMastodonJobQueue,
  migratedAt = new Date(),
): Promise<number> {
  return database.transaction(async (transaction) => {
    const tasks = await transaction
      .select()
      .from(schema.durableTasks)
      .where(
        and(
          inArray(schema.durableTasks.state, [
            "pending",
            "retry_pending",
            "claimed",
          ]),
          isNull(schema.durableTasks.migratedJobId),
        ),
      )
      .for("update");

    for (const task of tasks) {
      const payload = await translateLegacyTask(transaction, task);
      const jobId = await enqueueJob(queue, transaction, payload, {
        startAfter: task.runAt,
      });
      await transaction
        .update(schema.durableTasks)
        .set({ migratedAt, migratedJobId: jobId })
        .where(
          and(
            eq(schema.durableTasks.taskId, task.taskId),
            isNull(schema.durableTasks.migratedJobId),
          ),
        );
    }
    return tasks.length;
  });
}

export async function assertLegacyTaskBridgeComplete(
  database: NodePgDatabase<typeof schema>,
): Promise<void> {
  const [unmigrated] = await database
    .select({ taskId: schema.durableTasks.taskId })
    .from(schema.durableTasks)
    .where(
      and(
        inArray(schema.durableTasks.state, [
          "pending",
          "retry_pending",
          "claimed",
        ]),
        isNull(schema.durableTasks.migratedJobId),
      ),
    )
    .limit(1);
  if (unmigrated) {
    throw new Error("LEGACY_TASK_BRIDGE_INCOMPLETE");
  }
}

type LegacyTask = typeof schema.durableTasks.$inferSelect;
type MigrationTransaction = Parameters<
  Parameters<NodePgDatabase<typeof schema>["transaction"]>[0]
>[0];

async function translateLegacyTask(
  transaction: MigrationTransaction,
  task: LegacyTask,
): Promise<LuckyMastodonJobPayload> {
  const taskType = task.taskType;
  switch (taskType) {
    case "process_mention_notification": {
      const notificationId = requiredText(task.payload, "notificationId");
      const [created] = await transaction
        .insert(schema.inboundNotifications)
        .values({
          notificationId,
          notificationType: "mention",
          processingState: "accepted",
          rawReceivedAt: task.createdAt,
          reasonCode: "legacy_task_bridge",
        })
        .onConflictDoNothing({
          target: schema.inboundNotifications.notificationId,
        })
        .returning({
          inboundNotificationId:
            schema.inboundNotifications.inboundNotificationId,
        });
      const receipt =
        created ??
        (
          await transaction
            .select({
              inboundNotificationId:
                schema.inboundNotifications.inboundNotificationId,
            })
            .from(schema.inboundNotifications)
            .where(
              eq(schema.inboundNotifications.notificationId, notificationId),
            )
            .limit(1)
        )[0];
      if (!receipt) throw new Error("LEGACY_TASK_TRANSLATION_INVALID");
      return {
        taskType,
        entityId: receipt.inboundNotificationId,
      };
    }
    case "publish_unsupported_feedback": {
      const inboundNotificationId = await translateLegacyFeedback(
        transaction,
        task.payload,
      );
      return { taskType, entityId: inboundNotificationId };
    }
    case "publish_creation_link":
      return {
        taskType,
        entityId: requiredUuid(task.payload, "creationLinkId"),
      };
    case "publish_event_notification":
    case "close_public_giveaway":
    case "check_event_authorization":
    case "wait_public_randomness":
    case "publish_result_notification":
    case "cleanup_event_authorization":
      return {
        taskType,
        entityId: requiredUuid(task.payload, "eventId"),
      };
    case "publish_authorization_renewal":
      return {
        taskType,
        entityId: requiredUuid(task.payload, "renewalLinkId"),
      };
    case "freeze_favorite_candidates":
      return {
        taskType,
        entityId: requiredUuid(task.payload, "eventId"),
        secondaryId: requiredUuid(task.payload, "snapshotId"),
      };
    case "finalize_public_giveaway_snapshot":
      return {
        taskType,
        entityId: requiredUuid(task.payload, "snapshotId"),
        secondaryId: requiredUuid(task.payload, "eventId"),
      };
    default:
      throw new Error("LEGACY_TASK_TRANSLATION_INVALID");
  }
}

async function translateLegacyFeedback(
  transaction: MigrationTransaction,
  payload: Record<string, unknown>,
): Promise<string> {
  const recipientAccountId = requiredUuid(payload, "recipientAccountId");
  const replyToStatusId = requiredText(payload, "replyToStatusId");
  const feedback = legacyFeedback(payload);
  const idempotencyKey = `lucky-mastodon:publication:v1:unsupported_feedback:${encodeURIComponent(
    `${replyToStatusId}:${feedback.code}`,
  )}`;
  const [created] = await transaction
    .insert(schema.botPublications)
    .values({
      kind: "unsupported_feedback",
      visibility: "direct",
      recipientAccountId,
      replyToStatusId,
      messageKey: `PublicGiveaway.${feedback.messageKey}`,
      idempotencyKey,
    })
    .onConflictDoNothing({ target: schema.botPublications.idempotencyKey })
    .returning({ publicationId: schema.botPublications.publicationId });
  const publication =
    created ??
    (
      await transaction
        .select({ publicationId: schema.botPublications.publicationId })
        .from(schema.botPublications)
        .where(eq(schema.botPublications.idempotencyKey, idempotencyKey))
        .limit(1)
    )[0];
  if (!publication) throw new Error("LEGACY_TASK_TRANSLATION_INVALID");
  const [receipt] = await transaction
    .insert(schema.inboundNotifications)
    .values({
      notificationId: `legacy-feedback:${publication.publicationId}`,
      notificationType: "mention",
      organizerAccountId: recipientAccountId,
      processingState: "ignored",
      rawReceivedAt: new Date(),
      reasonCode: feedback.code,
      processedAt: new Date(),
    })
    .onConflictDoNothing({
      target: schema.inboundNotifications.notificationId,
    })
    .returning({
      inboundNotificationId: schema.inboundNotifications.inboundNotificationId,
    });
  const resolvedReceipt =
    receipt ??
    (
      await transaction
        .select({
          inboundNotificationId:
            schema.inboundNotifications.inboundNotificationId,
        })
        .from(schema.inboundNotifications)
        .where(
          eq(
            schema.inboundNotifications.notificationId,
            `legacy-feedback:${publication.publicationId}`,
          ),
        )
        .limit(1)
    )[0];
  if (!resolvedReceipt) throw new Error("LEGACY_TASK_TRANSLATION_INVALID");
  await transaction
    .update(schema.botPublications)
    .set({ inboundNotificationId: resolvedReceipt.inboundNotificationId })
    .where(eq(schema.botPublications.publicationId, publication.publicationId));
  return resolvedReceipt.inboundNotificationId;
}

function legacyFeedback(payload: Record<string, unknown>): {
  code: string;
  messageKey: string;
} {
  const classification = payload.classification;
  if (typeof classification === "string") {
    const feedback = LEGACY_CLASSIFICATION_FEEDBACK[classification];
    if (feedback) return feedback;
  }
  const instanceCode = payload.instanceCode;
  if (typeof instanceCode === "string") {
    const messageKey = LEGACY_INSTANCE_FEEDBACK[instanceCode];
    if (messageKey) return { code: instanceCode, messageKey };
  }
  throw new Error("LEGACY_TASK_TRANSLATION_INVALID");
}

const LEGACY_CLASSIFICATION_FEEDBACK: Readonly<
  Record<string, { code: string; messageKey: string }>
> = {
  private_event: {
    code: "unsupported_private_event",
    messageKey: "unsupportedPrivateEvent",
  },
  direct_mention: {
    code: "unsupported_direct_mention",
    messageKey: "unsupportedDirectMention",
  },
  unsupported_instance: {
    code: "unsupported_instance",
    messageKey: "unsupportedInstance",
  },
  boost_eligibility: {
    code: "unsupported_boost_eligibility",
    messageKey: "unsupportedBoostEligibility",
  },
  editing: {
    code: "unsupported_editing",
    messageKey: "unsupportedEditing",
  },
  cancellation: {
    code: "unsupported_cancellation",
    messageKey: "unsupportedCancellation",
  },
  llm_parsing: {
    code: "unsupported_llm_parsing",
    messageKey: "unsupportedLlmParsing",
  },
};

const LEGACY_INSTANCE_FEEDBACK: Readonly<Record<string, string>> = {
  instance_origin_blocked: "instanceBlocked",
  instance_destination_unsafe: "instanceUnsafe",
  instance_oauth_metadata_incompatible: "instanceIncompatible",
  instance_network_error: "instanceUnavailable",
  instance_response_invalid: "instanceMalformed",
  instance_denied: "instanceDenied",
  instance_identity_mismatch: "instanceIdentityMismatch",
};

function requiredText(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new Error("LEGACY_TASK_TRANSLATION_INVALID");
  }
  return value;
}

function requiredUuid(payload: Record<string, unknown>, key: string): string {
  const value = requiredText(payload, key);
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      value,
    )
  ) {
    throw new Error("LEGACY_TASK_TRANSLATION_INVALID");
  }
  return value;
}
