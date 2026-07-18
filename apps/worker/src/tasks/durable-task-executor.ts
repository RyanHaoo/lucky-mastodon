import { TaskHandlerError } from "./public-giveaway-creation.js";

interface ClaimedTask {
  readonly taskId: string;
  readonly taskType: string;
  readonly payload: Record<string, unknown>;
}

export interface DurableTaskStore {
  claimNextTask(input: {
    leaseOwner: string;
    now: Date;
    leaseExpiresAt: Date;
  }): Promise<ClaimedTask | null>;
  succeedTask(taskId: string): Promise<void>;
  failTask(taskId: string, errorCode: string): Promise<void>;
}

export interface PublicGiveawayCreationTaskHandlers {
  readonly process_mention_notification: (payload: {
    notificationId: string;
  }) => Promise<void>;
  readonly publish_creation_link: (payload: {
    creationLinkId: string;
  }) => Promise<void>;
  readonly publish_event_notification: (payload: {
    eventId: string;
  }) => Promise<void>;
}

interface DurableTaskExecutorDependencies {
  readonly taskStore: DurableTaskStore;
  readonly handlers: PublicGiveawayCreationTaskHandlers;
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
      await dependencies.taskStore.failTask(task.taskId, errorCode);
      dependencies.logger?.error(
        `Durable task ${task.taskId} failed with ${errorCode}.`,
        error,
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
  handlers: PublicGiveawayCreationTaskHandlers,
): Promise<void> {
  switch (task.taskType) {
    case "process_mention_notification":
      return handlers.process_mention_notification({
        notificationId: requiredString(task.payload, "notificationId"),
      });
    case "publish_creation_link":
      return handlers.publish_creation_link({
        creationLinkId: requiredString(task.payload, "creationLinkId"),
      });
    case "publish_event_notification":
      return handlers.publish_event_notification({
        eventId: requiredString(task.payload, "eventId"),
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
