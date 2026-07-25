import { createHash } from "node:crypto";
import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { createExternalFakeApp } from "../app.js";
import { createHealthRouter } from "../health/router.js";
import { createExternalFakeServer } from "../server.js";
import { createMastodonRouter } from "./router.js";
import {
  type MastodonScenarioName,
  MastodonScenarioStore,
  mastodonFakeIds,
  mastodonFakeTokens,
} from "./scenario-store.js";
import {
  createMastodonStreamingServer,
  type MastodonStreamingServer,
} from "./streaming.js";

interface RunningFake {
  baseUrl: string;
  server: Server;
  streaming: MastodonStreamingServer;
}

const runningFakes = new Set<RunningFake>();

async function startFake(otherMastodonOrigin?: string): Promise<RunningFake> {
  const store = new MastodonScenarioStore(otherMastodonOrigin);
  const app = createExternalFakeApp({
    routers: [
      createHealthRouter(),
      createMastodonRouter(store, { otherMastodonOrigin }),
    ],
  });
  const streaming = createMastodonStreamingServer(store);
  const server = createExternalFakeServer({
    app,
    upgradeHandlers: [streaming.handleUpgrade],
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address() as AddressInfo;
  const running = {
    baseUrl: `http://127.0.0.1:${address.port}`,
    server,
    streaming,
  };
  runningFakes.add(running);
  return running;
}

async function stopFake(running: RunningFake): Promise<void> {
  running.streaming.close();
  if (running.server.listening) {
    await new Promise<void>((resolve, reject) => {
      running.server.close((error) => (error ? reject(error) : resolve()));
    });
  }
  runningFakes.delete(running);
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

async function openNotificationStream(baseUrl: string): Promise<WebSocket> {
  const streamUrl = new URL("/api/v1/streaming", baseUrl);
  streamUrl.protocol = "ws:";
  streamUrl.searchParams.set("stream", "user:notification");
  const socket = new WebSocket(streamUrl, {
    headers: {
      authorization: `Bearer ${mastodonFakeTokens.bot}`,
    },
  });
  await once(socket, "open");
  return socket;
}

async function authorizeOrganizer(
  baseUrl: string,
): Promise<{ accessToken: string; callback: URL }> {
  const verifier = "deterministic-pkce-verifier-for-external-fake";
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const callbackUrl = "https://web.test/api/auth/mastodon/callback";
  const authorizeUrl = new URL("/oauth/authorize", baseUrl);
  authorizeUrl.searchParams.set("response_type", "code");
  authorizeUrl.searchParams.set("client_id", "compose-client");
  authorizeUrl.searchParams.set("redirect_uri", callbackUrl);
  authorizeUrl.searchParams.set("scope", "read:accounts read:statuses");
  authorizeUrl.searchParams.set("state", "oauth-state");
  authorizeUrl.searchParams.set("code_challenge", challenge);
  authorizeUrl.searchParams.set("code_challenge_method", "S256");

  const authorizeResponse = await fetch(authorizeUrl, { redirect: "manual" });
  expect(authorizeResponse.status).toBe(302);
  const callback = new URL(
    authorizeResponse.headers.get("location") ?? "missing-location",
  );

  const tokenResponse = await fetch(`${baseUrl}/oauth/token`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code: callback.searchParams.get("code") ?? "",
      client_id: "compose-client",
      client_secret: "compose-client-secret",
      redirect_uri: callbackUrl,
      code_verifier: verifier,
    }),
  });
  expect(tokenResponse.status).toBe(200);
  const token = (await tokenResponse.json()) as { access_token: string };
  return { accessToken: token.access_token, callback };
}

afterEach(async () => {
  try {
    await Promise.all([...runningFakes].map(stopFake));
  } finally {
    vi.unstubAllEnvs();
  }
});

describe("deterministic Mastodon creation fake", () => {
  it("supports other-origin metadata, registration, PKCE, identity, and exact status resolution", async () => {
    const otherOrigin = "https://organizer.other.test";
    const running = await startFake(otherOrigin);
    await selectScenario(running.baseUrl, "supported-public", "other");
    const otherHeaders = {
      "x-lucky-mastodon-test-origin": otherOrigin,
    };

    const metadataResponse = await fetch(
      `${running.baseUrl}/.well-known/oauth-authorization-server`,
      { headers: otherHeaders },
    );
    await expect(metadataResponse.json()).resolves.toMatchObject({
      issuer: `${otherOrigin}/`,
      authorization_endpoint: `${otherOrigin}/oauth/authorize`,
      code_challenge_methods_supported: ["S256"],
    });
    const registrationResponse = await fetch(`${running.baseUrl}/api/v1/apps`, {
      method: "POST",
      headers: {
        ...otherHeaders,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        client_name: "Lucky Mastodon",
        redirect_uris: ["https://web.test/api/auth/mastodon/callback"],
        scopes:
          "read:accounts read:blocks read:favourites read:search read:statuses",
        website: "https://web.test",
      }),
    });
    const registration = (await registrationResponse.json()) as {
      client_id: string;
      client_secret: string;
    };
    const verifier = "deterministic-other-origin-pkce-verifier";
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const authorize = new URL("/oauth/authorize", running.baseUrl);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: registration.client_id,
      redirect_uri: "https://web.test/api/auth/mastodon/callback",
      scope:
        "read:accounts read:blocks read:favourites read:search read:statuses",
      state: "other-origin-state",
      code_challenge: challenge,
      code_challenge_method: "S256",
    }).toString();
    const authorizeResponse = await fetch(authorize, { redirect: "manual" });
    const callback = new URL(authorizeResponse.headers.get("location") ?? "");
    const tokenResponse = await fetch(`${running.baseUrl}/oauth/token`, {
      method: "POST",
      headers: {
        ...otherHeaders,
        "content-type": "application/x-www-form-urlencoded",
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: callback.searchParams.get("code") ?? "",
        client_id: registration.client_id,
        client_secret: registration.client_secret,
        redirect_uri: "https://web.test/api/auth/mastodon/callback",
        code_verifier: verifier,
      }),
    });
    const token = (await tokenResponse.json()) as { access_token: string };
    const authHeaders = {
      ...otherHeaders,
      authorization: `Bearer ${token.access_token}`,
    };
    const accountResponse = await fetch(
      `${running.baseUrl}/api/v1/accounts/verify_credentials`,
      { headers: authHeaders },
    );
    await expect(accountResponse.json()).resolves.toMatchObject({
      id: mastodonFakeIds.remoteOrganizerAccount,
      uri: `${otherOrigin}/users/organizer`,
    });
    const canonicalStatus = `${otherOrigin}/users/organizer/statuses/${mastodonFakeIds.targetStatus}`;
    const search = new URL("/api/v2/search", running.baseUrl);
    search.search = new URLSearchParams({
      q: canonicalStatus,
      type: "statuses",
      resolve: "true",
      limit: "1",
    }).toString();
    const searchResponse = await fetch(search, { headers: authHeaders });
    await expect(searchResponse.json()).resolves.toMatchObject({
      statuses: [
        {
          id: mastodonFakeIds.remoteTargetStatus,
          uri: canonicalStatus,
          account: { id: mastodonFakeIds.remoteOrganizerAccount },
        },
      ],
    });
  });

  it("verifies the Bot token as the configured Bot account", async () => {
    const running = await startFake();
    const response = await fetch(
      `${running.baseUrl}/api/v1/accounts/verify_credentials`,
      {
        headers: {
          authorization: `Bearer ${mastodonFakeTokens.bot}`,
        },
      },
    );

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      id: mastodonFakeIds.botAccount,
      username: "lucky_bot",
      acct: "lucky_bot@configured.test",
      bot: true,
    });
  });

  it("rejects configured authorization that exceeds the registered scope ceiling", async () => {
    const running = await startFake();
    const authorize = new URL("/oauth/authorize", running.baseUrl);
    authorize.search = new URLSearchParams({
      response_type: "code",
      client_id: "compose-client",
      redirect_uri: "https://web.test/api/auth/mastodon/callback",
      scope:
        "read:accounts read:blocks read:favourites read:search read:statuses",
      state: "oauth-state",
      code_challenge: "challenge",
      code_challenge_method: "S256",
    }).toString();

    const response = await fetch(authorize, { redirect: "manual" });

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      error: "invalid_scope",
    });
  });

  it("rejects unknown tokens during credential verification", async () => {
    const running = await startFake();
    const response = await fetch(
      `${running.baseUrl}/api/v1/accounts/verify_credentials`,
      { headers: { authorization: "Bearer unknown-token" } },
    );

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toEqual({
      error: "The access token is invalid",
    });
  });

  it("advertises a usable streaming URL in v2 instance metadata", async () => {
    const running = await startFake();
    const response = await fetch(`${running.baseUrl}/api/v2/instance`);
    const instance = (await response.json()) as {
      domain: string;
      configuration: { urls: { streaming: string } };
    };

    expect(response.status).toBe(200);
    expect(instance.domain).toBe("configured.test");
    expect(instance.configuration.urls.streaming).toBe(
      running.baseUrl.replace("http:", "ws:"),
    );

    const streamUrl = new URL(
      "/api/v1/streaming?stream=user%3Anotification",
      instance.configuration.urls.streaming,
    );
    const socket = new WebSocket(streamUrl, {
      headers: {
        authorization: `Bearer ${mastodonFakeTokens.bot}`,
      },
    });
    await once(socket, "open");
    expect(socket.readyState).toBe(WebSocket.OPEN);
    socket.close();
    await once(socket, "close");
  });

  it("accepts the Bot token through the Masto WebSocket subprotocol", async () => {
    const running = await startFake();
    const socket = new WebSocket(
      new URL("/api/v1/streaming", running.baseUrl),
      mastodonFakeTokens.bot,
    );

    await once(socket, "open");
    expect(socket.readyState).toBe(WebSocket.OPEN);
    socket.close();
    await once(socket, "close");
  });

  it("uses forwarded protocol and host for canonical instance URLs", async () => {
    const running = await startFake();
    const response = await fetch(`${running.baseUrl}/api/v2/instance`, {
      headers: {
        "x-forwarded-host": "mastodon.public.test",
        "x-forwarded-proto": "https",
      },
    });

    await expect(response.json()).resolves.toMatchObject({
      domain: "mastodon.public.test",
      configuration: {
        urls: { streaming: "wss://mastodon.public.test" },
      },
      thumbnail: { url: "https://mastodon.public.test/thumbnail.png" },
    });
  });

  it("prefers the configured canonical origin for REST and streamed fixtures", async () => {
    vi.stubEnv("EXTERNAL_FAKE_ORIGIN", "https://mastodon.canonical.test/");
    const running = await startFake();
    const instanceResponse = await fetch(`${running.baseUrl}/api/v2/instance`, {
      headers: {
        "x-forwarded-host": "ignored-forwarded.test",
        "x-forwarded-proto": "http",
      },
    });

    await expect(instanceResponse.json()).resolves.toMatchObject({
      domain: "mastodon.canonical.test",
      configuration: {
        urls: { streaming: "ws://ignored-forwarded.test" },
      },
    });

    const socket = await openNotificationStream(running.baseUrl);
    const message = once(socket, "message");
    await fetch(`${running.baseUrl}/mastodon/__test/notifications`, {
      method: "POST",
    });

    const [rawMessage] = await message;
    const event = JSON.parse(rawMessage.toString()) as { payload: string };
    const notification = JSON.parse(event.payload) as {
      account: { url: string };
      status: { url: string };
    };
    expect(notification.account.url).toBe(
      "https://mastodon.canonical.test/@organizer",
    );
    expect(notification.status.url).toBe(
      `https://mastodon.canonical.test/@organizer/${mastodonFakeIds.targetStatus}`,
    );
  });

  it.each([
    ["supported-public", "public"],
    ["supported-unlisted", "unlisted"],
  ] as const)(
    "streams a real-shaped mention for %s",
    async (scenario, visibility) => {
      const running = await startFake();
      await selectScenario(running.baseUrl, scenario);
      const socket = await openNotificationStream(running.baseUrl);
      const message = once(socket, "message");

      const emitResponse = await fetch(
        `${running.baseUrl}/mastodon/__test/notifications`,
        { method: "POST" },
      );
      expect(emitResponse.status).toBe(202);
      await expect(emitResponse.json()).resolves.toEqual({ recipients: 1 });

      const [rawMessage] = await message;
      const event = JSON.parse(rawMessage.toString()) as {
        stream: string[];
        event: string;
        payload: string;
      };
      const notification = JSON.parse(event.payload) as {
        id: string;
        type: string;
        account: { id: string };
        status: {
          id: string;
          created_at: string;
          spoiler_text: string;
          visibility: string;
          account: { id: string };
          mentions: { id: string }[];
        };
      };

      expect(event).toMatchObject({
        stream: ["user:notification"],
        event: "notification",
      });
      expect(notification).toMatchObject({
        id: mastodonFakeIds.mentionNotification,
        type: "mention",
        account: { id: mastodonFakeIds.organizerAccount },
        status: {
          id: mastodonFakeIds.targetStatus,
          created_at: "2026-07-18T08:00:00.000Z",
          spoiler_text: "奖品详情",
          visibility,
          account: { id: mastodonFakeIds.organizerAccount },
          mentions: [{ id: mastodonFakeIds.botAccount }],
        },
      });
    },
  );

  it("loads a streamed notification by ID for the real Worker path", async () => {
    const running = await startFake();
    const socket = await openNotificationStream(running.baseUrl);
    const message = once(socket, "message");

    const emitResponse = await fetch(
      `${running.baseUrl}/mastodon/__test/notifications`,
      { method: "POST" },
    );
    expect(emitResponse.status).toBe(202);

    const [rawMessage] = await message;
    const event = JSON.parse(rawMessage.toString()) as { payload: string };
    const streamed = JSON.parse(event.payload) as { id: string };
    const loadResponse = await fetch(
      `${running.baseUrl}/api/v1/notifications/${streamed.id}`,
      {
        headers: {
          authorization: `Bearer ${mastodonFakeTokens.bot}`,
        },
      },
    );

    expect(loadResponse.status).toBe(200);
    await expect(loadResponse.json()).resolves.toMatchObject({
      id: mastodonFakeIds.mentionNotification,
      type: "mention",
      account: { id: mastodonFakeIds.organizerAccount },
      status: {
        id: mastodonFakeIds.targetStatus,
        account: { id: mastodonFakeIds.organizerAccount },
        mentions: [{ id: mastodonFakeIds.botAccount }],
      },
    });
  });

  it("rejects missing or unknown notification lookups", async () => {
    const running = await startFake();
    const unauthorizedResponse = await fetch(
      `${running.baseUrl}/api/v1/notifications/${mastodonFakeIds.mentionNotification}`,
    );
    const unknownResponse = await fetch(
      `${running.baseUrl}/api/v1/notifications/unknown-notification`,
      {
        headers: {
          authorization: `Bearer ${mastodonFakeTokens.bot}`,
        },
      },
    );

    expect(unauthorizedResponse.status).toBe(401);
    expect(unknownResponse.status).toBe(404);
    await expect(unknownResponse.json()).resolves.toEqual({
      error: "Record not found",
    });
  });

  it.each([
    ["supported-public", mastodonFakeIds.organizerAccount],
    ["oauth-author-mismatch", mastodonFakeIds.mismatchedAccount],
  ] as const)(
    "returns the deterministic OAuth identity for %s",
    async (scenario, authorizedAccountId) => {
      const running = await startFake();
      await selectScenario(running.baseUrl, scenario);
      const authorization = await authorizeOrganizer(running.baseUrl);

      expect(authorization.callback.searchParams.get("state")).toBe(
        "oauth-state",
      );
      const credentialsResponse = await fetch(
        `${running.baseUrl}/api/v1/accounts/verify_credentials`,
        {
          headers: {
            authorization: `Bearer ${authorization.accessToken}`,
          },
        },
      );
      const credentials = (await credentialsResponse.json()) as { id: string };
      const statusResponse = await fetch(
        `${running.baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}`,
      );
      const status = (await statusResponse.json()) as {
        account: { id: string };
      };

      expect(credentialsResponse.status).toBe(200);
      expect(credentials.id).toBe(authorizedAccountId);
      expect(status.account.id).toBe(mastodonFakeIds.organizerAccount);
    },
  );

  it("keeps configured-origin tokens least-privileged while direct target lookup remains available", async () => {
    const running = await startFake();
    const authorization = await authorizeOrganizer(running.baseUrl);
    const statusResponse = await fetch(
      `${running.baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}`,
      {
        headers: { authorization: `Bearer ${authorization.accessToken}` },
      },
    );
    const status = (await statusResponse.json()) as { url: string };
    expect(statusResponse.status).toBe(200);
    const search = new URL("/api/v2/search", running.baseUrl);
    search.search = new URLSearchParams({
      q: status.url,
      type: "statuses",
      resolve: "true",
      limit: "1",
    }).toString();

    const response = await fetch(search, {
      headers: { authorization: `Bearer ${authorization.accessToken}` },
    });

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toEqual({
      error: "This action is outside the authorized scopes",
    });
  });

  it("captures status publication once per idempotency key", async () => {
    const running = await startFake();
    const request = {
      method: "POST",
      headers: {
        authorization: `Bearer ${mastodonFakeTokens.bot}`,
        "content-type": "application/x-www-form-urlencoded",
        "idempotency-key": "event-publication:event-1",
      },
      body: new URLSearchParams({
        status: "Giveaway event details: https://web.test/giveaways/event-1",
        in_reply_to_id: mastodonFakeIds.targetStatus,
        visibility: "unlisted",
      }),
    } satisfies RequestInit;

    const firstResponse = await fetch(
      `${running.baseUrl}/api/v1/statuses`,
      request,
    );
    const secondResponse = await fetch(
      `${running.baseUrl}/api/v1/statuses`,
      request,
    );
    const firstStatus = (await firstResponse.json()) as {
      id: string;
      visibility: string;
      in_reply_to_id: string;
    };
    const secondStatus = (await secondResponse.json()) as { id: string };
    const stateResponse = await fetch(
      `${running.baseUrl}/mastodon/__test/state`,
    );

    expect(firstStatus).toMatchObject({
      visibility: "unlisted",
      in_reply_to_id: mastodonFakeIds.targetStatus,
    });
    expect(secondStatus.id).toBe(firstStatus.id);
    await expect(stateResponse.json()).resolves.toMatchObject({
      publications: [
        {
          id: firstStatus.id,
          status: "Giveaway event details: https://web.test/giveaways/event-1",
          inReplyToId: mastodonFakeIds.targetStatus,
          visibility: "unlisted",
          idempotencyKey: "event-publication:event-1",
        },
      ],
    });
  });

  it("serves resumable favourite pages with deterministic account shapes", async () => {
    const running = await startFake();
    const firstResponse = await fetch(
      `${running.baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}/favourited_by`,
      { headers: { authorization: "Bearer fake-organizer-access-token" } },
    );
    const firstPage = (await firstResponse.json()) as {
      id: string;
      acct: string;
    }[];
    const nextLink = firstResponse.headers
      .get("link")
      ?.match(/<([^>]+)>; rel="next"/)?.[1];

    expect(firstPage).toEqual([
      expect.objectContaining({ id: "2100", acct: "participant_one" }),
      expect.objectContaining({ id: "2101", acct: "participant_two" }),
    ]);
    expect(nextLink).toBeDefined();

    const secondResponse = await fetch(nextLink ?? "missing-next-link", {
      headers: { authorization: "Bearer fake-organizer-access-token" },
    });
    await expect(secondResponse.json()).resolves.toEqual([
      expect.objectContaining({ id: "2101", acct: "participant_two" }),
      expect.objectContaining({ id: "2102", acct: "participant_three" }),
    ]);
    expect(secondResponse.headers.get("link")).toBeNull();
  });

  it("keeps liveness independent from Mastodon scenario failures", async () => {
    const running = await startFake();
    await selectScenario(running.baseUrl, "external-failure");

    const mastodonResponse = await fetch(
      `${running.baseUrl}/api/v1/statuses/${mastodonFakeIds.targetStatus}`,
    );
    const healthResponse = await fetch(`${running.baseUrl}/health/live`);

    expect(mastodonResponse.status).toBe(503);
    expect(healthResponse.status).toBe(200);
    await expect(healthResponse.json()).resolves.toEqual({
      service: "external-fakes",
      status: "ok",
    });
  });
});
