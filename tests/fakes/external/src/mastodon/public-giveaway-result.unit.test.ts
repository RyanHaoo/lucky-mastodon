import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createExternalFakeApp } from "../app.js";
import type { MastodonEngagementScenarioName } from "../contracts.js";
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
  engagementScenario: MastodonEngagementScenarioName = "favorite",
): Promise<void> {
  const response = await fetch(`${baseUrl}/mastodon/__test/scenario`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ scenario, organizerOrigin, engagementScenario }),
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
  it("exposes the configured Bot canonical actor URI over credential verification", async () => {
    const baseUrl = await startFake();
    const response = await fetch(
      `${baseUrl}/api/v1/accounts/verify_credentials`,
      {
        headers: { authorization: `Bearer ${mastodonFakeTokens.bot}` },
      },
    );

    await expect(response.json()).resolves.toMatchObject({
      acct: "lucky_bot@configured.test",
      uri: "https://configured.test/users/lucky_bot",
    });
  });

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

  it("serves paginated boosts with deterministic cross-source overlap", async () => {
    const baseUrl = await startFake();
    await selectScenario(
      baseUrl,
      "candidate-requires-randomness",
      "configured",
      "all-overlap",
    );
    const headers = {
      authorization: `Bearer ${mastodonFakeTokens.organizer}`,
    };

    const favorites = await collectFavorites(baseUrl);
    const boostResponse = await fetch(
      `${baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}/reblogged_by`,
      { headers },
    );
    const boosts = (await boostResponse.json()) as MastodonAccountFixture[];
    const blocksResponse = await fetch(`${baseUrl}/api/v1/blocks`, { headers });
    const blocks = (await blocksResponse.json()) as MastodonAccountFixture[];

    expect(boostResponse.headers.get("link")).toContain("boost-page-2");
    expect(favorites[0]?.id).toBe(boosts[0]?.id);
    expect(favorites.map((account) => account.id)).toEqual(
      expect.arrayContaining([
        mastodonFakeIds.organizerAccount,
        mastodonFakeIds.botAccount,
        blocks[0]?.id,
      ]),
    );
  });

  it("models reply filtering inputs and one pending async refresh without leaking content through state", async () => {
    const baseUrl = await startFake();
    await selectScenario(
      baseUrl,
      "supported-public",
      "configured",
      "reply-refresh",
    );
    const url = `${baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}/context`;
    const headers = {
      authorization: `Bearer ${mastodonFakeTokens.organizer}`,
    };

    const firstResponse = await fetch(url, { headers });
    const first = (await firstResponse.json()) as {
      descendants: Array<{
        account: MastodonAccountFixture;
        in_reply_to_id: string | null;
        visibility: string;
      }>;
    };
    expect(firstResponse.headers.get("mastodon-async-refresh")).toContain(
      'id="fixture-refresh"',
    );
    expect(first.descendants).toHaveLength(6);
    expect(first.descendants.map((reply) => reply.visibility)).toEqual([
      "public",
      "unlisted",
      "public",
      "private",
      "direct",
      "public",
    ]);
    expect(first.descendants[2]?.in_reply_to_id).toBe("reply-0");
    expect(first.descendants[0]?.account.id).toBe(
      first.descendants[5]?.account.id,
    );

    const secondResponse = await fetch(url, { headers });
    expect(secondResponse.headers.get("mastodon-async-refresh")).toBeNull();

    const stateResponse = await fetch(`${baseUrl}/mastodon/__test/state`);
    const stateText = await stateResponse.text();
    expect(JSON.parse(stateText)).toMatchObject({
      engagementScenario: "reply-refresh",
      replyContextReads: 2,
      replyRefreshPending: false,
    });
    expect(stateText).not.toContain("private-reply-fixture");
  });

  it("provides exact 4,095 and 4,096 favorite boundaries", async () => {
    const baseUrl = await startFake();

    await selectScenario(
      baseUrl,
      "supported-public",
      "configured",
      "limit-4095",
    );
    await expect(collectFavorites(baseUrl)).resolves.toHaveLength(4_095);

    await selectScenario(
      baseUrl,
      "supported-public",
      "configured",
      "limit-4096",
    );
    await expect(collectFavorites(baseUrl)).resolves.toHaveLength(4_096);
  });
});
