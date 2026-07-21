import {
  classifyMastodonError,
  MASTODON_ERROR_CODES,
  type MastodonAccountDto,
  type MastodonMentionNotificationDto,
  type MastodonPublicationRequest,
  type NormalizedMastodonMentionNotification,
  normalizeMastodonAccountPage,
  normalizeMastodonMentionNotification,
  normalizeMastodonPublicationResult,
  normalizeTargetStatusReadResult,
} from "@lucky-mastodon/mastodon";
import {
  createRestAPIClient,
  createStreamingAPIClient,
  type mastodon,
} from "masto";
import type { MastodonPublicationResult } from "../tasks/public-giveaway-creation.js";
import type { PublicGiveawayMastodonReader } from "../tasks/public-giveaway-result.js";
import type { NotificationConnection } from "./notification-supervisor.js";

interface MastoWorkerAdapterConfig {
  readonly mastodonApiOrigin?: string;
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
  createEventReader(accessToken: string): PublicGiveawayMastodonReader;
  connectNotifications(): Promise<NotificationConnection>;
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
      return normalizeMastodonPublicationResult(
        {
          id: status.id,
          uri: status.uri,
          url: status.url,
          visibility: status.visibility,
        },
        request,
      );
    },

    createEventReader(accessToken: string): PublicGiveawayMastodonReader {
      const organizerRest = createRestAPIClient({
        url: mastodonApiOrigin,
        accessToken,
      });
      return {
        async readTargetStatus(request) {
          const status = await organizerRest.v1.statuses
            .$select(request.targetStatusId)
            .fetch();
          return normalizeTargetStatusReadResult(
            toStatusDto(status),
            mastodonOrigin,
          );
        },
        listFavoriteAccounts(request) {
          return fetchAccountPage({
            mastodonApiOrigin,
            mastodonOrigin,
            accessToken,
            pathname: `/api/v1/statuses/${encodeURIComponent(request.targetStatusId)}/favourited_by`,
            cursor: request.cursor,
            limit: request.limit,
          });
        },
        listOrganizerBlocks(request) {
          return fetchAccountPage({
            mastodonApiOrigin,
            mastodonOrigin,
            accessToken,
            pathname: "/api/v1/blocks",
            cursor: request.cursor,
            limit: request.limit,
          });
        },
      };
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

function toStatusDto(status: mastodon.v1.Status) {
  return {
    id: status.id,
    created_at: status.createdAt,
    uri: canonicalUriOrNull(status.uri),
    url: status.url,
    visibility: status.visibility,
    spoiler_text: status.spoilerText,
    content: status.content,
    account: toAccountDto(status.account),
    mentions: status.mentions.map((mention) => ({
      id: mention.id,
      username: mention.username,
      acct: mention.acct,
      url: mention.url,
    })),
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

function normalizeOrigin(origin: string): string {
  return new URL(origin).origin;
}

function canonicalUriOrNull(uri: string): string | null {
  return uri.startsWith("https://") ? uri : null;
}

function isNotFoundError(error: unknown): boolean {
  return classifyMastodonError(error) === MASTODON_ERROR_CODES.notFound;
}

async function fetchAccountPage(input: {
  mastodonApiOrigin: string;
  mastodonOrigin: string;
  accessToken: string;
  pathname: string;
  cursor: string | null;
  limit: number;
}) {
  const url = new URL(input.pathname, input.mastodonApiOrigin);
  url.searchParams.set("limit", String(input.limit));
  if (input.cursor) {
    url.searchParams.set("max_id", input.cursor);
  }
  const response = await fetch(url, {
    headers: { authorization: `Bearer ${input.accessToken}` },
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    throw new Error(`Mastodon account page failed with ${response.status}`);
  }
  const body = await response.json();
  if (!Array.isArray(body)) {
    throw new TypeError("Mastodon account page must be an array");
  }
  return normalizeMastodonAccountPage(
    {
      accounts: body as MastodonAccountDto[],
      nextCursor: readNextCursor(response.headers.get("link")),
    },
    input.mastodonOrigin,
  );
}

function readNextCursor(linkHeader: string | null): string | null {
  if (!linkHeader) {
    return null;
  }
  for (const part of linkHeader.split(",")) {
    const match = /^\s*<([^>]+)>;\s*rel="?next"?\s*$/.exec(part);
    if (!match?.[1]) {
      continue;
    }
    return new URL(match[1]).searchParams.get("max_id");
  }
  return null;
}
