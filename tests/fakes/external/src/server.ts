import { createServer, type IncomingMessage, type Server } from "node:http";
import type { Duplex } from "node:stream";
import type { Express } from "express";

export type UpgradeHandler = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
) => boolean;

export interface ExternalFakeServerOptions {
  app: Express;
  upgradeHandlers?: readonly UpgradeHandler[];
}

export function createExternalFakeServer({
  app,
  upgradeHandlers = [],
}: ExternalFakeServerOptions): Server {
  const server = createServer(app);

  if (upgradeHandlers.length > 0) {
    server.on("upgrade", (request, socket, head) => {
      const handled = upgradeHandlers.some((handler) =>
        handler(request, socket, head),
      );

      if (!handled) {
        socket.destroy();
      }
    });
  }

  return server;
}
