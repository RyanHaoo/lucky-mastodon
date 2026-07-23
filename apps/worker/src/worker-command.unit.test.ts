import { describe, expect, it, vi } from "vitest";
import type { DrandRandomnessBoundary } from "./randomness/drand-randomness.js";
import {
  parseWorkerCommand,
  runPublicRandomnessCheck,
} from "./worker-command.js";

function randomnessBoundary(
  checkLatest: DrandRandomnessBoundary["checkLatest"],
): DrandRandomnessBoundary {
  return {
    checkLatest,
    get: vi.fn(),
    lockFutureRound: vi.fn(),
  };
}

describe("Worker command parsing", () => {
  it("uses production Quicknet for normal startup", () => {
    expect(parseWorkerCommand([])).toEqual({
      mode: "run",
      useSystemTestRandomness: false,
    });
  });

  it("recognizes the guarded system-test randomness mode", () => {
    expect(parseWorkerCommand(["--use-system-test-randomness"])).toEqual({
      mode: "run",
      useSystemTestRandomness: true,
    });
  });

  it("recognizes the one-shot public-randomness check", () => {
    expect(parseWorkerCommand(["--check-public-randomness"])).toEqual({
      mode: "check-public-randomness",
    });
  });

  it("recognizes the one-shot configured Mastodon check", () => {
    expect(parseWorkerCommand(["--check-configured-mastodon"])).toEqual({
      mode: "check-configured-mastodon",
    });
  });

  it.each([
    ["--unknown"],
    ["--check-public-randomness", "--use-system-test-randomness"],
    ["--check-configured-mastodon", "--check-public-randomness"],
  ])("rejects unsupported or conflicting arguments", (...arguments_) => {
    expect(() => parseWorkerCommand(arguments_)).toThrow(
      "Unsupported Worker arguments",
    );
  });
});

describe("public randomness check", () => {
  it("reports a verified Quicknet round and exits successfully", async () => {
    const logger = { error: vi.fn(), info: vi.fn() };

    await expect(
      runPublicRandomnessCheck({
        randomness: randomnessBoundary(
          vi.fn().mockResolvedValue({ round: "30500000" }),
        ),
        logger,
      }),
    ).resolves.toBe(0);

    expect(logger.info).toHaveBeenCalledWith(
      "Quicknet latest verified round: 30500000.",
    );
    expect(logger.error).not.toHaveBeenCalled();
  });

  it.each([
    "chain info did not match verification params",
    "drand unavailable",
  ])(
    "returns a nonzero exit code when verification fails: %s",
    async (message) => {
      const error = new Error(message);
      const logger = { error: vi.fn(), info: vi.fn() };

      await expect(
        runPublicRandomnessCheck({
          randomness: randomnessBoundary(vi.fn().mockRejectedValue(error)),
          logger,
        }),
      ).resolves.toBe(1);

      expect(logger.error).toHaveBeenCalledWith(
        "Quicknet verification failed.",
        error,
      );
      expect(logger.info).not.toHaveBeenCalled();
    },
  );

  it("bounds an unavailable verification request", async () => {
    const logger = { error: vi.fn(), info: vi.fn() };

    await expect(
      runPublicRandomnessCheck({
        randomness: randomnessBoundary(() => new Promise(() => {})),
        logger,
        timeoutMilliseconds: 1,
      }),
    ).resolves.toBe(1);

    expect(logger.error).toHaveBeenCalledWith(
      "Quicknet verification failed.",
      expect.objectContaining({
        message: "Quicknet verification timed out after 1ms.",
      }),
    );
  });
});
