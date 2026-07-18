import {
  classifyMastodonError,
  MASTODON_ERROR_CODES,
  type MastodonMentionNotificationDto,
  type MastodonPublicationRequest,
  type NormalizedMastodonMentionNotification,
  normalizeMastodonMentionNotification,
} from "@lucky-mastodon/mastodon";
import {
  createRestAPIClient,
  createStreamingAPIClient,
  type mastodon,
} from "masto";
import type { MastodonPublicationResult } from "../tasks/public-giveaway-creation.js";
import type { NotificationConnection } from "./notification-supervisor.js";

interface MastoWorkerAdapterConfig {
  readonly mastodonOrigin: string;
  readonly accessToken: string;
}

export interface MastoWorkerAdapter {
  getBotAccountId(): Promise<string>;
  loadNotification(
    notificationId: string,
  ): Promise<NormalizedMastodonMentionNotification | null>;
  publish(
    request: MastodonPublicationRequest,
  ): Promise<MastodonPublicationResult>;
  connectNotifications(): Promise<NotificationConnection>;
}

export function createMastoWorkerAdapter(
  config: MastoWorkerAdapterConfig,
): MastoWorkerAdapter {
  const mastodonOrigin = normalizeOrigin(config.mastodonOrigin);
  const rest = createRestAPIClient({
    url: mastodonOrigin,
    accessToken: config.accessToken,
  });

  return {
    async getBotAccountId(): Promise<string> {
      const account = await rest.v1.accounts.verifyCredentials();
      return account.id;
    },

    async loadNotification(
      notificationId: string,
    ): Promise<NormalizedMastodonMentionNotification | null> {
      try {
        const notification = await rest.v1.notifications
          .$select(notificationId)
          .fetch();
        return normalizeMastoNotification(notification, mastodonOrigin);
      } catch (error) {
        if (isNotFoundError(error)) {
          return null;
        }
        throw error;
      }
    },

    async publish(
      request: MastodonPublicationRequest,
    ): Promise<MastodonPublicationResult> {
      const status = await rest.v1.statuses.create(
        {
          status: request.status,
          visibility: request.visibility,
          inReplyToId: request.inReplyToStatusId,
        },
        {
          requestInit: {
            headers: { "Idempotency-Key": request.idempotencyKey },
          },
        },
      );
      return { statusId: status.id };
    },

    async connectNotifications(): Promise<NotificationConnection> {
      const instance = await rest.v2.instance.fetch();
      const client = createStreamingAPIClient({
        streamingApiUrl: instance.configuration.urls.streaming,
        accessToken: config.accessToken,
        retry: false,
        useInsecureAccessToken: false,
      });
      const subscription = client.user.notification.subscribe();

      return {
        notifications: {
          async *[Symbol.asyncIterator]() {
            for await (const event of subscription) {
              if (event.event === "notification") {
                yield normalizeMastoNotification(event.payload, mastodonOrigin);
              }
            }
          },
        },
        close() {
          subscription.unsubscribe();
          client.close();
        },
      };
    },
  };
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
          uri: notification.status.uri,
          url: notification.status.url,
          visibility: notification.status.visibility,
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
  return {
    id: account.id,
    username: account.username,
    acct: account.acct,
    display_name: account.displayName,
    url: account.url,
  };
}

function normalizeOrigin(origin: string): string {
  return new URL(origin).origin;
}

function isNotFoundError(error: unknown): boolean {
  return classifyMastodonError(error) === MASTODON_ERROR_CODES.notFound;
}
