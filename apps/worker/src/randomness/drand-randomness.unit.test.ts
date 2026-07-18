import { beforeEach, describe, expect, it, vi } from "vitest";

const drandMocks = vi.hoisted(() => ({
  chainInfo: vi.fn(),
  fetchBeacon: vi.fn(),
  latest: vi.fn(),
  roundTime: vi.fn(),
  createChain: vi.fn(),
  createClient: vi.fn(),
}));

vi.mock("drand-client", () => {
  class HttpCachingChain {
    readonly info = drandMocks.chainInfo;

    constructor(origin: string, options: unknown) {
      drandMocks.createChain(this, origin, options);
    }
  }

  class HttpChainClient {
    readonly latest = drandMocks.latest;

    constructor(chain: unknown, options: unknown) {
      drandMocks.createClient(this, chain, options);
    }
  }

  return {
    fetchBeacon: drandMocks.fetchBeacon,
    HttpCachingChain,
    HttpChainClient,
    roundTime: drandMocks.roundTime,
  };
});

import { createDrandRandomnessBoundary } from "./drand-randomness.js";

describe("createDrandRandomnessBoundary", () => {
  beforeEach(() => {
    drandMocks.chainInfo.mockResolvedValue({ period: 3 });
    drandMocks.latest.mockResolvedValue({ round: 41 });
    drandMocks.fetchBeacon.mockResolvedValue({
      round: 42,
      randomness: "aabbcc",
    });
    drandMocks.roundTime.mockReturnValue(
      new Date("2026-07-18T04:00:15.000Z").getTime(),
    );
  });

  it("normalizes the origin and enables pinned beacon verification by default", () => {
    createDrandRandomnessBoundary({ origin: "https://drand.example/" });

    expect(drandMocks.createChain).toHaveBeenCalledWith(
      expect.anything(),
      "https://drand.example",
      expect.objectContaining({
        disableBeaconVerification: false,
        noCache: true,
        chainVerificationParams: {
          chainHash:
            "52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971",
          publicKey: expect.any(String),
        },
      }),
    );
    const chain = drandMocks.createChain.mock.calls[0]?.[0];
    const options = drandMocks.createChain.mock.calls[0]?.[2];
    expect(drandMocks.createClient).toHaveBeenCalledWith(
      expect.anything(),
      chain,
      options,
    );
  });

  it("can disable beacon verification for a controlled local service", () => {
    createDrandRandomnessBoundary({
      origin: "http://external-fakes:4000/randomness/",
      verifyBeacon: false,
    });

    expect(drandMocks.createChain).toHaveBeenCalledWith(
      expect.anything(),
      "http://external-fakes:4000/randomness",
      {
        disableBeaconVerification: true,
        noCache: true,
      },
    );
  });

  it("locks the round after the latest verified beacon and waits for its scheduled time", async () => {
    const boundary = createDrandRandomnessBoundary({
      origin: "https://drand.example",
    });
    const now = new Date("2026-07-18T04:00:10.000Z");

    await expect(boundary.lockFutureRound(now)).resolves.toEqual({
      round: "42",
      availableAt: new Date("2026-07-18T04:00:15.250Z"),
    });

    const client = drandMocks.createClient.mock.calls[0]?.[0];
    expect(drandMocks.chainInfo).toHaveBeenCalledOnce();
    expect(drandMocks.latest).toHaveBeenCalledOnce();
    expect(drandMocks.fetchBeacon).toHaveBeenCalledWith(client, 41);
    expect(drandMocks.roundTime).toHaveBeenCalledWith({ period: 3 }, 42);
  });

  it("never reports a future round as available less than 250ms after now", async () => {
    drandMocks.roundTime.mockReturnValue(
      new Date("2026-07-18T04:00:00.000Z").getTime(),
    );
    const boundary = createDrandRandomnessBoundary({
      origin: "https://drand.example",
    });
    const now = new Date("2026-07-18T04:00:10.000Z");

    await expect(boundary.lockFutureRound(now)).resolves.toEqual({
      round: "42",
      availableAt: new Date("2026-07-18T04:00:10.250Z"),
    });
  });

  it("returns the fetched beacon round and randomness", async () => {
    const boundary = createDrandRandomnessBoundary({
      origin: "https://drand.example",
    });

    await expect(boundary.get("42")).resolves.toEqual({
      round: "42",
      value: "aabbcc",
    });
    const client = drandMocks.createClient.mock.calls[0]?.[0];
    expect(drandMocks.fetchBeacon).toHaveBeenCalledWith(client, 42);
  });

  it.each(["0", "-1", "1.5", "not-a-round", "9007199254740992"])(
    "rejects invalid round %s before fetching",
    async (round) => {
      const boundary = createDrandRandomnessBoundary({
        origin: "https://drand.example",
      });

      await expect(boundary.get(round)).rejects.toThrow(
        new TypeError("drand round must be a positive safe integer"),
      );
      expect(drandMocks.fetchBeacon).not.toHaveBeenCalled();
    },
  );

  it("propagates failures from the drand client", async () => {
    drandMocks.fetchBeacon.mockRejectedValue(new Error("drand unavailable"));
    const boundary = createDrandRandomnessBoundary({
      origin: "https://drand.example",
    });

    await expect(boundary.get("42")).rejects.toThrow("drand unavailable");
  });
});
