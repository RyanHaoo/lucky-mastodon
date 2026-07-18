import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createExternalFakeApp } from "../app.js";
import { createExternalFakeServer } from "../server.js";
import { createRandomnessRouter } from "./router.js";
import {
  type RandomnessScenarioName,
  RandomnessScenarioStore,
  randomnessFakeRounds,
} from "./scenario-store.js";

const runningServers = new Set<Server>();

async function startFake(): Promise<string> {
  const app = createExternalFakeApp({
    routers: [createRandomnessRouter(new RandomnessScenarioStore())],
  });
  const server = createExternalFakeServer({ app });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  runningServers.add(server);
  const address = server.address() as AddressInfo;
  return `http://127.0.0.1:${address.port}/randomness`;
}

async function selectScenario(
  randomnessOrigin: string,
  scenario: RandomnessScenarioName,
): Promise<void> {
  const response = await fetch(`${randomnessOrigin}/__test/scenario`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scenario }),
  });
  expect(response.status).toBe(200);
}

afterEach(async () => {
  await Promise.all(
    [...runningServers].map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
        }),
    ),
  );
  runningServers.clear();
});

describe("drand-compatible public randomness fake", () => {
  it("exposes deterministic chain information and locks the next round", async () => {
    const origin = await startFake();
    const infoResponse = await fetch(`${origin}/info`);
    const latestResponse = await fetch(`${origin}/public/latest`);
    const info = (await infoResponse.json()) as {
      period: number;
      genesis_time: number;
      schemeID: string;
      metadata: { beaconID: string };
    };
    const latest = (await latestResponse.json()) as { round: number };
    const lockedRound = latest.round + 1;

    expect(infoResponse.status).toBe(200);
    expect(info).toMatchObject({
      period: 3,
      genesis_time: 1_692_803_367,
      schemeID: "bls-unchained-g1-rfc9380",
      metadata: { beaconID: "quicknet" },
    });
    expect(lockedRound).toBe(randomnessFakeRounds.lockedFuture);
  });

  it("retrieves the exact locked future round with a drand-shaped value", async () => {
    const origin = await startFake();
    const response = await fetch(
      `${origin}/public/${randomnessFakeRounds.lockedFuture}`,
    );
    const beacon = (await response.json()) as {
      round: number;
      randomness: string;
      signature: string;
      previous_signature: string;
    };

    expect(response.status).toBe(200);
    expect(beacon).toEqual({
      round: randomnessFakeRounds.lockedFuture,
      randomness: expect.stringMatching(/^[0-9a-f]{64}$/),
      signature: expect.stringMatching(/^[0-9a-f]{192}$/),
      previous_signature: expect.stringMatching(/^[0-9a-f]{192}$/),
    });
  });

  it("allows temporary failure and later retrieval without changing the lock", async () => {
    const origin = await startFake();
    const lockedRound = randomnessFakeRounds.lockedFuture;
    await selectScenario(origin, "unavailable");

    const failedResponse = await fetch(`${origin}/public/${lockedRound}`);
    expect(failedResponse.status).toBe(503);

    await selectScenario(origin, "available");
    const recoveredResponse = await fetch(`${origin}/public/${lockedRound}`);
    const recovered = (await recoveredResponse.json()) as { round: number };
    expect(recoveredResponse.status).toBe(200);
    expect(recovered.round).toBe(lockedRound);

    const stateResponse = await fetch(`${origin}/__test/state`);
    await expect(stateResponse.json()).resolves.toEqual({
      scenario: "available",
      requests: [{ path: `/public/${lockedRound}`, round: lockedRound }],
    });
  });

  it("rejects invalid or unknown rounds deterministically", async () => {
    const origin = await startFake();
    const invalidResponse = await fetch(`${origin}/public/not-a-round`);
    const unknownResponse = await fetch(`${origin}/public/999`);

    expect(invalidResponse.status).toBe(400);
    expect(unknownResponse.status).toBe(404);
  });
});
