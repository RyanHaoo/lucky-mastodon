import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  verifyComposeLogsContainNoProtectedValues,
  verifyModelFakePrivacyState,
  verifyWorkerLifecycle,
} from "./assertions.ts";
import { CommandRunner } from "./command.ts";
import { createTestContext } from "./context.ts";
import {
  captureComposeDiagnostics,
  cleanupComposeStack,
  startComposeStack,
} from "./harness.ts";

const playwrightCli = fileURLToPath(
  new URL("../../node_modules/@playwright/test/cli.js", import.meta.url),
);
const playwrightConfig = fileURLToPath(
  new URL("../../playwright.config.ts", import.meta.url),
);
async function main(): Promise<void> {
  const context = await createTestContext();
  const runner = new CommandRunner(context);

  for (const signal of ["SIGINT", "SIGTERM"] satisfies NodeJS.Signals[]) {
    process.once(signal, () => runner.handleSignal(signal));
  }

  let failure: unknown;

  try {
    const webOrigin = await startComposeStack(runner);
    await runner.run(
      process.execPath,
      [playwrightCli, "test", "--config", playwrightConfig],
      {
        environment: {
          EXTERNAL_FAKE_ORIGIN: context.externalFakeOrigin,
          PLAYWRIGHT_BASE_URL: webOrigin,
          PLAYWRIGHT_DATABASE_URL: context.databaseUrl,
          PLAYWRIGHT_REMOTE_MASTODON_ORIGIN: context.remoteMastodonOrigin,
          TEST_ARTIFACTS_DIR: path.join(
            context.artifactDirectory,
            "playwright",
          ),
        },
      },
    );
    await verifyModelFakePrivacyState(context.externalFakeOrigin, 0);
    await verifyComposeLogsContainNoProtectedValues(runner, context);
    await verifyWorkerLifecycle(runner);
    console.info("Compose system verification passed.");
  } catch (error) {
    failure = error;
    console.error("Compose system verification failed.");
    await captureComposeDiagnostics(runner);
  } finally {
    try {
      await cleanupComposeStack(runner);
    } catch (error) {
      failure ??= error;
      console.error("Could not clean the Compose test project.", error);
    }
  }

  if (runner.receivedSignal) {
    console.error(
      `Compose system test interrupted by ${runner.receivedSignal}.`,
    );
    process.exitCode = runner.receivedSignal === "SIGINT" ? 130 : 143;
  } else if (failure) {
    console.error(failure);
    process.exitCode = 1;
  }
}

void main().catch((error: unknown) => {
  console.error(error);
  process.exitCode = 1;
});
