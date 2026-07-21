import { once } from "node:events";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createExternalFakeApp } from "../app.js";
import { createExternalFakeServer } from "../server.js";
import { createMastodonRouter } from "./router.js";
import { MastodonScenarioStore } from "./scenario-store.js";

const servers = new Set<Server>();

afterEach(async () => {
  await Promise.all(
    [...servers].map(async (server) => {
      server.close();
      await once(server, "close");
      servers.delete(server);
    }),
  );
});

describe("unsupported Mastodon mention fixtures", () => {
  it.each([
    ["private-unsupported", "private", "organizer"],
    ["direct-unsupported", "direct", "organizer"],
    ["remote-organizer-unsupported", "public", "organizer@remote.example"],
  ] as const)(
    "provides the expected %s notification shape",
    (scenario, visibility, organizerAcct) => {
      const store = new MastodonScenarioStore();
      store.reset(scenario);

      const notification = store.getNotification("https://social.example");

      expect(notification).toMatchObject({
        type: "mention",
        account: { acct: organizerAcct },
        status: {
          visibility,
          account: { acct: organizerAcct },
          mentions: [{ acct: "lucky_bot" }],
        },
      });
      expect(store.snapshot().publications).toEqual([]);
    },
  );
});

describe("unsupported remote compatibility fixtures", () => {
  it.each([
    ["remote-rate-limited", 429],
    ["remote-outage", 503],
  ] as const)(
    "returns deterministic %s metadata failure",
    async (scenario, status) => {
      const { baseUrl } = await startFake(scenario);
      const response = await fetch(
        `${baseUrl}/.well-known/oauth-authorization-server`,
      );
      expect(response.status).toBe(status);
    },
  );

  it("returns malformed metadata without retaining request data", async () => {
    const { baseUrl, store } = await startFake("remote-response-malformed");
    const response = await fetch(
      `${baseUrl}/.well-known/oauth-authorization-server`,
    );
    await expect(response.json()).rejects.toThrow();
    expect(store.snapshot()).toMatchObject({
      scenario: "remote-response-malformed",
      publications: [],
      registrations: 0,
    });
  });

  it.each([
    ["remote-metadata-incompatible", "token_endpoint", undefined],
    ["remote-pkce-unsupported", "code_challenge_methods_supported", ["plain"]],
    ["remote-scope-unsupported", "scopes_supported", ["read:accounts"]],
    [
      "remote-cross-origin-redirect",
      "authorization_endpoint",
      "https://different.example/oauth/authorize",
    ],
  ] as const)(
    "exposes the deterministic %s contract",
    async (scenario, key, expected) => {
      const { baseUrl } = await startFake(scenario);
      const response = await fetch(
        `${baseUrl}/.well-known/oauth-authorization-server`,
      );
      expect(response.status).toBe(200);
      const metadata = (await response.json()) as Record<string, unknown>;
      expect(metadata[key]).toEqual(expected);
    },
  );
});

async function startFake(
  scenario: Parameters<MastodonScenarioStore["reset"]>[0],
) {
  const store = new MastodonScenarioStore();
  store.reset(scenario);
  const app = createExternalFakeApp({
    routers: [createMastodonRouter(store)],
  });
  const server = createExternalFakeServer({ app });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.off("error", reject);
      resolve();
    });
  });
  servers.add(server);
  const address = server.address() as AddressInfo;
  return { baseUrl: `http://127.0.0.1:${address.port}`, server, store };
}
