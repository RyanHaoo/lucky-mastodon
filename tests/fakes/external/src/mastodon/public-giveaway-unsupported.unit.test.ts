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
    ["configured", "private-unsupported", "private", "organizer"],
    ["other", "private-unsupported", "private", "organizer@other.example"],
    ["configured", "direct-unsupported", "direct", "organizer"],
    ["other", "direct-unsupported", "direct", "organizer@other.example"],
  ] as const)(
    "provides the expected %s-origin %s notification shape",
    (organizerOrigin, scenario, visibility, organizerAcct) => {
      const store = new MastodonScenarioStore();
      store.reset(scenario, organizerOrigin);

      const notification = store.getNotification("https://social.example");

      expect(notification).toMatchObject({
        type: "mention",
        account: { acct: organizerAcct },
        status: {
          visibility,
          account: { acct: organizerAcct },
          mentions: [{ acct: "lucky_bot@configured.test" }],
        },
      });
      expect(store.snapshot().publications).toEqual([]);
    },
  );

  it.each(["configured", "other"] as const)(
    "keeps the approved numeric fallback when the %s-origin actor URI is absent",
    (organizerOrigin) => {
      const store = new MastodonScenarioStore();
      store.reset("actor-uri-missing", organizerOrigin);

      const notification = store.getNotification("https://social.example");

      expect(notification.account.uri).toBeUndefined();
      expect(notification.account.id).toBeDefined();
      expect(notification.status.account.id).toBe(notification.account.id);
    },
  );

  it("restores configured-origin canonical URIs after a fallback observation", () => {
    const store = new MastodonScenarioStore();
    store.reset("actor-uri-missing", "configured");
    store.setScenario("supported-public", "configured");

    const notification = store.getNotification("http://127.0.0.1:4000");

    expect(notification.account.uri).toBe(
      "https://configured.test/users/organizer",
    );
    expect(notification.status.uri).toBe(
      "https://configured.test/users/organizer/statuses/3000",
    );
  });
});

describe.each(["configured", "other"] as const)(
  "unsupported compatibility fixtures for the %s origin",
  (organizerOrigin) => {
    it.each([
      ["rate-limited", 429],
      ["outage", 503],
    ] as const)(
      "returns deterministic %s metadata failure",
      async (scenario, status) => {
        const { baseUrl, requestHeaders } = await startFake(
          scenario,
          organizerOrigin,
        );
        const response = await fetch(
          `${baseUrl}/.well-known/oauth-authorization-server`,
          { headers: requestHeaders },
        );
        expect(response.status).toBe(status);
      },
    );

    it("returns malformed metadata without retaining request data", async () => {
      const { baseUrl, requestHeaders, store } = await startFake(
        "response-malformed",
        organizerOrigin,
      );
      const response = await fetch(
        `${baseUrl}/.well-known/oauth-authorization-server`,
        { headers: requestHeaders },
      );
      await expect(response.json()).rejects.toThrow();
      expect(store.snapshot()).toMatchObject({
        scenario: "response-malformed",
        organizerOrigin,
        publications: [],
        registrations: 0,
      });
    });

    it.each([
      ["metadata-incompatible", "token_endpoint", undefined],
      ["pkce-unsupported", "code_challenge_methods_supported", ["plain"]],
      ["scope-unsupported", "scopes_supported", ["read:accounts"]],
      [
        "cross-origin-redirect",
        "authorization_endpoint",
        "https://different.example/oauth/authorize",
      ],
    ] as const)(
      "exposes the deterministic %s contract",
      async (scenario, key, expected) => {
        const { baseUrl, requestHeaders } = await startFake(
          scenario,
          organizerOrigin,
        );
        const response = await fetch(
          `${baseUrl}/.well-known/oauth-authorization-server`,
          { headers: requestHeaders },
        );
        expect(response.status).toBe(200);
        const metadata = (await response.json()) as Record<string, unknown>;
        expect(metadata[key]).toEqual(expected);
      },
    );
  },
);

async function startFake(
  scenario: Parameters<MastodonScenarioStore["reset"]>[0],
  organizerOrigin: Parameters<MastodonScenarioStore["reset"]>[1],
) {
  const otherMastodonOrigin = "https://other.example";
  const store = new MastodonScenarioStore(otherMastodonOrigin);
  store.reset(scenario, organizerOrigin);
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
  servers.add(server);
  const address = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    requestHeaders:
      organizerOrigin === "other"
        ? { "x-lucky-mastodon-test-origin": otherMastodonOrigin }
        : undefined,
    server,
    store,
  };
}
