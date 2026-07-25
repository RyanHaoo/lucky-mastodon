import {
  classifyInstanceError,
  classifyMastodonError,
  INSTANCE_FAILURE_CODES,
  InstanceOperationError,
  MASTODON_ERROR_CODES,
  type MastodonMentionNotificationDto,
  type MastodonPublicationRequest,
  type NormalizedMastodonAccount,
  type NormalizedMastodonMentionNotification,
  normalizeMastodonAccount,
  normalizeMastodonMentionNotification,
  normalizeMastodonPublicationResult,
} from "@lucky-mastodon/mastodon";
import { convert } from "html-to-text";
import { createRestAPIClient, type mastodon } from "masto";
import WebSocket, { type RawData } from "ws";
import type { MastodonPublicationResult } from "../tasks/public-giveaway-creation.js";
import type { NotificationConnection } from "./notification-supervisor.js";

interface MastoWorkerAdapterConfig {
  readonly mastodonApiOrigin?: string;
  readonly mastodonOrigin: string;
  readonly accessToken: string;
  readonly createWebSocket?: (
    url: string,
    protocols: readonly string[],
  ) => WorkerWebSocket;
}

interface WorkerWebSocket {
  on(event: "message", listener: (data: RawData) => void): this;
  on(event: "error", listener: (error: Error) => void): this;
  once(event: "open" | "close", listener: () => void): this;
  off(event: "message", listener: (data: RawData) => void): this;
  off(event: "error", listener: (error: Error) => void): this;
  off(event: "open" | "close", listener: () => void): this;
  send(data: string): void;
  close(): void;
}

export interface MastoWorkerAdapter {
  getBotAccount(signal?: AbortSignal): Promise<NormalizedMastodonAccount>;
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
    async getBotAccount(
      signal?: AbortSignal,
    ): Promise<NormalizedMastodonAccount> {
      return classifyOperation(
        async () => {
          const account = signal
            ? await rest.v1.accounts.verifyCredentials(undefined, {
                requestInit: { signal },
              })
            : await rest.v1.accounts.verifyCredentials();
          return normalizeMastodonAccount(
            toAccountDto(account),
            mastodonOrigin,
            new URL(mastodonOrigin).hostname,
          );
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
          return await openNotificationConnection({
            accessToken: config.accessToken,
            createWebSocket:
              config.createWebSocket ??
              ((url, protocols) => new WebSocket(url, [...protocols])),
            mastodonOrigin,
            signal,
            streamingApiUrl: instance.configuration.urls.streaming,
          });
        },
        "read",
        false,
      );
    },
  };
}

async function openNotificationConnection(input: {
  readonly accessToken: string;
  readonly createWebSocket: (
    url: string,
    protocols: readonly string[],
  ) => WorkerWebSocket;
  readonly mastodonOrigin: string;
  readonly signal?: AbortSignal;
  readonly streamingApiUrl: string;
}): Promise<NotificationConnection> {
  const streamingUrl = new URL("/api/v1/streaming", input.streamingApiUrl);
  const socket = input.createWebSocket(streamingUrl.href, [input.accessToken]);
  await waitForWebSocketOpen(socket, input.signal);

  const notifications: NormalizedMastodonMentionNotification[] = [];
  let wake: (() => void) | undefined;
  let ended = false;
  let failure: unknown;
  let closed = false;
  const finish = (error?: unknown) => {
    if (ended) return;
    ended = true;
    failure = error;
    wake?.();
    wake = undefined;
  };
  const onMessage = (data: RawData) => {
    try {
      const envelope = parseStreamingEnvelope(data);
      if (envelope.event !== "notification") return;
      const notification = normalizeMastodonMentionNotification(
        envelope.payload,
        input.mastodonOrigin,
      );
      if (notification.notificationType === "mention") {
        notifications.push(notification);
        wake?.();
        wake = undefined;
      }
    } catch (error) {
      finish(error);
    }
  };
  const onError = (error: Error) => finish(error);
  const onClose = () =>
    finish(
      new InstanceOperationError({
        classification: "recoverable_definite",
        code: INSTANCE_FAILURE_CODES.connection,
      }),
    );
  const close = () => {
    if (closed) return;
    closed = true;
    input.signal?.removeEventListener("abort", close);
    socket.off("message", onMessage);
    socket.off("error", onError);
    socket.off("close", onClose);
    socket.close();
    finish();
  };
  socket.on("message", onMessage);
  socket.on("error", onError);
  socket.once("close", onClose);
  input.signal?.addEventListener("abort", close, { once: true });
  socket.send(
    JSON.stringify({ type: "subscribe", stream: "user:notification" }),
  );

  return {
    notifications: {
      async *[Symbol.asyncIterator]() {
        try {
          while (!ended || notifications.length > 0) {
            const notification = notifications.shift();
            if (notification) {
              yield notification;
              continue;
            }
            await new Promise<void>((resolve) => {
              wake = resolve;
            });
          }
          if (failure) {
            throw toInstanceOperationError(failure, "read", false);
          }
        } finally {
          close();
        }
      },
    },
    close,
  };
}

function waitForWebSocketOpen(
  socket: WorkerWebSocket,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const onOpen = () => finish(resolve);
    const onClose = () =>
      finish(() => reject(new Error("notification_stream_closed")));
    const onError = (error: Error) => finish(() => reject(error));
    const onAbort = () =>
      finish(() => reject(new DOMException("Aborted", "AbortError")));
    const finish = (complete: () => void) => {
      socket.off("open", onOpen);
      socket.off("close", onClose);
      socket.off("error", onError);
      signal?.removeEventListener("abort", onAbort);
      complete();
    };
    socket.once("open", onOpen);
    socket.once("close", onClose);
    socket.on("error", onError);
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
  });
}

function parseStreamingEnvelope(data: RawData): {
  readonly event: string;
  readonly payload: MastodonMentionNotificationDto;
} {
  const envelope: unknown = JSON.parse(data.toString());
  if (
    typeof envelope !== "object" ||
    envelope === null ||
    !("event" in envelope) ||
    typeof envelope.event !== "string" ||
    !("payload" in envelope)
  ) {
    throw new Error("notification_stream_payload_invalid");
  }
  const payload =
    typeof envelope.payload === "string"
      ? (JSON.parse(envelope.payload) as unknown)
      : envelope.payload;
  return {
    event: envelope.event,
    payload: payload as MastodonMentionNotificationDto,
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
