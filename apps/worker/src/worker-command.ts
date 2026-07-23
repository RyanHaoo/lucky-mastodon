import type { DrandRandomnessBoundary } from "./randomness/drand-randomness.js";

export type WorkerCommand =
  | { readonly mode: "run"; readonly useSystemTestRandomness: boolean }
  | { readonly mode: "check-public-randomness" }
  | { readonly mode: "check-configured-mastodon" };

interface PublicRandomnessCheckDependencies {
  readonly randomness: DrandRandomnessBoundary;
  readonly logger?: Pick<Console, "error" | "info">;
  readonly timeoutMilliseconds?: number;
}

const DEFAULT_CHECK_TIMEOUT_MILLISECONDS = 15_000;

export function parseWorkerCommand(
  arguments_: readonly string[],
): WorkerCommand {
  if (arguments_.length === 0) {
    return { mode: "run", useSystemTestRandomness: false };
  }
  if (arguments_.length === 1) {
    if (arguments_[0] === "--use-system-test-randomness") {
      return { mode: "run", useSystemTestRandomness: true };
    }
    if (arguments_[0] === "--check-public-randomness") {
      return { mode: "check-public-randomness" };
    }
    if (arguments_[0] === "--check-configured-mastodon") {
      return { mode: "check-configured-mastodon" };
    }
  }
  throw new Error(`Unsupported Worker arguments: ${arguments_.join(" ")}`);
}

export async function runPublicRandomnessCheck(
  dependencies: PublicRandomnessCheckDependencies,
): Promise<number> {
  const timeoutMilliseconds =
    dependencies.timeoutMilliseconds ?? DEFAULT_CHECK_TIMEOUT_MILLISECONDS;
  let timeout: NodeJS.Timeout | undefined;

  try {
    const result = await Promise.race([
      dependencies.randomness.checkLatest(),
      new Promise<never>((_resolve, reject) => {
        timeout = setTimeout(
          () =>
            reject(
              new Error(
                `Quicknet verification timed out after ${timeoutMilliseconds}ms.`,
              ),
            ),
          timeoutMilliseconds,
        );
      }),
    ]);
    dependencies.logger?.info(
      `Quicknet latest verified round: ${result.round}.`,
    );
    return 0;
  } catch (error) {
    dependencies.logger?.error("Quicknet verification failed.", error);
    return 1;
  } finally {
    clearTimeout(timeout);
  }
}
