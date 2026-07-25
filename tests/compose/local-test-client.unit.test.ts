import { describe, expect, it } from "vitest";
import {
  createLocalTestClient,
  LocalTestClientError,
  type LocalTestClock,
} from "./local-test-client.ts";

const externalFakeOrigin = "http://127.0.0.1:4100";
const expectedWebOrigin = "http://127.0.0.1:3100";

function json(value: unknown, status = 200): Response {
  return Response.json(value, { status });
}

function createClock(): LocalTestClock {
  let now = 0;
  return {
    now: () => now,
    sleep: async (milliseconds, signal) => {
      if (signal?.aborted) {
        throw new LocalTestClientError("ABORTED", "Operation aborted.");
      }
      now += milliseconds;
    },
  };
}

function createFakeFetch(
  options: {
    creationOrigin?: string;
    notificationRecipients?: number;
    publishCreationLink?: boolean;
    renewalUrl?: string;
  } = {},
): typeof fetch {
  let mastodonScenario = "supported-public";
  let engagementScenario = "favorite";
  let organizerOrigin = "configured";
  let modelScenario = "complete";
  let delayMs = 0;
  let notificationEmissions = 0;
  let faults: Record<string, unknown>[] = [];
  const creationOrigin = options.creationOrigin ?? expectedWebOrigin;

  return (async (input, init) => {
    const url = new URL(
      typeof input === "string" || input instanceof URL ? input : input.url,
    );
    if (url.pathname === "/mastodon/__test/scenario") {
      const inputBody = JSON.parse(String(init?.body)) as {
        scenario: string;
        organizerOrigin: string;
        engagementScenario?: string;
      };
      mastodonScenario = inputBody.scenario;
      organizerOrigin = inputBody.organizerOrigin;
      engagementScenario = inputBody.engagementScenario ?? engagementScenario;
      return json({
        scenario: mastodonScenario,
        engagementScenario,
        organizerOrigin,
        notificationEmissions: 0,
        favoritePageReads: 0,
        boostPageReads: 0,
        replyContextReads: 0,
        replyRefreshPending: engagementScenario === "reply-refresh",
        publicationAttempts: 0,
        publications: [],
        registrations: 0,
        revocations: 0,
        faults: [],
      });
    }
    if (url.pathname === "/model/__test/scenario") {
      const inputBody = JSON.parse(String(init?.body)) as {
        scenario: string;
        delayMs: number;
      };
      modelScenario = inputBody.scenario;
      delayMs = inputBody.delayMs;
      return json({
        scenario: modelScenario,
        delayMs,
        requestCount: 0,
        invalidEnvelopeCount: 0,
      });
    }
    if (url.pathname === "/mastodon/__test/fault" && init?.method === "PUT") {
      const inputBody = JSON.parse(String(init.body)) as Record<
        string,
        unknown
      >;
      const fault: Record<string, unknown> = { ...inputBody, hits: 0 };
      faults = [
        ...faults.filter(
          (candidate) =>
            candidate.origin !== fault.origin ||
            candidate.phase !== fault.phase,
        ),
        fault,
      ];
      return json(fault);
    }
    if (
      url.pathname === "/mastodon/__test/fault" &&
      init?.method === "DELETE"
    ) {
      const origin = url.searchParams.get("origin");
      const phase = url.searchParams.get("phase");
      faults = faults.filter(
        (fault) =>
          (origin !== null && fault.origin !== origin) ||
          (phase !== null && fault.phase !== phase),
      );
      return json({
        scenario: mastodonScenario,
        engagementScenario,
        organizerOrigin,
        notificationEmissions,
        favoritePageReads: 0,
        boostPageReads: 0,
        replyContextReads: 0,
        replyRefreshPending: engagementScenario === "reply-refresh",
        publicationAttempts: 0,
        publications: [],
        faults,
        registrations: 0,
        revocations: 0,
      });
    }
    if (url.pathname === "/mastodon/__test/notifications") {
      notificationEmissions += 1;
      return json({ recipients: options.notificationRecipients ?? 1 });
    }
    if (url.pathname === "/mastodon/__test/state") {
      return json({
        scenario: mastodonScenario,
        engagementScenario,
        organizerOrigin,
        notificationEmissions,
        favoritePageReads: 0,
        boostPageReads: 1,
        replyContextReads: 0,
        replyRefreshPending: engagementScenario === "reply-refresh",
        publicationAttempts: 1,
        publications: [
          ...(options.publishCreationLink === false
            ? []
            : [
                {
                  id: "5000",
                  status: `Open ${creationOrigin}/zh-CN/create/private-token`,
                  inReplyToId: "3000",
                  visibility: "direct",
                  idempotencyKey: "mention:creation_link:3000",
                },
              ]),
          ...(options.renewalUrl
            ? [
                {
                  id: "5001",
                  status: `Renew ${options.renewalUrl}`,
                  inReplyToId: "5000",
                  visibility: "direct",
                  idempotencyKey: "authorization_renewal:event-1",
                },
              ]
            : []),
        ],
        faults,
        registrations: 0,
        revocations: 0,
      });
    }
    if (url.pathname === "/model/__test/state") {
      return json({
        scenario: modelScenario,
        delayMs,
        requestCount: 0,
        invalidEnvelopeCount: 0,
      });
    }
    return json({ error: "not_found" }, 404);
  }) as typeof fetch;
}

describe("createLocalTestClient", () => {
  it("rejects non-loopback and non-origin configuration", () => {
    expect(() =>
      createLocalTestClient({
        externalFakeOrigin: "https://example.com",
        expectedWebOrigin,
      }),
    ).toThrowError(LocalTestClientError);
    expect(() =>
      createLocalTestClient({
        externalFakeOrigin,
        expectedWebOrigin: `${expectedWebOrigin}/path`,
      }),
    ).toThrowError(/loopback origin/u);
  });

  it("prepares a supported creation flow and validates its origin", async () => {
    const client = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: createFakeFetch(),
      clock: createClock(),
    });

    await expect(
      client.prepareCreationFlow({
        organizerOrigin: "configured",
        mastodonScenario: "supported-unlisted",
        model: { scenario: "delayed", delayMs: 15_000 },
      }),
    ).resolves.toEqual({
      creationUrl: `${expectedWebOrigin}/zh-CN/create/private-token`,
    });
  });

  it("rejects unsupported scenarios and out-of-range delays at runtime", async () => {
    let requestCount = 0;
    const fakeFetch = createFakeFetch();
    const client = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: (async (...arguments_) => {
        requestCount += 1;
        return fakeFetch(...arguments_);
      }) as typeof fetch,
    });

    await expect(
      client.prepareCreationFlow({
        organizerOrigin: "configured",
        mastodonScenario: "private-unsupported" as "supported-public",
        model: { scenario: "complete" },
      }),
    ).rejects.toMatchObject({ code: "INVALID_SCENARIO" });
    await expect(
      client.prepareCreationFlow({
        organizerOrigin: "configured",
        mastodonScenario: "supported-public",
        model: { scenario: "typo" as "complete" },
      }),
    ).rejects.toMatchObject({ code: "INVALID_SCENARIO" });
    await expect(
      client.configureModel({ scenario: "complete", delayMs: 60_001 }),
    ).rejects.toMatchObject({ code: "INVALID_OPTIONS" });
    expect(requestCount).toBe(0);
  });

  it("distinguishes Worker subscription and creation-link timeouts", async () => {
    const subscriptionClient = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: createFakeFetch({ notificationRecipients: 0 }),
      clock: createClock(),
      timeoutMs: 500,
    });
    await expect(
      subscriptionClient.prepareCreationFlow({
        organizerOrigin: "configured",
        mastodonScenario: "supported-public",
        model: { scenario: "complete" },
      }),
    ).rejects.toMatchObject({ code: "WORKER_SUBSCRIPTION_TIMEOUT" });

    const publicationClient = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: createFakeFetch({ publishCreationLink: false }),
      clock: createClock(),
      timeoutMs: 500,
    });
    await expect(
      publicationClient.prepareCreationFlow({
        organizerOrigin: "other",
        mastodonScenario: "supported-public",
        model: { scenario: "complete" },
      }),
    ).rejects.toMatchObject({ code: "CREATION_LINK_TIMEOUT" });
  });

  it("rejects a creation URL from a different origin without exposing it", async () => {
    const client = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: createFakeFetch({ creationOrigin: "http://127.0.0.1:9999" }),
      clock: createClock(),
    });

    await expect(
      client.prepareCreationFlow({
        organizerOrigin: "configured",
        mastodonScenario: "supported-public",
        model: { scenario: "complete" },
      }),
    ).rejects.toEqual(
      expect.objectContaining({
        code: "CREATION_URL_ORIGIN_MISMATCH",
        message: expect.not.stringContaining("private-token"),
      }),
    );
  });

  it("returns state without publication content, keys, or creation URLs", async () => {
    const client = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: createFakeFetch(),
    });
    const state = await client.readState();
    const serialized = JSON.stringify(state);

    expect(state.mastodon.publications).toEqual([
      { id: "5000", kind: "creation_link", visibility: "direct" },
    ]);
    expect(state.mastodon.organizerOrigin).toBe("configured");
    expect(state.mastodon.boostPageReads).toBe(1);
    expect(serialized).not.toContain("private-token");
    expect(serialized).not.toContain("idempotencyKey");
    expect(serialized).not.toContain("status");
  });

  it("configures engagement fixtures and exposes only safe collection state", async () => {
    const client = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: createFakeFetch(),
    });

    await expect(
      client.configureMastodon({
        scenario: "supported-public",
        organizerOrigin: "other",
        engagementScenario: "reply-refresh",
      }),
    ).resolves.toMatchObject({
      engagementScenario: "reply-refresh",
      organizerOrigin: "other",
      replyRefreshPending: true,
    });

    const state = await client.readState();
    expect(state.mastodon).toMatchObject({
      engagementScenario: "reply-refresh",
      favoritePageReads: 0,
      boostPageReads: 1,
      replyContextReads: 0,
      replyRefreshPending: true,
    });
    expect(JSON.stringify(state)).not.toContain("private-reply-fixture");
  });

  it("returns a renewal URL through the typed boundary without exposing it in state", async () => {
    const renewalUrl = `${expectedWebOrigin}/zh-CN/renew/private-renewal-token`;
    const client = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: createFakeFetch({ renewalUrl }),
    });

    await expect(client.waitForRenewalLink()).resolves.toEqual({ renewalUrl });
    const state = await client.readState();
    expect(state.mastodon.publications).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "authorization_renewal" }),
      ]),
    );
    expect(JSON.stringify(state)).not.toContain("private-renewal-token");
  });

  it("honors an already-aborted operation", async () => {
    const abortController = new AbortController();
    abortController.abort();
    const client = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: createFakeFetch(),
      clock: createClock(),
    });

    await expect(
      client.prepareCreationFlow({
        organizerOrigin: "configured",
        mastodonScenario: "supported-public",
        model: { scenario: "complete" },
        signal: abortController.signal,
      }),
    ).rejects.toMatchObject({ code: "ABORTED" });
  });

  it("configures and clears an origin-scoped phase fault through the typed boundary", async () => {
    const client = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: createFakeFetch(),
    });

    await expect(
      client.configureMastodonFault({
        origin: "other",
        phase: "reply_context",
        kind: "rate_limit",
        remaining: 2,
        retryAfterSeconds: 30,
      }),
    ).resolves.toMatchObject({
      origin: "other",
      phase: "reply_context",
      kind: "rate_limit",
      hits: 0,
    });
    await expect(
      client.clearMastodonFault({
        origin: "other",
        phase: "reply_context",
      }),
    ).resolves.toMatchObject({ faults: [] });
  });

  it("rejects invalid fault controls before issuing a request", async () => {
    let requests = 0;
    const fakeFetch = createFakeFetch();
    const client = createLocalTestClient({
      externalFakeOrigin,
      expectedWebOrigin,
      fetch: (async (...arguments_) => {
        requests += 1;
        return fakeFetch(...arguments_);
      }) as typeof fetch,
    });

    await expect(
      client.configureMastodonFault({
        origin: "configured",
        phase: "publication",
        kind: "timeout",
        remaining: 0,
      }),
    ).rejects.toMatchObject({ code: "INVALID_OPTIONS" });
    expect(requests).toBe(0);
  });
});
