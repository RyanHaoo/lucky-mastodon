import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { createExternalFakeApp } from "../app.js";
import { createExternalFakeServer } from "../server.js";
import { createModelRouter } from "./router.js";
import { ModelScenarioStore, modelScenarioNames } from "./scenario-store.js";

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

function validEnvelope(source = "合成帖子内容") {
  return {
    model: "fake-compatible-model",
    stream: false,
    messages: [
      { role: "system", content: "strict extraction" },
      {
        role: "user",
        content: `BEGIN_UNTRUSTED_CONTENT_WARNING\n奖品\nEND_UNTRUSTED_CONTENT_WARNING\nBEGIN_UNTRUSTED_VISIBLE_BODY\n${source}\nEND_UNTRUSTED_VISIBLE_BODY`,
      },
    ],
    response_format: {
      type: "json_schema",
      json_schema: { name: "giveaway_proposal", strict: true, schema: {} },
    },
  };
}

async function createFixture() {
  const store = new ModelScenarioStore();
  const app = createExternalFakeApp({ routers: [createModelRouter(store)] });
  const server = createExternalFakeServer({ app });
  return { store, baseUrl: await listen(server) };
}

describe("compatible model-service fake", () => {
  it.each(modelScenarioNames)(
    "serves the %s scenario deterministically",
    async (scenario) => {
      const { baseUrl } = await createFixture();
      const delayMs = scenario === "delayed" ? 5 : 0;
      const select = await fetch(`${baseUrl}/model/__test/scenario`, {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scenario, delayMs }),
      });
      expect(select.status).toBe(200);

      const result = await fetch(`${baseUrl}/model/v1/chat/completions`, {
        method: "POST",
        headers: {
          authorization: "Bearer fixture-secret",
          "content-type": "application/json",
        },
        body: JSON.stringify(validEnvelope()),
      });
      const expectedStatusByScenario: Partial<
        Record<(typeof modelScenarioNames)[number], number>
      > = {
        "auth-failure": 401,
        "rate-limited": 429,
        rejected: 400,
        "server-failure": 503,
      };
      const expectedStatus = expectedStatusByScenario[scenario];
      expect(result.status).toBe(expectedStatus ?? 200);

      const state = await fetch(`${baseUrl}/model/__test/state`).then(
        (response) => response.json(),
      );
      expect(state).toEqual({
        scenario,
        delayMs,
        requestCount: 1,
        invalidEnvelopeCount: 0,
      });
      expect(JSON.stringify(state)).not.toContain("fixture-secret");
      expect(JSON.stringify(state)).not.toContain("合成帖子内容");
    },
  );

  it.each([
    ["missing authorization", {}, validEnvelope()],
    [
      "streaming",
      { authorization: "Bearer fixture" },
      { ...validEnvelope(), stream: true },
    ],
    [
      "tools",
      { authorization: "Bearer fixture" },
      { ...validEnvelope(), tools: [] },
    ],
    [
      "media content",
      { authorization: "Bearer fixture" },
      {
        ...validEnvelope(),
        messages: [{ role: "user", content: [{ type: "image_url" }] }],
      },
    ],
    [
      "missing delimiters",
      { authorization: "Bearer fixture" },
      {
        ...validEnvelope(),
        messages: [
          { role: "system", content: "x" },
          { role: "user", content: "plain" },
        ],
      },
    ],
  ])(
    "rejects %s without retaining the envelope",
    async (_label, headers, body) => {
      const { baseUrl } = await createFixture();
      const result = await fetch(`${baseUrl}/model/v1/chat/completions`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      expect(result.status).toBe(400);

      await expect(
        fetch(`${baseUrl}/model/__test/state`).then((response) =>
          response.json(),
        ),
      ).resolves.toEqual({
        scenario: "complete",
        delayMs: 0,
        requestCount: 0,
        invalidEnvelopeCount: 1,
      });
    },
  );
});
