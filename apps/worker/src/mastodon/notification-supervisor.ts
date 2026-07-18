import type { WorkerMastodonNotification } from "../tasks/public-giveaway-creation.js";

export interface NotificationConnection {
  readonly notifications: AsyncIterable<WorkerMastodonNotification>;
  close(): void;
}

interface NotificationSupervisorDependencies {
  readonly connect: () => Promise<NotificationConnection>;
  readonly onNotification: (
    notification: WorkerMastodonNotification,
  ) => Promise<void>;
  readonly reconnectDelayMs?: number;
  readonly sleep?: (milliseconds: number, signal: AbortSignal) => Promise<void>;
  readonly logger?: Pick<Console, "error" | "info">;
}

export interface NotificationSupervisor {
  run(signal: AbortSignal): Promise<void>;
}

const DEFAULT_RECONNECT_DELAY_MS = 5_000;

export function createNotificationSupervisor(
  dependencies: NotificationSupervisorDependencies,
): NotificationSupervisor {
  return {
    async run(signal: AbortSignal): Promise<void> {
      while (!signal.aborted) {
        let connection: NotificationConnection | undefined;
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
          connection = await dependencies.connect();
          if (signal.aborted) {
            closeConnection();
            break;
          }
          dependencies.logger?.info("Mastodon notification stream connected.");
          for await (const notification of connection.notifications) {
            if (signal.aborted) {
              break;
            }
            await dependencies.onNotification(notification);
          }
        } catch (error) {
          if (!signal.aborted) {
            dependencies.logger?.error(
              "Mastodon notification stream disconnected.",
              error,
            );
          }
        } finally {
          signal.removeEventListener("abort", closeOnAbort);
          closeConnection();
        }

        if (!signal.aborted) {
          await (dependencies.sleep ?? abortableSleep)(
            dependencies.reconnectDelayMs ?? DEFAULT_RECONNECT_DELAY_MS,
            signal,
          );
        }
      }
    },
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
