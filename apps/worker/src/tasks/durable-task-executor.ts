import {
  isMastodonInstanceResultCode,
  isPublicGiveawayUnsupportedClassification,
  type MastodonInstanceResultCode,
  type PublicGiveawayUnsupportedClassification,
} from "@lucky-mastodon/domain";
import { TaskHandlerError } from "./public-giveaway-creation.js";
import type { PublishUnsupportedFeedbackPayload } from "./public-giveaway-feedback.js";

interface ClaimedTask {
  readonly taskId: string;
  readonly taskType: string;
  readonly payload: Record<string, unknown>;
  readonly attemptCount?: number;
}

export interface DurableTaskStore {
  claimNextTask(input: {
    leaseOwner: string;
    now: Date;
    leaseExpiresAt: Date;
  }): Promise<ClaimedTask | null>;
  succeedTask(taskId: string): Promise<void>;
  failTask(taskId: string, errorCode: string): Promise<void>;
  retryTask?(input: {
    taskId: string;
    errorCode: string;
    retryAt: Date;
  }): Promise<void>;
}

export interface PublicGiveawayTaskHandlers {
  readonly process_mention_notification: (payload: {
    notificationId: string;
    attemptCount: number;
  }) => Promise<void>;
  readonly publish_creation_link: (payload: {
    creationLinkId: string;
  }) => Promise<void>;
  readonly publish_event_notification: (payload: {
    eventId: string;
  }) => Promise<void>;
  readonly publish_unsupported_feedback: (
    payload: PublishUnsupportedFeedbackPayload,
  ) => Promise<void>;
  readonly close_public_giveaway: (payload: {
    eventId: string;
  }) => Promise<void>;
  readonly freeze_favorite_candidates: (payload: {
    eventId: string;
    snapshotId: string;
  }) => Promise<void>;
  readonly finalize_public_giveaway_snapshot: (payload: {
    eventId: string;
    snapshotId: string;
  }) => Promise<void>;
  readonly wait_public_randomness: (payload: {
    eventId: string;
  }) => Promise<void>;
  readonly publish_result_notification: (payload: {
    eventId: string;
  }) => Promise<void>;
  readonly cleanup_event_authorization?: (payload: {
    eventId: string;
  }) => Promise<void>;
  readonly check_event_authorization?: (payload: {
    eventId: string;
  }) => Promise<void>;
  readonly publish_authorization_renewal?: (payload: {
    renewalLinkId: string;
  }) => Promise<void>;
}

interface DurableTaskExecutorDependencies {
  readonly taskStore: DurableTaskStore;
  readonly handlers: PublicGiveawayTaskHandlers;
  readonly leaseOwner: string;
  readonly clock?: () => Date;
  readonly leaseDurationMs?: number;
  readonly pollIntervalMs?: number;
  readonly sleep?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  readonly logger?: Pick<Console, "error">;
}

export interface DurableTaskExecutor {
  pollOnce(): Promise<boolean>;
  run(signal: AbortSignal): Promise<void>;
}

const DEFAULT_LEASE_DURATION_MS = 30_000;
const DEFAULT_POLL_INTERVAL_MS = 1_000;

export function createDurableTaskExecutor(
  dependencies: DurableTaskExecutorDependencies,
): DurableTaskExecutor {
  const clock = dependencies.clock ?? (() => new Date());

  async function pollOnce(): Promise<boolean> {
    const now = clock();
    const task = await dependencies.taskStore.claimNextTask({
      leaseOwner: dependencies.leaseOwner,
      now,
      leaseExpiresAt: new Date(
        now.getTime() +
          (dependencies.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS),
      ),
    });
    if (!task) {
      return false;
    }

    try {
      await dispatchTask(task, dependencies.handlers);
      await dependencies.taskStore.succeedTask(task.taskId);
    } catch (error) {
      const errorCode =
        error instanceof TaskHandlerError ? error.code : "task_handler_failed";
      if (
        error instanceof TaskHandlerError &&
        error.retryable &&
        error.retryAt !== undefined &&
        (task.attemptCount ?? 1) < 3 &&
        dependencies.taskStore.retryTask !== undefined
      ) {
        await dependencies.taskStore.retryTask({
          taskId: task.taskId,
          errorCode,
          retryAt: error.retryAt,
        });
      } else {
        await dependencies.taskStore.failTask(task.taskId, errorCode);
      }
      dependencies.logger?.error(
        `Durable task ${task.taskId} failed with ${errorCode}.`,
      );
    }

    return true;
  }

  async function run(signal: AbortSignal): Promise<void> {
    while (!signal.aborted) {
      const handledTask = await pollOnce();
      if (!handledTask && !signal.aborted) {
        await (dependencies.sleep ?? abortableSleep)(
          dependencies.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
          signal,
        );
      }
    }
  }

  return { pollOnce, run };
}

async function dispatchTask(
  task: ClaimedTask,
  handlers: PublicGiveawayTaskHandlers,
): Promise<void> {
  switch (task.taskType) {
    case "process_mention_notification":
      return handlers.process_mention_notification({
        notificationId: requiredString(task.payload, "notificationId"),
        attemptCount: task.attemptCount ?? 1,
      });
    case "publish_creation_link":
      return handlers.publish_creation_link({
        creationLinkId: requiredString(task.payload, "creationLinkId"),
      });
    case "publish_event_notification":
      return handlers.publish_event_notification({
        eventId: requiredString(task.payload, "eventId"),
      });
    case "publish_unsupported_feedback":
      return handlers.publish_unsupported_feedback({
        ...requiredFeedbackClassification(task.payload),
        recipientAccountId: requiredString(task.payload, "recipientAccountId"),
        replyToStatusId: requiredString(task.payload, "replyToStatusId"),
      });
    case "close_public_giveaway":
      return handlers.close_public_giveaway({
        eventId: requiredString(task.payload, "eventId"),
      });
    case "freeze_favorite_candidates":
      return handlers.freeze_favorite_candidates({
        eventId: requiredString(task.payload, "eventId"),
        snapshotId: requiredString(task.payload, "snapshotId"),
      });
    case "finalize_public_giveaway_snapshot":
      return handlers.finalize_public_giveaway_snapshot({
        eventId: requiredString(task.payload, "eventId"),
        snapshotId: requiredString(task.payload, "snapshotId"),
      });
    case "wait_public_randomness":
      return handlers.wait_public_randomness({
        eventId: requiredString(task.payload, "eventId"),
      });
    case "publish_result_notification":
      return handlers.publish_result_notification({
        eventId: requiredString(task.payload, "eventId"),
      });
    case "cleanup_event_authorization":
      if (!handlers.cleanup_event_authorization) {
        throw new Error("Cleanup authorization handler is unavailable.");
      }
      return handlers.cleanup_event_authorization({
        eventId: requiredString(task.payload, "eventId"),
      });
    case "check_event_authorization":
      if (!handlers.check_event_authorization) {
        throw new Error("Authorization health handler is unavailable.");
      }
      return handlers.check_event_authorization({
        eventId: requiredString(task.payload, "eventId"),
      });
    case "publish_authorization_renewal":
      if (!handlers.publish_authorization_renewal) {
        throw new Error("Authorization renewal handler is unavailable.");
      }
      return handlers.publish_authorization_renewal({
        renewalLinkId: requiredString(task.payload, "renewalLinkId"),
      });
    default:
      throw new TaskHandlerError("unsupported_task_type");
  }
}

function requiredString(payload: Record<string, unknown>, key: string): string {
  const value = payload[key];
  if (typeof value !== "string" || value.length === 0) {
    throw new TaskHandlerError("invalid_task_payload");
  }
  return value;
}

function requiredFeedbackClassification(
  payload: Record<string, unknown>,
):
  | { classification: PublicGiveawayUnsupportedClassification }
  | { instanceCode: MastodonInstanceResultCode } {
  const classification = payload.classification;
  if (isPublicGiveawayUnsupportedClassification(classification)) {
    return { classification };
  }
  const instanceCode = payload.instanceCode;
  if (isMastodonInstanceResultCode(instanceCode)) return { instanceCode };
  throw new TaskHandlerError("invalid_task_payload");
}

function abortableSleep(
  milliseconds: number,
  signal: AbortSignal,
): Promise<void> {
  if (signal.aborted) {
    return Promise.resolve();
  }

  return new Promise((resolve) => {
    const timeout = setTimeout(finish, milliseconds);
    signal.addEventListener("abort", finish, { once: true });

    function finish() {
      clearTimeout(timeout);
      signal.removeEventListener("abort", finish);
      resolve();
    }
  });
}
