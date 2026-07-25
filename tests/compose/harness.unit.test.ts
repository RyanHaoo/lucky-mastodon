import { randomUUID } from "node:crypto";
import { access, readFile, rmdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  assertDiagnosticContentSafe,
  assertProtectedValuesAbsent,
} from "./assertions.ts";
import type { CommandRunner } from "./command.ts";
import {
  type ComposeContext,
  createComposeContext,
  removeEnvironmentFile,
  repositoryRoot,
} from "./context.ts";
import { cleanupComposeStack } from "./harness.ts";

describe("protected diagnostic assertions", () => {
  it("accepts content-free codes and rejects credentials without echoing them", () => {
    expect(() =>
      assertProtectedValuesAbsent("logs", "remote_destination_unsafe", [
        "secret-value",
      ]),
    ).not.toThrow();
    expect(() =>
      assertProtectedValuesAbsent("logs", "request failed for secret-value", [
        "secret-value",
      ]),
    ).toThrow("logs contains protected event data");
  });

  it.each([
    ["credential", "compose-client-secret"],
    [
      "callback",
      "https://web.test/api/auth/mastodon/callback?code=private&state=private",
    ],
    ["target content", "奖品详情"],
    ["candidate identity", "participant_three"],
    ["organizer block", "participant_two"],
  ] as const)("rejects protected %s data from artifacts", (_kind, value) => {
    expect(() => assertDiagnosticContentSafe("artifact", value)).toThrow(
      "artifact contains protected event data",
    );
  });

  it("accepts content-free lifecycle and failure codes", () => {
    expect(() =>
      assertDiagnosticContentSafe(
        "artifact",
        "instance_destination_unsafe instance_revoked result_published",
      ),
    ).not.toThrow();
  });
});

describe("cleanupComposeStack", () => {
  it("targets one generated project and removes its temporary environment", async () => {
    const environmentFile = path.join(
      tmpdir(),
      `lucky-mastodon-cleanup-${randomUUID()}.env`,
    );
    await writeFile(environmentFile, "POSTGRES_PASSWORD=fixture\n", "utf8");
    const context = {
      environmentFile,
      images: ["lucky-mastodon-dev-fixture-web:dev-fixture"],
      projectName: "lucky-mastodon-dev-fixture",
    } as ComposeContext;
    const composeCalls: readonly string[][] = [];
    const runner = {
      context,
      runCompose: async (arguments_: readonly string[]) => {
        (composeCalls as string[][]).push([...arguments_]);
        return { code: 0, stderr: "", stdout: "" };
      },
      runDocker: async () => ({ code: 0, stderr: "", stdout: "" }),
    } as unknown as CommandRunner;

    await cleanupComposeStack(runner);

    expect(composeCalls).toEqual([
      ["down", "--volumes", "--remove-orphans", "--timeout", "10"],
    ]);
    await expect(access(environmentFile)).rejects.toMatchObject({
      code: "ENOENT",
    });
  });
});

describe("createComposeContext", () => {
  it("isolates dev and test identities while forcing stream-safe progress", async () => {
    const [dev, test] = await Promise.all([
      createComposeContext("dev"),
      createComposeContext("test"),
    ]);
    try {
      expect(dev.projectName).toMatch(/^lucky-mastodon-dev-/u);
      expect(test.projectName).toMatch(/^lucky-mastodon-test-/u);
      expect(dev.projectName).not.toBe(test.projectName);
      expect(dev.databaseUrl).not.toBe(test.databaseUrl);
      expect(dev.mastodonControlOrigin).toBe(dev.externalFakeOrigin);
      expect(test.mastodonControlOrigin).toBe(test.externalFakeOrigin);
      expect(dev.commandEnvironment).toMatchObject({
        COMPOSE_ANSI: "never",
        COMPOSE_PROGRESS: "plain",
      });
      expect(test.commandEnvironment).toMatchObject({
        COMPOSE_ANSI: "never",
        COMPOSE_PROGRESS: "plain",
      });
      await expect(readFile(dev.environmentFile, "utf8")).resolves.toContain(
        "LLM_REQUEST_TIMEOUT_MS=15000\n",
      );
      await expect(readFile(test.environmentFile, "utf8")).resolves.toContain(
        "LLM_REQUEST_TIMEOUT_MS=500\n",
      );
      await expect(readFile(test.environmentFile, "utf8")).resolves.toContain(
        "CREATION_LINK_VALIDITY_SECONDS=172800\n",
      );
      await expect(readFile(test.environmentFile, "utf8")).resolves.toContain(
        "FREEZE_RECOVERY_WINDOW_SECONDS=86400\n",
      );
    } finally {
      await Promise.all([
        removeEnvironmentFile(dev),
        removeEnvironmentFile(test),
      ]);
      await Promise.all([
        rmdir(dev.artifactDirectory),
        rmdir(test.artifactDirectory),
      ]);
    }
  });

  it("captures custom availability durations in one isolated context", async () => {
    const context = await createComposeContext("test", {
      creationLinkValiditySeconds: 3_600,
      freezeRecoveryWindowSeconds: 7_200,
    });
    try {
      expect(context).toMatchObject({
        creationLinkValiditySeconds: 3_600,
        freezeRecoveryWindowSeconds: 7_200,
      });
      const environment = await readFile(context.environmentFile, "utf8");
      expect(environment).toContain("CREATION_LINK_VALIDITY_SECONDS=3600\n");
      expect(environment).toContain("FREEZE_RECOVERY_WINDOW_SECONDS=7200\n");
    } finally {
      await removeEnvironmentFile(context);
      await rmdir(context.artifactDirectory);
    }
  });

  it("rejects invalid availability duration overrides", async () => {
    await expect(
      createComposeContext("test", { creationLinkValiditySeconds: 0 }),
    ).rejects.toThrow("creationLinkValiditySeconds");
    await expect(
      createComposeContext("test", { freezeRecoveryWindowSeconds: 1.5 }),
    ).rejects.toThrow("freezeRecoveryWindowSeconds");
  });

  it("keeps the committed validation environment free of test transport bypass flags", async () => {
    const validationEnvironment = await readFile(
      path.join(repositoryRoot, "tests", "compose", "validation.env"),
      "utf8",
    );
    expect(validationEnvironment).not.toContain(
      "MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT",
    );
    expect(validationEnvironment).not.toContain(
      "MASTODON_SYSTEM_TEST_REMOTE_ORIGIN",
    );
  });
});
