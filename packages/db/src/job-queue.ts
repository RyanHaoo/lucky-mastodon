import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import {
  type ConstructorOptions,
  type DrizzleTransactionLike,
  fromDrizzle,
  PgBoss,
  type SendOptions,
} from "pg-boss";

export const LUCKY_MASTODON_PRIMARY_QUEUE = "lucky_mastodon_work";
export const LUCKY_MASTODON_DEAD_LETTER_QUEUE = "lucky_mastodon_dead_letter";

const SECONDS_PER_DAY = 24 * 60 * 60;
const COMPLETED_RETENTION_SECONDS = 7 * SECONDS_PER_DAY;
const DEAD_LETTER_RETENTION_SECONDS = 30 * SECONDS_PER_DAY;

export const JOB_TASK_TYPES = [
  "process_mention_notification",
  "publish_creation_link",
  "publish_event_notification",
  "publish_unsupported_feedback",
  "close_public_giveaway",
  "check_event_authorization",
  "publish_authorization_renewal",
  "freeze_favorite_candidates",
  "finalize_public_giveaway_snapshot",
  "wait_public_randomness",
  "publish_result_notification",
  "publish_failure_feedback",
  "cleanup_event_authorization",
  "recover_instance_operation",
  "reconcile_bot_publication",
] as const;

export type JobTaskType = (typeof JOB_TASK_TYPES)[number];

export interface LuckyMastodonJobPayload {
  readonly taskType: JobTaskType;
  readonly entityId: string;
  readonly secondaryId?: string;
}

export type JobQueueRole = "producer" | "worker";
export type LuckyMastodonJobQueue = PgBoss;

export function parseJobPayload(input: unknown): LuckyMastodonJobPayload {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    throw new Error("JOB_PAYLOAD_INVALID");
  }
  const record = input as Record<string, unknown>;
  const allowedKeys = new Set(["taskType", "entityId", "secondaryId"]);
  if (Object.keys(record).some((key) => !allowedKeys.has(key))) {
    throw new Error("JOB_PAYLOAD_INVALID");
  }
  if (
    typeof record.taskType !== "string" ||
    !JOB_TASK_TYPES.includes(record.taskType as JobTaskType) ||
    typeof record.entityId !== "string" ||
    !isUuid(record.entityId) ||
    (record.secondaryId !== undefined &&
      (typeof record.secondaryId !== "string" || !isUuid(record.secondaryId)))
  ) {
    throw new Error("JOB_PAYLOAD_INVALID");
  }
  return {
    taskType: record.taskType as JobTaskType,
    entityId: record.entityId,
    ...(typeof record.secondaryId === "string"
      ? { secondaryId: record.secondaryId }
      : {}),
  };
}

export function singletonKeyForJob(payload: LuckyMastodonJobPayload): string {
  return [payload.taskType, payload.entityId, payload.secondaryId]
    .filter((value): value is string => value !== undefined)
    .join(":");
}

export function jobSendOptions(input: {
  readonly now: Date;
  readonly startAfter?: Date;
}): SendOptions {
  const deferredSeconds = input.startAfter
    ? Math.max(
        0,
        Math.ceil((input.startAfter.getTime() - input.now.getTime()) / 1_000),
      )
    : 0;
  return {
    deadLetter: LUCKY_MASTODON_DEAD_LETTER_QUEUE,
    deleteAfterSeconds: COMPLETED_RETENTION_SECONDS,
    retentionSeconds: deferredSeconds + COMPLETED_RETENTION_SECONDS,
    retryBackoff: true,
    retryDelay: 1,
    retryDelayMax: 120,
    retryLimit: 5,
    ...(input.startAfter ? { startAfter: input.startAfter } : {}),
  };
}

export function createJobQueueRuntimeOptions(
  connectionString: string,
  role: JobQueueRole,
): ConstructorOptions {
  return {
    connectionString,
    createSchema: false,
    migrate: false,
    schedule: false,
    supervise: role === "worker",
    useListenNotify: true,
  };
}

export function createJobQueue(
  connectionString: string,
  role: JobQueueRole,
): PgBoss {
  return new PgBoss(createJobQueueRuntimeOptions(connectionString, role));
}

export async function enqueueJob(
  queue: PgBoss,
  transaction: DrizzleTransactionLike,
  input: unknown,
  options: { readonly startAfter?: Date } = {},
): Promise<string> {
  const payload = parseJobPayload(input);
  const singletonKey = singletonKeyForJob(payload);
  const id = uuidFromSingletonKey(singletonKey);
  const sentId = await queue.send(LUCKY_MASTODON_PRIMARY_QUEUE, payload, {
    ...jobSendOptions({ now: new Date(), ...options }),
    db: fromDrizzle(transaction, sql),
    id,
    singletonKey,
  });
  return sentId ?? id;
}

export async function migrateJobQueueSchema(
  connectionString: string,
): Promise<void> {
  const queue = new PgBoss({
    connectionString,
    createSchema: true,
    migrate: true,
    schedule: false,
    supervise: false,
  });
  try {
    await queue.start();
    await queue.createQueue(LUCKY_MASTODON_DEAD_LETTER_QUEUE, {
      deleteAfterSeconds: DEAD_LETTER_RETENTION_SECONDS,
      retentionSeconds: DEAD_LETTER_RETENTION_SECONDS,
      retryLimit: 0,
    });
    await queue.createQueue(LUCKY_MASTODON_PRIMARY_QUEUE, {
      deadLetter: LUCKY_MASTODON_DEAD_LETTER_QUEUE,
      deleteAfterSeconds: COMPLETED_RETENTION_SECONDS,
      notify: true,
      policy: "exclusive",
      retentionSeconds: 14 * SECONDS_PER_DAY,
      retryBackoff: true,
      retryDelay: 1,
      retryDelayMax: 120,
      retryLimit: 5,
    });
  } finally {
    await queue.stop({ graceful: true });
  }
}

export interface JobQueueRuntimeDiagnostic {
  readonly compatible: boolean;
  readonly schemaVersion: number;
  readonly queues: {
    readonly primary: string;
    readonly deadLetter: string;
  };
}

export async function verifyJobQueueRuntime(
  queue: PgBoss,
): Promise<JobQueueRuntimeDiagnostic> {
  const [installed, schemaVersion, drift, queues] = await Promise.all([
    queue.isInstalled(),
    queue.schemaVersion(),
    queue.detectSchemaDrift(),
    queue.getQueues([
      LUCKY_MASTODON_PRIMARY_QUEUE,
      LUCKY_MASTODON_DEAD_LETTER_QUEUE,
    ]),
  ]);
  const queueNames = new Set(queues.map((item) => item.name));
  const compatible =
    installed &&
    schemaVersion !== null &&
    drift.ok &&
    queueNames.has(LUCKY_MASTODON_PRIMARY_QUEUE) &&
    queueNames.has(LUCKY_MASTODON_DEAD_LETTER_QUEUE);
  if (!compatible || schemaVersion === null) {
    throw new Error("JOB_QUEUE_SCHEMA_INCOMPATIBLE");
  }
  return {
    compatible: true,
    schemaVersion,
    queues: {
      primary: LUCKY_MASTODON_PRIMARY_QUEUE,
      deadLetter: LUCKY_MASTODON_DEAD_LETTER_QUEUE,
    },
  };
}

function uuidFromSingletonKey(singletonKey: string): string {
  const hex = createHash("sha256")
    .update(singletonKey)
    .digest("hex")
    .slice(0, 32);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `4${hex.slice(13, 16)}`,
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}

function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}
