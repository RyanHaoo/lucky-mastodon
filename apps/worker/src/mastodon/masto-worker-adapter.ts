import {
  classifyInstanceError,
  classifyMastodonError,
  InstanceOperationError,
  MASTODON_ERROR_CODES,
  type MastodonMentionNotificationDto,
  type MastodonPublicationRequest,
  type NormalizedMastodonMentionNotification,
  normalizeMastodonMentionNotification,
  normalizeMastodonPublicationResult,
} from "@lucky-mastodon/mastodon";
import { convert } from "html-to-text";
import {
  createRestAPIClient,
  createStreamingAPIClient,
  type mastodon,
} from "masto";
import type { MastodonPublicationResult } from "../tasks/public-giveaway-creation.js";
import type { NotificationConnection } from "./notification-supervisor.js";

interface MastoWorkerAdapterConfig {
  readonly mastodonApiOrigin?: string;
  readonly mastodonOrigin: string;
  readonly accessToken: string;
}

export interface MastoWorkerAdapter {
  getBotAccountId(signal?: AbortSignal): Promise<string>;
  listMentionNotificationsPage(
    minId: string | null,
    signal?: AbortSignal,
  ): Promise<readonly NormalizedMastodonMentionNotification[]>;
  findNewestMentionNotificationId(signal?: AbortSignal): Promise<string | null>;
  loadNotification(
    notificationId: string,
    signal?: AbortSignal,
  ): Promise<NormalizedMastodonMentionNotification | null>;
  publish(
    request: MastodonPublicationRequest,
    signal?: AbortSignal,
  ): Promise<MastodonPublicationResult>;
  listBotPublicationStatusesPage(
    botAccountId: string,
    cursor: string | null,
    signal?: AbortSignal,
  ): Promise<BotPublicationStatusPage>;
  connectNotifications(signal?: AbortSignal): Promise<NotificationConnection>;
}

export interface BotPublicationStatus {
  readonly statusId: string;
  readonly uri: string | null;
  readonly url: string | null;
  readonly visibility: string;
  readonly replyToStatusId: string | null;
  readonly normalizedContent: string;
  readonly acceptedAt: Date;
}

export interface BotPublicationStatusPage {
  readonly statuses: readonly BotPublicationStatus[];
  readonly nextCursor: string | null;
}

export function createMastoWorkerAdapter(
  config: MastoWorkerAdapterConfig,
): MastoWorkerAdapter {
  const mastodonOrigin = normalizeOrigin(config.mastodonOrigin);
  const mastodonApiOrigin = normalizeOrigin(
    config.mastodonApiOrigin ?? mastodonOrigin,
  );
  const rest = createRestAPIClient({
    url: mastodonApiOrigin,
    accessToken: config.accessToken,
  });

  return {
    async getBotAccountId(signal?: AbortSignal): Promise<string> {
      return classifyOperation(
        async () => {
          const account = signal
            ? await rest.v1.accounts.verifyCredentials(undefined, {
                requestInit: { signal },
              })
            : await rest.v1.accounts.verifyCredentials();
          return account.id;
        },
        "read",
        false,
      );
    },

    async listMentionNotificationsPage(
      minId: string | null,
      signal?: AbortSignal,
    ): Promise<readonly NormalizedMastodonMentionNotification[]> {
      const notifications = await classifyOperation(
        async () =>
          await rest.v1.notifications.list(
            {
              types: ["mention"],
              limit: 80,
              ...(minId ? { minId } : {}),
            },
            signal ? { requestInit: { signal } } : undefined,
          ),
        "read",
        false,
      );
      return notifications
        .map((notification) =>
          normalizeMastoNotification(notification, mastodonOrigin),
        )
        .reverse();
    },

    async findNewestMentionNotificationId(
      signal?: AbortSignal,
    ): Promise<string | null> {
      const notifications = await classifyOperation(
        async () =>
          await rest.v1.notifications.list(
            { types: ["mention"], limit: 1 },
            signal ? { requestInit: { signal } } : undefined,
          ),
        "read",
        false,
      );
      return notifications[0]?.id ?? null;
    },

    async loadNotification(
      notificationId: string,
      signal?: AbortSignal,
    ): Promise<NormalizedMastodonMentionNotification | null> {
      let notification: mastodon.v1.Notification;
      try {
        const selected = rest.v1.notifications.$select(notificationId);
        notification = signal
          ? await selected.fetch(undefined, { requestInit: { signal } })
          : await selected.fetch();
      } catch (error) {
        if (isNotFoundError(error)) {
          return null;
        }
        throw toInstanceOperationError(error, "read", false);
      }
      return normalizeMastoNotification(notification, mastodonOrigin);
    },

    async publish(
      request: MastodonPublicationRequest,
      signal?: AbortSignal,
    ): Promise<MastodonPublicationResult> {
      const status = await classifyOperation(
        () =>
          rest.v1.statuses.create(
            {
              status: request.status,
              visibility: request.visibility,
              inReplyToId: request.inReplyToStatusId,
            },
            {
              requestInit: {
                headers: { "Idempotency-Key": request.idempotencyKey },
                ...(signal ? { signal } : {}),
              },
            },
          ),
        "write",
        true,
      );
      return normalizeMastodonPublicationResult(
        {
          id: status.id,
          created_at: status.createdAt,
          uri: status.uri,
          url: status.url,
          visibility: status.visibility,
        },
        request,
      );
    },

    async listBotPublicationStatusesPage(
      botAccountId: string,
      cursor: string | null,
      signal?: AbortSignal,
    ): Promise<BotPublicationStatusPage> {
      const statuses = await classifyOperation(
        async () =>
          await rest.v1.accounts.$select(botAccountId).statuses.list(
            {
              limit: 40,
              ...(cursor ? { maxId: cursor } : {}),
            },
            signal ? { requestInit: { signal } } : undefined,
          ),
        "read",
        false,
      );
      const normalized = statuses.map(normalizePublicationStatus);
      return {
        statuses: normalized,
        nextCursor:
          statuses.length === 40 ? (statuses.at(-1)?.id ?? null) : null,
      };
    },

    async connectNotifications(
      signal?: AbortSignal,
    ): Promise<NotificationConnection> {
      return classifyOperation(
        async () => {
          const instance = signal
            ? await rest.v2.instance.fetch(undefined, {
                requestInit: { signal },
              })
            : await rest.v2.instance.fetch();
          const client = createStreamingAPIClient({
            streamingApiUrl: instance.configuration.urls.streaming,
            accessToken: config.accessToken,
            retry: false,
            useInsecureAccessToken: false,
          });
          const subscription = client.user.notification.subscribe();
          let closed = false;
          const close = () => {
            if (closed) {
              return;
            }
            closed = true;
            signal?.removeEventListener("abort", close);
            subscription.unsubscribe();
            client.close();
          };
          signal?.addEventListener("abort", close, { once: true });

          return {
            notifications: {
              async *[Symbol.asyncIterator]() {
                try {
                  for await (const event of subscription) {
                    if (event.event === "notification") {
                      const notification = normalizeMastoNotification(
                        event.payload,
                        mastodonOrigin,
                      );
                      if (notification.notificationType === "mention") {
                        yield notification;
                      }
                    }
                  }
                } catch (error) {
                  throw toInstanceOperationError(error, "read", false);
                }
              },
            },
            close,
          };
        },
        "read",
        false,
      );
    },
  };
}

async function classifyOperation<T>(
  operation: () => Promise<T>,
  operationKind: "read" | "write",
  requestMayHaveSucceeded: boolean,
): Promise<T> {
  try {
    return await operation();
  } catch (error) {
    throw toInstanceOperationError(
      error,
      operationKind,
      requestMayHaveSucceeded,
    );
  }
}

function toInstanceOperationError(
  error: unknown,
  operation: "read" | "write",
  requestMayHaveSucceeded: boolean,
): InstanceOperationError {
  if (error instanceof InstanceOperationError) {
    return error;
  }
  return new InstanceOperationError(
    classifyInstanceError(error, { operation, requestMayHaveSucceeded }),
  );
}

function normalizeMastoNotification(
  notification: mastodon.v1.Notification,
  mastodonOrigin: string,
): NormalizedMastodonMentionNotification {
  return normalizeMastodonMentionNotification(
    toMentionNotificationDto(notification),
    mastodonOrigin,
  );
}

function toMentionNotificationDto(
  notification: mastodon.v1.Notification,
): MastodonMentionNotificationDto {
  return {
    id: notification.id,
    type: notification.type,
    account: toAccountDto(notification.account),
    status: notification.status
      ? {
          id: notification.status.id,
          created_at: notification.status.createdAt,
          uri: canonicalUriOrNull(notification.status.uri),
          url: notification.status.url,
          visibility: notification.status.visibility,
          spoiler_text: notification.status.spoilerText,
          content: notification.status.content,
          account: toAccountDto(notification.status.account),
          mentions: notification.status.mentions.map((mention) => ({
            id: mention.id,
            username: mention.username,
            acct: mention.acct,
            url: mention.url,
          })),
        }
      : null,
  };
}

function toAccountDto(account: mastodon.v1.Account) {
  const accountWithUri = account as mastodon.v1.Account & {
    readonly uri?: string | null;
  };
  return {
    id: account.id,
    uri: accountWithUri.uri,
    username: account.username,
    acct: account.acct,
    display_name: account.displayName,
    url: account.url,
  };
}

function normalizePublicationStatus(
  status: mastodon.v1.Status,
): BotPublicationStatus {
  const acceptedAt = new Date(status.createdAt);
  if (Number.isNaN(acceptedAt.getTime())) {
    throw new TypeError("Published status timestamp is invalid");
  }
  return {
    statusId: status.id,
    uri: canonicalUriOrNull(status.uri),
    url: status.url ?? null,
    visibility: status.visibility,
    replyToStatusId: status.inReplyToId ?? null,
    normalizedContent: convert(status.content, {
      wordwrap: false,
      selectors: [
        { selector: "a", options: { ignoreHref: true } },
        { selector: "img", format: "skip" },
      ],
    }).trim(),
    acceptedAt,
  };
}

function normalizeOrigin(origin: string): string {
  return new URL(origin).origin;
}

function canonicalUriOrNull(uri: string): string | null {
  return uri.startsWith("https://") ? uri : null;
}

function isNotFoundError(error: unknown): boolean {
  return classifyMastodonError(error) === MASTODON_ERROR_CODES.notFound;
}
