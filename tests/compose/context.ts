import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
export const baseComposeFile = path.join(repositoryRoot, "compose.yaml");
export const testComposeFile = path.join(repositoryRoot, "compose.test.yaml");

export interface TestContext {
  applicationVersion: string;
  artifactDirectory: string;
  commandEnvironment: NodeJS.ProcessEnv;
  environmentFile: string;
  images: string[];
  postgresDatabase: string;
  postgresPassword: string;
  postgresUser: string;
  projectName: string;
  sourceRevision: string;
}

export async function createTestContext(): Promise<TestContext> {
  const suffix = `${process.pid}-${randomUUID().slice(0, 8)}`;
  const projectName = `lucky-mastodon-test-${suffix}`;
  const applicationVersion = `test-${randomUUID().slice(0, 8)}`;
  const sourceRevision = randomUUID().replaceAll("-", "");
  const postgresPassword = randomBytes(24).toString("hex");
  const artifactDirectory = path.join(
    repositoryRoot,
    "artifacts",
    "compose",
    projectName,
  );
  const environmentFile = path.join(tmpdir(), `${projectName}.env`);
  const values = {
    APP_VERSION: applicationVersion,
    IMAGE_PREFIX: projectName,
    POSTGRES_DB: "lucky_mastodon_test",
    POSTGRES_PASSWORD: postgresPassword,
    POSTGRES_USER: "lucky_mastodon_test",
    SOURCE_REVISION: sourceRevision,
    WEB_PORT: "0",
  };

  await mkdir(artifactDirectory, { recursive: true });
  await writeFile(
    environmentFile,
    `${Object.entries(values)
      .map(([key, value]) => `${key}=${value}`)
      .join("\n")}\n`,
    "utf8",
  );

  const commandEnvironment = { ...process.env };
  delete commandEnvironment.COMPOSE_FILE;
  delete commandEnvironment.COMPOSE_PROFILES;
  delete commandEnvironment.COMPOSE_PROJECT_NAME;

  return {
    applicationVersion,
    artifactDirectory,
    commandEnvironment,
    environmentFile,
    images: [
      `${projectName}-web:${applicationVersion}`,
      `${projectName}-worker:${applicationVersion}`,
      `${projectName}-external-fakes:${applicationVersion}`,
    ],
    postgresDatabase: values.POSTGRES_DB,
    postgresPassword,
    postgresUser: values.POSTGRES_USER,
    projectName,
    sourceRevision,
  };
}

export async function removeEnvironmentFile(
  context: TestContext,
): Promise<void> {
  await unlink(context.environmentFile).catch((error) => {
    if (
      !(error instanceof Error && "code" in error) ||
      error.code !== "ENOENT"
    ) {
      throw error;
    }
  });
}

export function redact(context: TestContext, value: string): string {
  return value.replaceAll(context.postgresPassword, "[REDACTED]");
}
