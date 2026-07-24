import type { WorkerMastodonNotification } from "../tasks/public-giveaway-creation.js";

export interface NotificationConnection {
  readonly notifications: AsyncIterable<WorkerMastodonNotification>;
  close(): void;
}

export interface NotificationCheckpoint {
  readonly lastCommittedNotificationId: string | null;
}

interface NotificationSupervisorDependencies {
  readonly connect: (signal: AbortSignal) => Promise<NotificationConnection>;
  readonly findCheckpoint: () => Promise<NotificationCheckpoint | null>;
  readonly findStoredBaselineNotificationId: () => Promise<string | null>;
  readonly initializeCheckpoint: (
    apiBaselineNotificationId: string | null,
  ) => Promise<NotificationCheckpoint>;
  readonly findNewestMentionNotificationId: (
    signal: AbortSignal,
  ) => Promise<string | null>;
  readonly listMentionNotificationsPage: (
    minId: string,
    signal: AbortSignal,
  ) => Promise<readonly WorkerMastodonNotification[]>;
  readonly markCatchupStarted: () => Promise<void>;
  readonly markCatchupCompleted: () => Promise<void>;
  readonly onNotification: (
    notification: WorkerMastodonNotification,
    receivedVia: "stream" | "catchup",
  ) => Promise<void>;
  readonly recordRecoveryFailure: (error: unknown) => Promise<{
    readonly nextProbeAt: Date | null;
  }>;
  readonly markRecoveryRecovered: () => Promise<void>;
  readonly sleep?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  readonly clock?: () => Date;
  readonly logger?: Pick<Console, "error" | "info">;
}

export interface NotificationSupervisor {
  run(signal: AbortSignal): Promise<void>;
}

const FALLBACK_RECOVERY_DELAY_MS = 30_000;
const CATCHUP_PAGE_SIZE = 80;
const EMPTY_NOTIFICATION_BASELINE_ID = "0";

export function createNotificationSupervisor(
  dependencies: NotificationSupervisorDependencies,
): NotificationSupervisor {
  return {
    async run(signal: AbortSignal): Promise<void> {
      while (!signal.aborted) {
        let connection: NotificationConnection | undefined;
        let buffered:
          | ReturnType<typeof createBufferedNotificationStream>
          | undefined;
        let connectionClosed = false;
        const closeConnection = () => {
          if (!connectionClosed && connection) {
            connectionClosed = true;
            connection.close();
          }
        };
        const closeOnAbort = () => closeConnection();
        signal.addEventListener("abort", closeOnAbort, { once: true });

        try {
          connection = await dependencies.connect(signal);
          if (signal.aborted) {
            closeConnection();
            break;
          }
          buffered = createBufferedNotificationStream(connection.notifications);
          dependencies.logger?.info("Mastodon notification stream connected.");

          let checkpoint = await dependencies.findCheckpoint();
          let shouldCatchup = checkpoint !== null;
          if (!checkpoint) {
            const storedBaseline =
              await dependencies.findStoredBaselineNotificationId();
            const baseline =
              storedBaseline ??
              (await dependencies.findNewestMentionNotificationId(signal)) ??
              EMPTY_NOTIFICATION_BASELINE_ID;
            checkpoint = await dependencies.initializeCheckpoint(baseline);
            shouldCatchup = storedBaseline !== null;
          }

          let cursor = checkpoint.lastCommittedNotificationId;
          if (cursor && shouldCatchup) {
            await dependencies.markCatchupStarted();
            while (!signal.aborted) {
              const page = await dependencies.listMentionNotificationsPage(
                cursor,
                signal,
              );
              if (page.length === 0) {
                break;
              }
              let progressed = false;
              for (const notification of page) {
                if (notification.notificationId === cursor) {
                  continue;
                }
                await dependencies.onNotification(notification, "catchup");
                cursor = notification.notificationId;
                progressed = true;
              }
              if (!progressed || page.length < CATCHUP_PAGE_SIZE) {
                break;
              }
            }
            if (!signal.aborted) {
              await dependencies.markCatchupCompleted();
            }
          }

          await dependencies.markRecoveryRecovered();
          for await (const notification of buffered.notifications) {
            if (signal.aborted) {
              break;
            }
            await dependencies.onNotification(notification, "stream");
          }
          if (!signal.aborted) {
            throw new Error("notification_stream_ended");
          }
        } catch (error) {
          if (!signal.aborted) {
            dependencies.logger?.error(
              "Mastodon notification stream disconnected.",
              error,
            );
            const recovery = await dependencies.recordRecoveryFailure(error);
            const now = dependencies.clock?.() ?? new Date();
            const delayMilliseconds = Math.max(
              0,
              (recovery.nextProbeAt?.getTime() ??
                now.getTime() + FALLBACK_RECOVERY_DELAY_MS) - now.getTime(),
            );
            await (dependencies.sleep ?? abortableSleep)(
              delayMilliseconds,
              signal,
            );
          }
        } finally {
          signal.removeEventListener("abort", closeOnAbort);
          closeConnection();
          await buffered?.settled;
        }
      }
    },
  };
}

function createBufferedNotificationStream(
  source: AsyncIterable<WorkerMastodonNotification>,
): {
  readonly notifications: AsyncIterable<WorkerMastodonNotification>;
  readonly settled: Promise<void>;
} {
  const queue: WorkerMastodonNotification[] = [];
  let wake: (() => void) | undefined;
  let completed = false;
  let failure: unknown;
  const settled = (async () => {
    try {
      for await (const notification of source) {
        queue.push(notification);
        wake?.();
        wake = undefined;
      }
    } catch (error) {
      failure = error;
    } finally {
      completed = true;
      wake?.();
      wake = undefined;
    }
  })();

  return {
    notifications: {
      async *[Symbol.asyncIterator]() {
        while (!completed || queue.length > 0) {
          if (queue.length === 0) {
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
            continue;
          }
          const notification = queue.shift();
          if (notification) {
            yield notification;
          }
        }
        if (failure) {
          throw failure;
        }
      },
    },
    settled,
  };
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
