import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import WebSocket from "ws";
import { createExternalFakeApp } from "../app.js";
import type { MastodonFaultConfiguration } from "../contracts.js";
import { createExternalFakeServer } from "../server.js";
import { createMastodonRouter } from "./router.js";
import {
  MastodonScenarioStore,
  mastodonFakeIds,
  mastodonFakeTokens,
} from "./scenario-store.js";
import { createMastodonStreamingServer } from "./streaming.js";

const otherOrigin = "https://organizer.other.test";
const running: {
  server: Server;
  closeStreaming: () => void;
}[] = [];

async function startFake() {
  const store = new MastodonScenarioStore(otherOrigin);
  const app = createExternalFakeApp({
    routers: [
      createMastodonRouter(store, { otherMastodonOrigin: otherOrigin }),
    ],
  });
  const streaming = createMastodonStreamingServer(store);
  const server = createExternalFakeServer({
    app,
    upgradeHandlers: [streaming.handleUpgrade],
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  running.push({ server, closeStreaming: streaming.close });
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    store,
  };
}

async function configureFault(
  baseUrl: string,
  fault: MastodonFaultConfiguration,
) {
  const response = await fetch(`${baseUrl}/mastodon/__test/fault`, {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(fault),
  });
  expect(response.status).toBe(200);
  return response;
}

async function postStatus(baseUrl: string, idempotencyKey: string) {
  return fetch(`${baseUrl}/api/v1/statuses`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${mastodonFakeTokens.bot}`,
      "content-type": "application/x-www-form-urlencoded",
      "idempotency-key": idempotencyKey,
    },
    body: new URLSearchParams({
      status: "Giveaway result",
      visibility: "public",
    }),
  });
}

async function openNotificationStream(baseUrl: string): Promise<WebSocket> {
  const url = new URL("/api/v1/streaming/user/notification", baseUrl);
  url.protocol = "ws:";
  const socket = new WebSocket(url, {
    headers: {
      authorization: `Bearer ${mastodonFakeTokens.bot}`,
    },
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  return socket;
}

afterEach(async () => {
  await Promise.all(
    running.splice(0).map(async ({ server, closeStreaming }) => {
      closeStreaming();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }),
  );
});

describe("Mastodon instance outage controls", () => {
  it.each([
    ["timeout", 504],
    ["maintenance", 503],
    ["rate_limit", 429],
    ["permanent_rejection", 403],
  ] as const)(
    "applies %s to one origin and one REST phase",
    async (kind, expectedStatus) => {
      const { baseUrl } = await startFake();
      await configureFault(baseUrl, {
        origin: "other",
        phase: "target_read",
        kind,
        remaining: 1,
        delayMs: kind === "timeout" ? 1 : undefined,
        retryAfterSeconds: kind === "rate_limit" ? 15 : undefined,
      });
      const path = `/api/v1/statuses/${mastodonFakeIds.targetStatus}`;

      const configured = await fetch(`${baseUrl}${path}`);
      expect(configured.status).toBe(200);
      const affected = await fetch(`${baseUrl}${path}`, {
        headers: { "x-lucky-mastodon-test-origin": otherOrigin },
      });
      expect(affected.status).toBe(expectedStatus);
    },
  );

  it("resets one request and then recovers deterministically", async () => {
    const { baseUrl } = await startFake();
    await configureFault(baseUrl, {
      origin: "configured",
      phase: "notification_list",
      kind: "connection_reset",
      remaining: 1,
    });
    const input = `${baseUrl}/api/v1/notifications`;
    const headers = {
      authorization: `Bearer ${mastodonFakeTokens.bot}`,
    };

    await expect(fetch(input, { headers })).rejects.toThrow();
    await expect(fetch(input, { headers })).resolves.toMatchObject({
      status: 200,
    });
  });

  it("records accepted-then-lost publication once and supports reconciliation", async () => {
    const { baseUrl, store } = await startFake();
    await configureFault(baseUrl, {
      origin: "configured",
      phase: "publication",
      kind: "accepted_then_lost",
      remaining: 1,
    });

    await expect(postStatus(baseUrl, "result:event-1")).rejects.toThrow();
    expect(store.snapshot().publications).toHaveLength(1);
    const reconciled = await fetch(
      `${baseUrl}/api/v1/accounts/${mastodonFakeIds.botAccount}/statuses`,
      {
        headers: {
          authorization: `Bearer ${mastodonFakeTokens.bot}`,
        },
      },
    );
    await expect(reconciled.json()).resolves.toEqual([
      expect.objectContaining({ id: "5000" }),
    ]);

    expect((await postStatus(baseUrl, "result:event-1")).status).toBe(200);
    expect(store.snapshot().publications).toHaveLength(1);
  });

  it("can expire the fake idempotency window explicitly", async () => {
    const { baseUrl, store } = await startFake();
    expect((await postStatus(baseUrl, "result:event-2")).status).toBe(200);
    await configureFault(baseUrl, {
      origin: "configured",
      phase: "publication",
      kind: "idempotency_expired",
      remaining: 1,
    });

    expect((await postStatus(baseUrl, "result:event-2")).status).toBe(200);
    expect(store.snapshot().publications).toHaveLength(2);
  });

  it("interrupts a selected organizer page without affecting another phase", async () => {
    const { baseUrl, store } = await startFake();
    store.setScenario("candidate-requires-randomness", "other");
    await configureFault(baseUrl, {
      origin: "other",
      phase: "favorite_page",
      kind: "partial_page",
      remaining: 1,
      cursor: "favorite-page-2",
    });
    const headers = {
      authorization: `Bearer ${mastodonFakeTokens.organizer}`,
      "x-lucky-mastodon-test-origin": otherOrigin,
    };

    const blocks = await fetch(`${baseUrl}/api/v1/blocks`, { headers });
    expect(blocks.status).toBe(200);
    const favorites = await fetch(
      `${baseUrl}/api/v1/statuses/${mastodonFakeIds.remoteTargetStatus}/favourited_by?max_id=favorite-page-2`,
      { headers },
    );
    await expect(favorites.json()).resolves.toHaveLength(1);
  });

  it.each([
    ["boost_page", "maintenance", "reblogged_by", 503],
    ["reply_context", "permanent_rejection", "context", 403],
  ] as const)(
    "scopes %s %s failures to the selected engagement source",
    async (phase, kind, endpoint, expectedStatus) => {
      const { baseUrl } = await startFake();
      await configureFault(baseUrl, {
        origin: "other",
        phase,
        kind,
        remaining: 1,
      });
      const headers = {
        authorization: `Bearer ${mastodonFakeTokens.organizer}`,
        "x-lucky-mastodon-test-origin": otherOrigin,
      };
      const targetId = mastodonFakeIds.remoteTargetStatus;

      const unaffected = await fetch(
        `${baseUrl}/api/v1/statuses/${targetId}/favourited_by`,
        { headers },
      );
      const affected = await fetch(
        `${baseUrl}/api/v1/statuses/${targetId}/${endpoint}`,
        { headers },
      );

      expect(unaffected.status).toBe(200);
      expect(affected.status).toBe(expectedStatus);
    },
  );

  it("streams a reply response beyond the production 64 MiB guard", async () => {
    const { baseUrl } = await startFake();
    await configureFault(baseUrl, {
      origin: "configured",
      phase: "reply_context",
      kind: "oversized_response",
      remaining: 1,
    });
    const response = await fetch(
      `${baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}/context`,
      {
        headers: {
          authorization: `Bearer ${mastodonFakeTokens.organizer}`,
        },
      },
    );
    expect(response.status).toBe(200);
    if (!response.body) throw new Error("Expected an oversized response body.");

    const reader = response.body.getReader();
    let received = 0;
    while (received <= 64 * 1_024 * 1_024) {
      const chunk = await reader.read();
      if (chunk.done) break;
      received += chunk.value.byteLength;
    }
    await reader.cancel();
    expect(received).toBeGreaterThan(64 * 1_024 * 1_024);
  });

  it("disconnects and reconnects the notification stream on demand", async () => {
    const { baseUrl } = await startFake();
    const first = await openNotificationStream(baseUrl);
    const closed = new Promise<void>((resolve) => first.once("close", resolve));
    await configureFault(baseUrl, {
      origin: "configured",
      phase: "stream_active",
      kind: "disconnect",
    });
    await closed;

    await fetch(
      `${baseUrl}/mastodon/__test/fault?origin=configured&phase=stream_active`,
      { method: "DELETE" },
    );
    const second = await openNotificationStream(baseUrl);
    expect(second.readyState).toBe(WebSocket.OPEN);
    second.close();
  });

  it.each([
    "instance_metadata",
    "app_registration",
    "oauth_authorize",
    "oauth_token",
    "credential_verify",
    "token_revoke",
  ] as const)(
    "accepts an independently scoped OAuth phase %s",
    async (phase) => {
      const { baseUrl, store } = await startFake();
      await configureFault(baseUrl, {
        origin: "other",
        phase,
        kind: "maintenance",
      });

      expect(store.snapshot().faults).toEqual([
        expect.objectContaining({ origin: "other", phase, hits: 0 }),
      ]);
    },
  );
});
