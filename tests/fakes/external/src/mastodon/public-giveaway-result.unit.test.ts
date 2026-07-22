import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createExternalFakeApp } from "../app.js";
import { createExternalFakeServer } from "../server.js";
import { createMastodonRouter } from "./router.js";
import {
  type MastodonAccountFixture,
  type MastodonScenarioName,
  MastodonScenarioStore,
  mastodonFakeIds,
  mastodonFakeTokens,
} from "./scenario-store.js";

const runningServers = new Set<Server>();

async function startFake(otherMastodonOrigin?: string): Promise<string> {
  const store = new MastodonScenarioStore(otherMastodonOrigin);
  const app = createExternalFakeApp({
    routers: [createMastodonRouter(store, { otherMastodonOrigin })],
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
  return `http://127.0.0.1:${address.port}`;
}

async function selectScenario(
  baseUrl: string,
  scenario: MastodonScenarioName,
  organizerOrigin: "configured" | "other" = "configured",
): Promise<void> {
  const response = await fetch(`${baseUrl}/mastodon/__test/scenario`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scenario, organizerOrigin }),
  });
  expect(response.status).toBe(200);
}

async function collectFavorites(
  baseUrl: string,
): Promise<MastodonAccountFixture[]> {
  const accounts: MastodonAccountFixture[] = [];
  let pageUrl: string | undefined =
    `${baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}/favourited_by`;

  while (pageUrl) {
    const response = await fetch(pageUrl, {
      headers: { authorization: `Bearer ${mastodonFakeTokens.organizer}` },
    });
    expect(response.status).toBe(200);
    accounts.push(...((await response.json()) as MastodonAccountFixture[]));
    pageUrl = response.headers.get("link")?.match(/<([^>]+)>; rel="next"/)?.[1];
  }

  return accounts;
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

describe("deterministic Mastodon result fake", () => {
  it("serves origin-bound status, favorites, blocks, and idempotent revocation", async () => {
    const otherOrigin = "https://organizer.other.test";
    const baseUrl = await startFake(otherOrigin);
    await selectScenario(baseUrl, "supported-public", "other");
    const headers = {
      authorization: `Bearer ${mastodonFakeTokens.organizer}`,
      "x-lucky-mastodon-test-origin": otherOrigin,
    };

    const statusResponse = await fetch(
      `${baseUrl}/api/v1/statuses/${mastodonFakeIds.remoteTargetStatus}`,
      { headers },
    );
    await expect(statusResponse.json()).resolves.toMatchObject({
      id: mastodonFakeIds.remoteTargetStatus,
      uri: `${otherOrigin}/users/organizer/statuses/${mastodonFakeIds.targetStatus}`,
      account: { uri: `${otherOrigin}/users/organizer` },
    });
    const favoritesResponse = await fetch(
      `${baseUrl}/api/v1/statuses/${mastodonFakeIds.remoteTargetStatus}/favourited_by`,
      { headers },
    );
    const favorites =
      (await favoritesResponse.json()) as MastodonAccountFixture[];
    expect(favorites[0]?.uri).toBe(`${otherOrigin}/users/participant_one`);
    const blocksResponse = await fetch(`${baseUrl}/api/v1/blocks`, {
      headers,
    });
    expect(blocksResponse.status).toBe(200);

    for (let attempt = 0; attempt < 2; attempt += 1) {
      const revokeResponse = await fetch(`${baseUrl}/oauth/revoke`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ token: mastodonFakeTokens.organizer }),
      });
      expect(revokeResponse.status).toBe(200);
    }
  });

  it.each([
    ["candidate-zero", 0],
    ["candidate-within-winner-count", 2],
    ["candidate-requires-randomness", 3],
  ] as const)(
    "produces %s candidate data after deduplication and block exclusion",
    async (scenario, expectedCandidateCount) => {
      const baseUrl = await startFake();
      await selectScenario(baseUrl, scenario);

      const favorites = await collectFavorites(baseUrl);
      const blocksResponse = await fetch(`${baseUrl}/api/v1/blocks`, {
        headers: {
          authorization: `Bearer ${mastodonFakeTokens.organizer}`,
        },
      });
      expect(blocksResponse.status).toBe(200);
      const blocks = (await blocksResponse.json()) as MastodonAccountFixture[];
      const blockedIds = new Set(blocks.map((account) => account.id));
      const candidates = new Map(
        favorites
          .filter((account) => !blockedIds.has(account.id))
          .map((account) => [account.id, account]),
      );

      expect(candidates.size).toBe(expectedCandidateCount);
      if (scenario === "candidate-requires-randomness") {
        expect(favorites.map((account) => account.id)).toEqual([
          "2100",
          "2101",
          "2101",
          "2102",
          "2103",
        ]);
        expect(blocks.map((account) => account.id)).toEqual(["2101"]);
      }
    },
  );

  it("fails publication without disabling successful reads", async () => {
    const baseUrl = await startFake();
    await selectScenario(baseUrl, "publication-failure");

    const statusResponse = await fetch(
      `${baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}`,
    );
    const publicationResponse = await fetch(`${baseUrl}/api/v1/statuses`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${mastodonFakeTokens.bot}`,
        "content-type": "application/x-www-form-urlencoded",
        "idempotency-key": "result-publication:event-1",
      },
      body: new URLSearchParams({
        status: "Giveaway result",
        visibility: "public",
      }),
    });

    expect(statusResponse.status).toBe(200);
    expect(publicationResponse.status).toBe(503);
    const stateResponse = await fetch(`${baseUrl}/mastodon/__test/state`);
    await expect(stateResponse.json()).resolves.toMatchObject({
      publicationAttempts: 1,
      publications: [],
    });
  });

  it("isolates a representative post-creation favorite collection failure", async () => {
    const baseUrl = await startFake();
    await selectScenario(baseUrl, "favorite-collection-failure");

    const statusResponse = await fetch(
      `${baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}`,
    );
    const favoritesResponse = await fetch(
      `${baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}/favourited_by`,
      { headers: { authorization: `Bearer ${mastodonFakeTokens.organizer}` } },
    );
    const blocksResponse = await fetch(`${baseUrl}/api/v1/blocks`, {
      headers: {
        authorization: `Bearer ${mastodonFakeTokens.organizer}`,
      },
    });

    expect(statusResponse.status).toBe(200);
    expect(favoritesResponse.status).toBe(503);
    expect(blocksResponse.status).toBe(200);
  });
});
