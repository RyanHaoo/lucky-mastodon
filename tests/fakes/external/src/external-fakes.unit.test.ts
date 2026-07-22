import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createExternalFakeApp } from "./app.js";
import { parseExternalFakeConfig } from "./config.js";
import { createHealthRouter } from "./health/router.js";
import { createMastodonRouter } from "./mastodon/router.js";
import { MastodonScenarioStore } from "./mastodon/scenario-store.js";
import { createRandomnessRouter } from "./randomness/router.js";
import { RandomnessScenarioStore } from "./randomness/scenario-store.js";
import { createExternalFakeServer } from "./server.js";

const runningServers = new Set<Server>();

async function listen(server: Server): Promise<string> {
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  runningServers.add(server);
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}`;
}

async function close(server: Server): Promise<void> {
  if (!server.listening) {
    return;
  }

  await new Promise<void>((resolve, reject) => {
    server.close((error) => (error ? reject(error) : resolve()));
  });
}

afterEach(async () => {
  await Promise.all([...runningServers].map(close));
  runningServers.clear();
});

describe("external fake configuration", () => {
  it("uses the container defaults", () => {
    expect(parseExternalFakeConfig({})).toEqual({
      host: "0.0.0.0",
      port: 4000,
      otherMastodonOrigin: "https://other.example",
    });
  });

  it("accepts an explicit host and ephemeral port", () => {
    expect(
      parseExternalFakeConfig({
        EXTERNAL_FAKE_HOST: "127.0.0.1",
        EXTERNAL_FAKE_PORT: "0",
      }),
    ).toEqual({
      host: "127.0.0.1",
      port: 0,
      otherMastodonOrigin: "https://other.example",
    });
  });

  it.each(["-1", "1.5", "4000x", "65536"])(
    "rejects invalid port %s",
    (port) => {
      expect(() =>
        parseExternalFakeConfig({ EXTERNAL_FAKE_PORT: port }),
      ).toThrow("EXTERNAL_FAKE_PORT must be an integer from 0 through 65535.");
    },
  );
});

describe("external fake HTTP server", () => {
  it("serves liveness and deterministic fallback responses", async () => {
    const app = createExternalFakeApp({ routers: [createHealthRouter()] });
    const server = createExternalFakeServer({ app });
    const baseUrl = await listen(server);

    const healthResponse = await fetch(`${baseUrl}/health/live`);
    expect(healthResponse.status).toBe(200);
    expect(healthResponse.headers.get("content-type")).toContain(
      "application/json",
    );
    await expect(healthResponse.json()).resolves.toEqual({
      service: "external-fakes",
      status: "ok",
    });

    const missingResponse = await fetch(`${baseUrl}/missing`);
    expect(missingResponse.status).toBe(404);
    await expect(missingResponse.json()).resolves.toEqual({
      error: "not_found",
    });
  });

  it("keeps Mastodon and randomness scenarios deterministic and isolated", async () => {
    const mastodonStore = new MastodonScenarioStore();
    const randomnessStore = new RandomnessScenarioStore();
    const app = createExternalFakeApp({
      routers: [
        createMastodonRouter(mastodonStore),
        createRandomnessRouter(randomnessStore),
      ],
    });
    const server = createExternalFakeServer({ app });
    const baseUrl = await listen(server);

    const updateResponse = await fetch(`${baseUrl}/mastodon/__test/scenario`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        scenario: "supported-unlisted",
        organizerOrigin: "configured",
      }),
    });
    expect(updateResponse.status).toBe(200);
    await expect(updateResponse.json()).resolves.toMatchObject({
      scenario: "supported-unlisted",
      organizerOrigin: "configured",
      publications: [],
    });

    const randomnessResponse = await fetch(
      `${baseUrl}/randomness/__test/state`,
    );
    await expect(randomnessResponse.json()).resolves.toEqual({
      scenario: "available",
      requests: [],
    });
  });
});
