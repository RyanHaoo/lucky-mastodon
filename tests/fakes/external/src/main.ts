import type { AddressInfo } from "node:net";
import { createExternalFakeApp } from "./app.js";
import { parseExternalFakeConfig } from "./config.js";
import { createHealthRouter } from "./health/router.js";
import { createExternalFakeServer } from "./server.js";

const config = parseExternalFakeConfig(process.env);

// This is only the composition entry point. Future external protocol routers
// and WebSocket upgrade handlers must be implemented in independently owned
// modules and imported here instead of accumulating endpoint logic in main.ts.
const app = createExternalFakeApp({ routers: [createHealthRouter()] });
const server = createExternalFakeServer({ app, upgradeHandlers: [] });

server.listen(config.port, config.host, () => {
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Could not determine the external fake listening address.");
  }

  console.info(
    JSON.stringify({ event: "ready", port: (address as AddressInfo).port }),
  );
});

let shuttingDown = false;
function shutdown(signal: NodeJS.Signals): void {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;
  console.info(JSON.stringify({ event: "shutdown", signal }));
  server.close((error) => {
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
