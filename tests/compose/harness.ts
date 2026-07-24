import { writeFile } from "node:fs/promises";
import path from "node:path";
import {
  assertDiagnosticContentSafe,
  runMigrationAndVerify,
  verifyOperationalStack,
  verifyServiceDefinitions,
  waitForHealthy,
} from "./assertions.ts";
import type { CommandRunner } from "./command.ts";
import {
  type ComposeContext,
  redact,
  removeEnvironmentFile,
} from "./context.ts";
import { createLocalTestClient } from "./local-test-client.ts";

export function createComposeLocalTestClient(context: ComposeContext) {
  return createLocalTestClient({
    externalFakeOrigin: context.mastodonControlOrigin,
    expectedWebOrigin: context.webOrigin,
  });
}

export async function startComposeStack(
  runner: CommandRunner,
): Promise<string> {
  const { context } = runner;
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

  return verifyOperationalStack(runner, context);
}

export async function captureComposeDiagnostics(
  runner: CommandRunner,
): Promise<void> {
  const { context } = runner;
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
    writeDiagnostic(
      context,
      "services.txt",
      `${services.stdout}\n${services.stderr}`,
    ),
    writeDiagnostic(context, "logs.txt", `${logs.stdout}\n${logs.stderr}`),
  ]);
}

async function writeDiagnostic(
  context: ComposeContext,
  filename: string,
  content: string,
): Promise<void> {
  assertDiagnosticContentSafe(filename, content, [context.postgresPassword]);
  await writeFile(
    path.join(context.artifactDirectory, filename),
    `${redact(context, content)}\n`,
    "utf8",
  );
}

export async function cleanupComposeStack(
  runner: CommandRunner,
): Promise<void> {
  const failures: Error[] = [];
  const { context } = runner;

  const down = await runner.runCompose(
    ["down", "--volumes", "--remove-orphans", "--timeout", "10"],
    { allowFailure: true, capture: true, ignoreSignal: true },
  );
  if (down.code !== 0) {
    failures.push(
      new Error(`Could not remove Compose project ${context.projectName}.`),
    );
  }

  for (const image of context.images) {
    const matchingImages = await runner.runDocker(
      ["image", "list", "--quiet", image],
      { allowFailure: true, capture: true, ignoreSignal: true },
    );
    if (matchingImages.code !== 0) {
      failures.push(new Error(`Could not inspect generated image ${image}.`));
      continue;
    }
    if (matchingImages.stdout.trim() === "") continue;

    const removal = await runner.runDocker(["image", "remove", image], {
      allowFailure: true,
      capture: true,
      ignoreSignal: true,
    });
    if (removal.code !== 0) {
      failures.push(new Error(`Could not remove generated image ${image}.`));
    }
  }

  try {
    await removeEnvironmentFile(context);
  } catch (error) {
    failures.push(
      error instanceof Error
        ? error
        : new Error("Could not remove the temporary environment file."),
    );
  }

  if (failures.length > 0) {
    throw new AggregateError(
      failures,
      `Could not fully clean Compose project ${context.projectName}.`,
    );
  }
}
