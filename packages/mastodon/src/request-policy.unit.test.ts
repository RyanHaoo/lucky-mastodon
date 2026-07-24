import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createBotWriteRequestPolicy,
  createInteractiveRequestPolicy,
  createWorkerReadRequestPolicy,
  type RequestAbortSignal,
} from "./request-policy.js";

afterEach(() => {
  vi.useRealTimers();
});

describe("instance request policies", () => {
  it("allows at most four Worker read attempts", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new TypeError("offline"));
    const policy = createWorkerReadRequestPolicy({ random: () => 0 });

    await expect(policy.execute(() => operation())).rejects.toBeInstanceOf(
      TypeError,
    );
    expect(operation).toHaveBeenCalledTimes(4);
  });

  it("allows at most two interactive attempts", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new TypeError("offline"));
    const policy = createInteractiveRequestPolicy({
      operation: "read",
      random: () => 0,
      timeoutMs: 10_000,
    });

    await expect(policy.execute(() => operation())).rejects.toBeInstanceOf(
      TypeError,
    );
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("performs zero retries for permanent failures", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue({ response: { status: 403 } });
    const policy = createWorkerReadRequestPolicy({ random: () => 0 });

    await expect(policy.execute(() => operation())).rejects.toEqual({
      response: { status: 403 },
    });
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("does not retry an ambiguous Bot write", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue(new TypeError("connection reset"));
    const policy = createBotWriteRequestPolicy({ random: () => 0 });

    await expect(policy.execute(() => operation())).rejects.toBeInstanceOf(
      TypeError,
    );
    expect(operation).toHaveBeenCalledTimes(1);
  });

  it("allows only one repeat Bot POST after a definite rejection", async () => {
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValue({ response: { status: 429 } });
    const policy = createBotWriteRequestPolicy({ random: () => 0 });

    await expect(policy.execute(() => operation())).rejects.toEqual({
      response: { status: 429 },
    });
    expect(operation).toHaveBeenCalledTimes(2);
  });

  it("uses exponential full-jitter backoff and emits content-safe events", async () => {
    vi.useFakeTimers();
    const retryEvents: unknown[] = [];
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce(new TypeError("secret endpoint"))
      .mockRejectedValueOnce(new TypeError("secret endpoint"))
      .mockResolvedValue("ok");
    const policy = createWorkerReadRequestPolicy({
      random: () => 0.5,
      onRetry: (event) => retryEvents.push(event),
    });

    const result = policy.execute(() => operation());
    await vi.runAllTimersAsync();

    await expect(result).resolves.toBe("ok");
    expect(retryEvents).toEqual([
      {
        attempt: 1,
        code: "instance_connection_failed",
        delayMs: 125,
      },
      {
        attempt: 2,
        code: "instance_connection_failed",
        delayMs: 250,
      },
    ]);
    expect(JSON.stringify(retryEvents)).not.toContain("secret");
  });

  it("never retries before a valid Retry-After lower bound", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-07-24T10:00:00.000Z"));
    const retryEvents: unknown[] = [];
    const operation = vi
      .fn<() => Promise<string>>()
      .mockRejectedValueOnce({
        response: {
          status: 429,
          headers: { get: () => "2" },
        },
      })
      .mockResolvedValue("ok");
    const policy = createWorkerReadRequestPolicy({
      random: () => 0,
      onRetry: (event) => retryEvents.push(event),
    });

    const result = policy.execute(() => operation());
    await vi.advanceTimersByTimeAsync(1_999);
    expect(operation).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toBe("ok");
    expect(retryEvents).toEqual([
      {
        attempt: 1,
        code: "instance_rate_limited",
        delayMs: 2_000,
      },
    ]);
  });

  it("aborts a Worker read when its total operation budget expires", async () => {
    vi.useFakeTimers();
    let operationSignal: RequestAbortSignal | undefined;
    const policy = createWorkerReadRequestPolicy();

    const result = policy.execute(
      (signal) =>
        new Promise((_resolve, reject) => {
          operationSignal = signal;
          signal.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          );
        }),
    );
    const rejection = expect(result).rejects.toBeDefined();
    await vi.advanceTimersByTimeAsync(30_000);

    await rejection;
    expect(operationSignal?.aborted).toBe(true);
  });

  it("propagates caller cancellation to the active request", async () => {
    const PlatformAbortController = (
      globalThis as unknown as {
        readonly AbortController: new () => {
          readonly signal: RequestAbortSignal;
          abort(): void;
        };
      }
    ).AbortController;
    const controller = new PlatformAbortController();
    let operationSignal: RequestAbortSignal | undefined;
    const policy = createWorkerReadRequestPolicy();

    const result = policy.execute(
      (signal) =>
        new Promise((_resolve, reject) => {
          operationSignal = signal;
          signal.addEventListener("abort", () =>
            reject(Object.assign(new Error("aborted"), { name: "AbortError" })),
          );
        }),
      controller.signal,
    );
    controller.abort();

    await expect(result).rejects.toBeDefined();
    expect(operationSignal?.aborted).toBe(true);
  });
});
