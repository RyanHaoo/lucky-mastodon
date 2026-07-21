import type { AddressInfo } from "node:net";
import { createExternalFakeApp } from "./app.js";
import { parseExternalFakeConfig } from "./config.js";
import { createHealthRouter } from "./health/router.js";
import { createMastodonRouter } from "./mastodon/router.js";
import { MastodonScenarioStore } from "./mastodon/scenario-store.js";
import { createMastodonStreamingServer } from "./mastodon/streaming.js";
import { createModelRouter } from "./model/router.js";
import { ModelScenarioStore } from "./model/scenario-store.js";
import { createRandomnessRouter } from "./randomness/router.js";
import { RandomnessScenarioStore } from "./randomness/scenario-store.js";
import { createExternalFakeServer } from "./server.js";

const config = parseExternalFakeConfig(process.env);

const mastodonStore = new MastodonScenarioStore(config.remoteMastodonOrigin);
const modelStore = new ModelScenarioStore();
const randomnessStore = new RandomnessScenarioStore();
const app = createExternalFakeApp({
  routers: [
    createHealthRouter(),
    createMastodonRouter(mastodonStore, {
      remoteMastodonOrigin: config.remoteMastodonOrigin,
    }),
    createModelRouter(modelStore),
    createRandomnessRouter(randomnessStore),
  ],
});
const mastodonStreaming = createMastodonStreamingServer(mastodonStore);
const server = createExternalFakeServer({
  app,
  upgradeHandlers: [mastodonStreaming.handleUpgrade],
});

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
  mastodonStreaming.close();
  server.close((error) => {
    if (error) {
      console.error(error);
      process.exitCode = 1;
    }
  });
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
