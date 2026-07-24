import {
  DelegateBackoff,
  handleWhen,
  retry,
  TimeoutStrategy,
  timeout,
  wrap,
} from "cockatiel";
import {
  classifyInstanceOutcome,
  type InstanceFailureCode,
  type InstanceOperation,
} from "./instance-failure.js";

const WORKER_READ_ATTEMPTS = 4;
const WORKER_READ_BUDGET_MS = 30_000;
const INTERACTIVE_ATTEMPTS = 2;
const DEFAULT_INTERACTIVE_BUDGET_MS = 10_000;
const BOT_WRITE_ATTEMPTS = 2;
const INITIAL_BACKOFF_MS = 250;
const MAX_BACKOFF_MS = 2_000;

export interface RequestRetryEvent {
  readonly attempt: number;
  readonly code: InstanceFailureCode;
  readonly delayMs: number;
}

export interface RequestAbortSignal {
  readonly aborted: boolean;
  addEventListener(
    type: "abort",
    listener: () => void,
    options?: { readonly once?: boolean },
  ): void;
}

export interface InstanceRequestPolicy {
  execute<T>(
    operation: (signal: RequestAbortSignal) => Promise<T>,
    signal?: RequestAbortSignal,
  ): Promise<T>;
}

interface BasePolicyOptions {
  readonly random?: () => number;
  readonly now?: () => number;
  readonly onRetry?: (event: RequestRetryEvent) => void;
}

export interface InteractiveRequestPolicyOptions extends BasePolicyOptions {
  readonly operation: InstanceOperation;
  readonly timeoutMs?: number;
}

export function createWorkerReadRequestPolicy(
  options: BasePolicyOptions = {},
): InstanceRequestPolicy {
  return createPolicy({
    ...options,
    attempts: WORKER_READ_ATTEMPTS,
    operation: "read",
    requestMayHaveSucceeded: false,
    timeoutMs: WORKER_READ_BUDGET_MS,
  });
}

export function createInteractiveRequestPolicy(
  options: InteractiveRequestPolicyOptions,
): InstanceRequestPolicy {
  return createPolicy({
    ...options,
    attempts: INTERACTIVE_ATTEMPTS,
    requestMayHaveSucceeded: options.operation === "write",
    timeoutMs: options.timeoutMs ?? DEFAULT_INTERACTIVE_BUDGET_MS,
  });
}

export function createBotWriteRequestPolicy(
  options: BasePolicyOptions = {},
): InstanceRequestPolicy {
  return createPolicy({
    ...options,
    attempts: BOT_WRITE_ATTEMPTS,
    operation: "write",
    requestMayHaveSucceeded: true,
    timeoutMs: WORKER_READ_BUDGET_MS,
  });
}

interface PolicyOptions extends BasePolicyOptions {
  readonly attempts: number;
  readonly operation: InstanceOperation;
  readonly requestMayHaveSucceeded: boolean;
  readonly timeoutMs: number;
}

function createPolicy(options: PolicyOptions): InstanceRequestPolicy {
  const random = options.random ?? Math.random;
  const now = options.now ?? Date.now;
  const classify = (error: unknown) =>
    classifyInstanceOutcome({
      outcome: "failure",
      operation: options.operation,
      requestMayHaveSucceeded: options.requestMayHaveSucceeded,
      error,
      now: new Date(now()),
    });
  const retryPolicy = retry(
    handleWhen(
      (error) => classify(error).classification === "recoverable_definite",
    ),
    {
      maxAttempts: options.attempts - 1,
      backoff: new DelegateBackoff((context) => {
        const failure = "error" in context.result ? context.result.error : null;
        const outcome = classify(failure);
        const exponentialMaximum = Math.min(
          INITIAL_BACKOFF_MS * 2 ** (context.attempt - 1),
          MAX_BACKOFF_MS,
        );
        const jitterDelay = Math.floor(
          Math.max(0, Math.min(1, random())) * exponentialMaximum,
        );
        const retryAfterDelay = outcome.retryAfterAt
          ? Math.max(0, outcome.retryAfterAt.getTime() - now())
          : 0;
        return Math.max(jitterDelay, retryAfterDelay);
      }),
    },
  );
  retryPolicy.onRetry((event) => {
    if (!options.onRetry || !("error" in event)) {
      return;
    }
    options.onRetry({
      attempt: event.attempt,
      code: classify(event.error).code,
      delayMs: event.delay,
    });
  });
  const operationBudget = timeout(options.timeoutMs, {
    strategy: TimeoutStrategy.Aggressive,
    abortOnReturn: true,
  });
  const policy = wrap(operationBudget, retryPolicy);

  return {
    execute<T>(
      operation: (signal: RequestAbortSignal) => Promise<T>,
      signal?: RequestAbortSignal,
    ): Promise<T> {
      return policy.execute(
        ({ signal: operationSignal }) =>
          operation(operationSignal as RequestAbortSignal),
        signal as never,
      );
    },
  };
}
