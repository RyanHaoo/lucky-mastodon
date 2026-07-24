import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import WebSocket, { type RawData, WebSocketServer } from "ws";
import type { UpgradeHandler } from "../server.js";
import type { MastodonScenarioStore } from "./scenario-store.js";

const NOTIFICATION_STREAM = "user:notification";

interface StreamConnection {
  origin: string;
  subscribed: boolean;
}

export interface MastodonStreamingServer {
  handleUpgrade: UpgradeHandler;
  close(): void;
}

function getRequestOrigin(request: IncomingMessage): string {
  const configuredOrigin = process.env.EXTERNAL_FAKE_ORIGIN;
  if (configuredOrigin) {
    return new URL(configuredOrigin).origin;
  }

  const forwardedProtocol = request.headers["x-forwarded-proto"];
  const protocol = Array.isArray(forwardedProtocol)
    ? forwardedProtocol[0]
    : (forwardedProtocol ?? "http");
  return `${protocol}://${request.headers.host ?? "mastodon.test"}`;
}

function getToken(request: IncomingMessage, url: URL): string | undefined {
  const authorization = request.headers.authorization;
  const bearer = /^Bearer\s+(.+)$/i.exec(authorization ?? "")?.[1];
  const protocolHeader = request.headers["sec-websocket-protocol"];
  const protocol = Array.isArray(protocolHeader)
    ? protocolHeader[0]
    : protocolHeader?.split(",", 1)[0]?.trim();
  return (
    bearer ?? protocol ?? url.searchParams.get("access_token") ?? undefined
  );
}

function isStreamingPath(pathname: string): boolean {
  return [
    "/api/v1/streaming",
    "/api/v1/streaming/user",
    "/api/v1/streaming/user/notification",
  ].includes(pathname.replace(/\/$/, ""));
}

function startsSubscribed(url: URL): boolean {
  const path = url.pathname.replace(/\/$/, "");
  return (
    path === "/api/v1/streaming/user/notification" ||
    url.searchParams.getAll("stream").includes(NOTIFICATION_STREAM)
  );
}

function parseSubscriptionMessage(
  data: RawData,
): { type: "subscribe" | "unsubscribe"; stream: string } | undefined {
  try {
    const value: unknown = JSON.parse(data.toString());
    if (
      typeof value === "object" &&
      value !== null &&
      "type" in value &&
      (value.type === "subscribe" || value.type === "unsubscribe") &&
      "stream" in value &&
      typeof value.stream === "string"
    ) {
      return { type: value.type, stream: value.stream };
    }
  } catch {
    return undefined;
  }

  return undefined;
}

export function createMastodonStreamingServer(
  store: MastodonScenarioStore,
): MastodonStreamingServer {
  const webSocketServer = new WebSocketServer({ noServer: true });
  const connections = new Map<WebSocket, StreamConnection>();

  const unsubscribe = store.subscribeToNotifications(() => {
    let recipients = 0;
    for (const [socket, connection] of connections) {
      if (!connection.subscribed || socket.readyState !== WebSocket.OPEN) {
        continue;
      }

      socket.send(
        JSON.stringify({
          stream: [NOTIFICATION_STREAM],
          event: "notification",
          payload: JSON.stringify(store.getNotification(connection.origin)),
        }),
      );
      recipients += 1;
    }
    return recipients;
  });
  const unsubscribeFaults = store.subscribeToFaults((fault) => {
    if (
      fault.phase !== "stream_active" ||
      (fault.kind !== "disconnect" && fault.kind !== "connection_reset")
    ) {
      return;
    }
    for (const [socket, connection] of connections) {
      if (store.originKind(connection.origin) === fault.origin) {
        socket.terminate();
      }
    }
  });

  webSocketServer.on("connection", (socket, request) => {
    const url = new URL(request.url ?? "/", getRequestOrigin(request));
    connections.set(socket, {
      origin: getRequestOrigin(request),
      subscribed: startsSubscribed(url),
    });

    socket.on("message", (data) => {
      const message = parseSubscriptionMessage(data);
      const connection = connections.get(socket);
      if (!message || !connection || message.stream !== NOTIFICATION_STREAM) {
        return;
      }

      connection.subscribed = message.type === "subscribe";
    });
    socket.once("close", () => connections.delete(socket));
  });

  const handleUpgrade = (
    request: IncomingMessage,
    socket: Duplex,
    head: Buffer,
  ): boolean => {
    const origin = getRequestOrigin(request);
    const url = new URL(request.url ?? "/", origin);
    if (!isStreamingPath(url.pathname)) {
      return false;
    }

    if (!store.isBotToken(getToken(request, url))) {
      socket.write(
        "HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
      );
      socket.destroy();
      return true;
    }
    const fault = store.consumeFault(
      store.originKind(origin),
      "stream_connect",
    );
    if (fault) {
      if (
        fault.kind === "maintenance" ||
        fault.kind === "rate_limit" ||
        fault.kind === "permanent_rejection"
      ) {
        const status =
          fault.kind === "rate_limit"
            ? "429 Too Many Requests"
            : fault.kind === "permanent_rejection"
              ? "403 Forbidden"
              : "503 Service Unavailable";
        socket.write(
          `HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`,
        );
      }
      socket.destroy();
      return true;
    }

    webSocketServer.handleUpgrade(request, socket, head, (webSocket) => {
      webSocketServer.emit("connection", webSocket, request);
    });
    return true;
  };

  return {
    handleUpgrade,
    close(): void {
      unsubscribe();
      unsubscribeFaults();
      for (const socket of connections.keys()) {
        socket.terminate();
      }
      connections.clear();
      webSocketServer.close();
    },
  };
}
