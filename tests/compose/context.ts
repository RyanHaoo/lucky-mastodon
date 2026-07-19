import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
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
  databaseUrl: string;
  environmentFile: string;
  externalFakeOrigin: string;
  images: string[];
  postgresDatabase: string;
  postgresPassword: string;
  postgresPort: number;
  postgresUser: string;
  projectName: string;
  sourceRevision: string;
  webOrigin: string;
}

export async function createTestContext(): Promise<TestContext> {
  const suffix = `${process.pid}-${randomUUID().slice(0, 8)}`;
  const projectName = `lucky-mastodon-test-${suffix}`;
  const applicationVersion = `test-${randomUUID().slice(0, 8)}`;
  const sourceRevision = randomUUID().replaceAll("-", "");
  const postgresPassword = randomBytes(24).toString("hex");
  const [webPort, externalFakePort, postgresPort] = await Promise.all([
    findAvailablePort(),
    findAvailablePort(),
    findAvailablePort(),
  ]);
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const externalFakeOrigin = `http://127.0.0.1:${externalFakePort}`;
  const artifactDirectory = path.join(
    repositoryRoot,
    "artifacts",
    "compose",
    projectName,
  );
  const environmentFile = path.join(tmpdir(), `${projectName}.env`);
  const values = {
    APP_VERSION: applicationVersion,
    APP_ORIGIN: webOrigin,
    CREDENTIAL_ENCRYPTION_KEY: "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
    EXTERNAL_FAKE_PORT: String(externalFakePort),
    IMAGE_PREFIX: projectName,
    LLM_API_BASE_URL: "http://external-fakes:4000",
    LLM_API_TOKEN: "compose-model-fixture-token",
    LLM_MAX_REQUESTS_PER_CREATION_LINK: "5",
    LLM_MODEL: "fixture-structured-model",
    LLM_REQUEST_TIMEOUT_MS: "250",
    LLM_ZERO_RETENTION_DECLARED: "true",
    MASTODON_API_ORIGIN: "http://external-fakes:4000",
    MASTODON_BOT_ACCESS_TOKEN: "compose-bot-token",
    MASTODON_CLIENT_ID: "compose-client",
    MASTODON_CLIENT_SECRET: "compose-client-secret",
    MASTODON_ORIGIN: externalFakeOrigin,
    POSTGRES_DB: "lucky_mastodon_test",
    POSTGRES_PASSWORD: postgresPassword,
    POSTGRES_PORT: String(postgresPort),
    POSTGRES_USER: "lucky_mastodon_test",
    SOURCE_REVISION: sourceRevision,
    WEB_BIND_ADDRESS: "127.0.0.1",
    WEB_PORT: String(webPort),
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
    databaseUrl: `postgresql://${values.POSTGRES_USER}:${postgresPassword}@127.0.0.1:${postgresPort}/${values.POSTGRES_DB}`,
    environmentFile,
    externalFakeOrigin,
    images: [
      `${projectName}-web:${applicationVersion}`,
      `${projectName}-worker:${applicationVersion}`,
      `${projectName}-external-fakes:${applicationVersion}`,
    ],
    postgresDatabase: values.POSTGRES_DB,
    postgresPassword,
    postgresPort,
    postgresUser: values.POSTGRES_USER,
    projectName,
    sourceRevision,
    webOrigin,
  };
}

async function findAvailablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === "string") {
    server.close();
    throw new Error("Could not allocate an isolated test port.");
  }
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  return address.port;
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
