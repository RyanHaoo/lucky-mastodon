import {
  JOB_TASK_TYPES,
  type JobTaskType,
  LUCKY_MASTODON_PRIMARY_QUEUE,
  type LuckyMastodonJobPayload,
  type LuckyMastodonJobQueue,
  parseJobPayload,
} from "@lucky-mastodon/db";
import { TaskHandlerError } from "./public-giveaway-creation.js";

export type JobHandler = (payload: LuckyMastodonJobPayload) => Promise<void>;

export type JobHandlerRegistry = Readonly<Record<JobTaskType, JobHandler>>;

interface JobDispatcherDependencies {
  readonly queue: LuckyMastodonJobQueue;
  readonly handlers: JobHandlerRegistry;
  readonly logger?: Pick<Console, "info">;
}

export interface JobDispatcher {
  start(): Promise<void>;
  stop(): Promise<void>;
}

export function createJobDispatcher(
  dependencies: JobDispatcherDependencies,
): JobDispatcher {
  assertCompleteRegistry(dependencies.handlers);
  let workerId: string | undefined;

  return {
    async start() {
      if (workerId) return;
      workerId = await dependencies.queue.work<unknown>(
        LUCKY_MASTODON_PRIMARY_QUEUE,
        {
          batchSize: 1,
          pollingIntervalSeconds: 2,
          notifyPollingIntervalSeconds: 30,
        },
        async ([job]) => {
          const payload = parseJobPayload(job.data);
          try {
            await dependencies.handlers[payload.taskType](payload);
          } catch (error) {
            if (error instanceof TaskHandlerError && !error.retryable) {
              dependencies.logger?.info(
                `Job completed with product outcome ${error.code}.`,
              );
              return;
            }
            throw error;
          }
        },
      );
    },
    async stop() {
      if (!workerId) return;
      const stoppingWorkerId = workerId;
      workerId = undefined;
      await dependencies.queue.offWork(LUCKY_MASTODON_PRIMARY_QUEUE, {
        id: stoppingWorkerId,
        wait: true,
      });
    },
  };
}

function assertCompleteRegistry(handlers: JobHandlerRegistry): void {
  for (const taskType of JOB_TASK_TYPES) {
    if (typeof handlers[taskType] !== "function") {
      throw new Error("JOB_HANDLER_REGISTRY_INCOMPLETE");
    }
  }
}
