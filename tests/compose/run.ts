import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  runMigrationAndVerify,
  verifyModelFakePrivacyState,
  verifyOperationalStack,
  verifyServiceDefinitions,
  verifyWorkerLifecycle,
  waitForHealthy,
} from "./assertions.ts";
import { CommandRunner } from "./command.ts";
import { createTestContext, redact, removeEnvironmentFile } from "./context.ts";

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

  async function captureDiagnostics() {
    const services = await runner.runCompose(["ps", "--all"], {
      allowFailure: true,
      capture: true,
      ignoreSignal: true,
    });
    const logs = await runner.runCompose(
      ["logs", "--no-color", "--tail", "200"],
      {
        allowFailure: true,
        capture: true,
        ignoreSignal: true,
      },
    );
    await Promise.all([
      writeFile(
        path.join(context.artifactDirectory, "services.txt"),
        `${redact(context, `${services.stdout}\n${services.stderr}`)}\n`,
        "utf8",
      ),
      writeFile(
        path.join(context.artifactDirectory, "logs.txt"),
        `${redact(context, `${logs.stdout}\n${logs.stderr}`)}\n`,
        "utf8",
      ),
    ]);
  }

  async function removeImages() {
    const failures: Error[] = [];

    for (const image of context.images) {
      const matchingImages = await runner.runDocker(
        ["image", "list", "--quiet", image],
        {
          allowFailure: true,
          capture: true,
          ignoreSignal: true,
        },
      );
      if (matchingImages.code !== 0) {
        failures.push(new Error(`Could not inspect test image ${image}.`));
        continue;
      }
      if (matchingImages.stdout.trim() === "") {
        continue;
      }

      const removal = await runner.runDocker(["image", "remove", image], {
        allowFailure: true,
        capture: true,
        ignoreSignal: true,
      });
      if (removal.code !== 0) {
        failures.push(new Error(`Could not remove test image ${image}.`));
      }
    }

    if (failures.length > 0) {
      throw new AggregateError(failures, "Could not remove every test image.");
    }
  }

  let failure: unknown;

  try {
    await verifyServiceDefinitions(runner);
    await runner.runCompose(["build", "web", "worker", "external-fakes"]);

    await runner.runCompose(["up", "--detach", "--no-build", "postgres"]);
    await waitForHealthy(runner, "postgres");
    await runMigrationAndVerify(runner, context);

    await runner.runCompose([
      "up",
      "--detach",
      "--no-build",
      "--no-deps",
      "external-fakes",
      "web",
      "worker",
    ]);
    for (const service of ["external-fakes", "web", "worker"]) {
      await waitForHealthy(runner, service);
    }

    const webOrigin = await verifyOperationalStack(runner, context);
    await runner.run(
      process.execPath,
      [playwrightCli, "test", "--config", playwrightConfig],
      {
        environment: {
          EXTERNAL_FAKE_ORIGIN: context.externalFakeOrigin,
          PLAYWRIGHT_BASE_URL: webOrigin,
          PLAYWRIGHT_DATABASE_URL: context.databaseUrl,
          TEST_ARTIFACTS_DIR: path.join(
            context.artifactDirectory,
            "playwright",
          ),
        },
      },
    );
    await verifyModelFakePrivacyState(context.externalFakeOrigin, 0);
    await verifyWorkerLifecycle(runner);
    console.info("Compose system verification passed.");
  } catch (error) {
    failure = error;
    console.error("Compose system verification failed.");
    await captureDiagnostics();
  } finally {
    try {
      await runner.runCompose(
        ["down", "--volumes", "--remove-orphans", "--timeout", "10"],
        { ignoreSignal: true },
      );
    } catch (error) {
      failure ??= error;
      console.error("Could not remove the Compose test project.", error);
    }

    try {
      await removeImages();
    } catch (error) {
      failure ??= error;
      console.error("Could not remove every test image.", error);
    }

    try {
      await removeEnvironmentFile(context);
    } catch (error) {
      failure ??= error;
      console.error(
        "Could not remove the temporary Compose environment file.",
        error,
      );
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
