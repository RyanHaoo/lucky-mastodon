import { CommandRunner } from "./command.ts";
import { createComposeContext, redact } from "./context.ts";
import { runDevSystemConsole } from "./dev-console.ts";
import {
  captureComposeDiagnostics,
  cleanupComposeStack,
  startComposeStack,
} from "./harness.ts";
import { createLocalTestClient } from "./local-test-client.ts";

async function main(): Promise<void> {
  const context = await createComposeContext("dev");
  const runner = new CommandRunner(context);
  const abortController = new AbortController();

  for (const signal of ["SIGINT", "SIGTERM"] satisfies NodeJS.Signals[]) {
    process.once(signal, () => {
      runner.handleSignal(signal);
      abortController.abort();
    });
  }

  let failure: unknown;
  let diagnosticsCaptured = false;
  try {
    const webOrigin = await startComposeStack(runner);
    const client = createLocalTestClient({
      externalFakeOrigin: context.externalFakeOrigin,
      expectedWebOrigin: webOrigin,
    });
    console.info("DEV_SYSTEM_READY");
    console.info(`project=${context.projectName}`);
    console.info(`web=${webOrigin}`);
    console.info(`artifacts=${context.artifactDirectory}`);
    await runDevSystemConsole({
      client,
      input: process.stdin,
      output: process.stdout,
      signal: abortController.signal,
    });
  } catch (error) {
    failure = error;
    console.error("DEV_SYSTEM_FAILED STARTUP_FAILED");
    console.error(
      redact(
        context,
        error instanceof Error ? error.message : "Unknown startup failure.",
      ),
    );
    await captureComposeDiagnostics(runner);
    diagnosticsCaptured = true;
  } finally {
    if (runner.receivedSignal && !diagnosticsCaptured) {
      await captureComposeDiagnostics(runner).catch(() => undefined);
    }
    try {
      await cleanupComposeStack(runner);
    } catch (error) {
      failure ??= error;
      console.error("DEV_SYSTEM_FAILED CLEANUP_FAILED");
    }
  }

  if (runner.receivedSignal) {
    process.exitCode = runner.receivedSignal === "SIGINT" ? 130 : 143;
    return;
  }
  if (failure) {
    process.exitCode = 1;
    return;
  }
  console.info("DEV_SYSTEM_STOPPED");
}

void main().catch((error: unknown) => {
  console.error("DEV_SYSTEM_FAILED INITIALIZATION_FAILED");
  console.error(error instanceof Error ? error.message : "Unknown failure.");
  process.exitCode = 1;
});
