import { randomBytes, randomUUID } from "node:crypto";
import { mkdir, unlink, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const repositoryRoot = fileURLToPath(new URL("../..", import.meta.url));
export const baseComposeFile = path.join(repositoryRoot, "compose.yaml");
export const testComposeFile = path.join(repositoryRoot, "compose.test.yaml");

export type ComposePurpose = "dev" | "test";

export interface ComposeAvailabilityOverrides {
  readonly creationLinkValiditySeconds?: number;
  readonly freezeRecoveryWindowSeconds?: number;
}

export interface ComposeContext {
  applicationVersion: string;
  artifactDirectory: string;
  commandEnvironment: NodeJS.ProcessEnv;
  creationLinkValiditySeconds: number;
  databaseUrl: string;
  environmentFile: string;
  externalFakeOrigin: string;
  freezeRecoveryWindowSeconds: number;
  otherMastodonOrigin: string;
  images: string[];
  mastodonControlOrigin: string;
  postgresDatabase: string;
  postgresPassword: string;
  postgresPort: number;
  postgresUser: string;
  projectName: string;
  purpose: ComposePurpose;
  sourceRevision: string;
  webOrigin: string;
}

export type TestContext = ComposeContext;

export async function createComposeContext(
  purpose: ComposePurpose,
  availability: ComposeAvailabilityOverrides = {},
): Promise<ComposeContext> {
  const creationLinkValiditySeconds = requirePositiveSeconds(
    availability.creationLinkValiditySeconds ?? 172_800,
    "creationLinkValiditySeconds",
  );
  const freezeRecoveryWindowSeconds = requirePositiveSeconds(
    availability.freezeRecoveryWindowSeconds ?? 86_400,
    "freezeRecoveryWindowSeconds",
  );
  const suffix = `${process.pid}-${randomUUID().slice(0, 8)}`;
  const projectName = `lucky-mastodon-${purpose}-${suffix}`;
  const applicationVersion = `${purpose}-${randomUUID().slice(0, 8)}`;
  const sourceRevision = randomUUID().replaceAll("-", "");
  const postgresPassword = randomBytes(24).toString("hex");
  const [webPort, externalFakePort, postgresPort] = await Promise.all([
    findAvailablePort(),
    findAvailablePort(),
    findAvailablePort(),
  ]);
  const webOrigin = `http://127.0.0.1:${webPort}`;
  const externalFakeOrigin = `http://127.0.0.1:${externalFakePort}`;
  const otherMastodonOrigin = "https://organizer.other.test";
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
    CREATION_LINK_VALIDITY_SECONDS: String(creationLinkValiditySeconds),
    EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS: "86400",
    EXTERNAL_FAKE_PORT: String(externalFakePort),
    FREEZE_RECOVERY_WINDOW_SECONDS: String(freezeRecoveryWindowSeconds),
    IMAGE_PREFIX: projectName,
    LLM_API_BASE_URL: "http://external-fakes:4000",
    LLM_API_TOKEN: "compose-model-fixture-token",
    LLM_MAX_REQUESTS_PER_CREATION_LINK: "5",
    LLM_MODEL: "fixture-structured-model",
    LLM_REQUEST_TIMEOUT_MS: purpose === "test" ? "500" : "15000",
    LLM_ZERO_RETENTION_DECLARED: "true",
    MASTODON_API_ORIGIN: "http://external-fakes:4000",
    MASTODON_BOT_ACCESS_TOKEN: "compose-bot-token",
    MASTODON_CLIENT_ID: "compose-client",
    MASTODON_CLIENT_SECRET: "compose-client-secret",
    MASTODON_ORIGIN: externalFakeOrigin,
    MASTODON_SYSTEM_TEST_REMOTE_ORIGIN: otherMastodonOrigin,
    MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT_ENABLED: "true",
    MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT_ORIGIN: "http://external-fakes:4000",
    POSTGRES_DB: `lucky_mastodon_${purpose}`,
    POSTGRES_PASSWORD: postgresPassword,
    POSTGRES_PORT: String(postgresPort),
    POSTGRES_USER: `lucky_mastodon_${purpose}`,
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
  commandEnvironment.COMPOSE_ANSI = "never";
  commandEnvironment.COMPOSE_PROGRESS = "plain";

  return {
    applicationVersion,
    artifactDirectory,
    commandEnvironment,
    creationLinkValiditySeconds,
    databaseUrl: `postgresql://${values.POSTGRES_USER}:${postgresPassword}@127.0.0.1:${postgresPort}/${values.POSTGRES_DB}`,
    environmentFile,
    externalFakeOrigin,
    freezeRecoveryWindowSeconds,
    otherMastodonOrigin,
    images: [
      `${projectName}-web:${applicationVersion}`,
      `${projectName}-worker:${applicationVersion}`,
      `${projectName}-external-fakes:${applicationVersion}`,
    ],
    mastodonControlOrigin: externalFakeOrigin,
    postgresDatabase: values.POSTGRES_DB,
    postgresPassword,
    postgresPort,
    postgresUser: values.POSTGRES_USER,
    projectName,
    purpose,
    sourceRevision,
    webOrigin,
  };
}

function requirePositiveSeconds(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new Error(`${field} must be a positive integer.`);
  }
  return value;
}

export function createTestContext(): Promise<ComposeContext> {
  return createComposeContext("test");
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
  context: ComposeContext,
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

export function redact(context: ComposeContext, value: string): string {
  return value.replaceAll(context.postgresPassword, "[REDACTED]");
}
