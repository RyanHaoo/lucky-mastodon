import type { CommandRunner } from "./command.ts";
import type { ComposeContext } from "./context.ts";

const productionServices = ["migrate", "postgres", "web", "worker"] as const;
const systemServices = ["external-fakes", ...productionServices];
const healthyServices = [
  "external-fakes",
  "postgres",
  "web",
  "worker",
] as const;
const modelEnvironmentNames = [
  "LLM_API_BASE_URL",
  "LLM_API_TOKEN",
  "LLM_MODEL",
  "LLM_ZERO_RETENTION_DECLARED",
  "LLM_MAX_REQUESTS_PER_CREATION_LINK",
  "LLM_REQUEST_TIMEOUT_MS",
] as const;
const eventAuthorizationEnvironmentNames = [
  "EVENT_AUTHORIZATION_CHECK_LEAD_TIME_SECONDS",
] as const;
const workerAvailabilityEnvironmentNames = [
  "CREATION_LINK_VALIDITY_SECONDS",
  "FREEZE_RECOVERY_WINDOW_SECONDS",
] as const;
const systemTestRemoteTransportNames = [
  "MASTODON_SYSTEM_TEST_REMOTE_ORIGIN",
  "MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT_ENABLED",
  "MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT_ORIGIN",
] as const;

type ApplicationService = "web" | "worker";

interface ComposeConfig {
  readonly services?: Record<
    string,
    {
      readonly command?: unknown;
      readonly depends_on?: Record<string, unknown>;
      readonly environment?: Record<string, string>;
      readonly healthcheck?: unknown;
    }
  >;
}

async function inspect(
  runner: CommandRunner,
  containerId: string,
  format: string,
): Promise<string> {
  const { stdout } = await runner.runDocker(
    ["inspect", "--format", format, containerId],
    { capture: true },
  );
  return stdout;
}

export async function getContainerId(
  runner: CommandRunner,
  service: string,
): Promise<string> {
  const { stdout } = await runner.runCompose(["ps", "--quiet", service], {
    capture: true,
  });
  if (!stdout) {
    throw new Error(`Compose did not create the ${service} container.`);
  }
  return stdout;
}

export async function waitForHealthy(
  runner: CommandRunner,
  service: string,
  timeoutMilliseconds = 90_000,
): Promise<void> {
  const startedAt = Date.now();
  while (Date.now() - startedAt < timeoutMilliseconds) {
    const containerId = await getContainerId(runner, service);
    const health = await inspect(
      runner,
      containerId,
      "{{.State.Health.Status}}",
    );
    if (health === "healthy") {
      return;
    }
    if (health === "unhealthy") {
      throw new Error(`${service} became unhealthy.`);
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error(`${service} did not become healthy before timeout.`);
}

function assertExactServices(
  actualOutput: string,
  expected: readonly string[],
  description: string,
): void {
  const actual = actualOutput.split(/\r?\n/).filter(Boolean).sort();
  const sortedExpected = [...expected].sort();
  if (JSON.stringify(actual) !== JSON.stringify(sortedExpected)) {
    throw new Error(
      `${description} services are ${actual.join(", ")}; expected ${sortedExpected.join(", ")}.`,
    );
  }
}

export async function verifyServiceDefinitions(
  runner: CommandRunner,
): Promise<void> {
  const workerAvailabilityEnvironment = {
    CREATION_LINK_VALIDITY_SECONDS: String(
      runner.context.creationLinkValiditySeconds,
    ),
    FREEZE_RECOVERY_WINDOW_SECONDS: String(
      runner.context.freezeRecoveryWindowSeconds,
    ),
  } as const;
  const base = await runner.runBaseCompose(["config", "--services"], {
    capture: true,
  });
  assertExactServices(base.stdout, productionServices, "Production Compose");

  const system = await runner.runCompose(["config", "--services"], {
    capture: true,
  });
  assertExactServices(system.stdout, systemServices, "System test Compose");

  const baseConfigResult = await runner.runBaseCompose(
    ["config", "--format", "json"],
    { capture: true },
  );
  const systemConfigResult = await runner.runCompose(
    ["config", "--format", "json"],
    { capture: true },
  );
  const baseConfig = JSON.parse(baseConfigResult.stdout) as ComposeConfig;
  const systemConfig = JSON.parse(systemConfigResult.stdout) as ComposeConfig;
  const baseWorker = baseConfig.services?.worker;
  const systemWorker = systemConfig.services?.worker;
  if (!baseWorker || !systemWorker) {
    throw new Error(
      "Compose configuration does not define the Worker service.",
    );
  }
  for (const worker of [baseWorker, systemWorker]) {
    const randomnessSetting = Object.keys(worker.environment ?? {}).find(
      (name) => name.startsWith("PUBLIC_RANDOMNESS"),
    );
    if (randomnessSetting) {
      throw new Error(
        `Worker Compose environment unexpectedly exposes ${randomnessSetting}.`,
      );
    }
    for (const [name, expected] of Object.entries(
      workerAvailabilityEnvironment,
    )) {
      if (worker.environment?.[name] !== expected) {
        throw new Error(
          `Worker Compose environment ${name} is ${String(worker.environment?.[name])}; expected ${expected}.`,
        );
      }
    }
  }
  for (const [description, config] of [
    ["Production Compose", baseConfig],
    ["System test Compose", systemConfig],
  ] as const) {
    const webEnvironment = config.services?.web?.environment ?? {};
    const missingEventAuthorizationSetting =
      eventAuthorizationEnvironmentNames.find(
        (name) => !(name in webEnvironment),
      );
    if (missingEventAuthorizationSetting) {
      throw new Error(
        `${description} web service is missing ${missingEventAuthorizationSetting}.`,
      );
    }
    const missingWebSetting = modelEnvironmentNames.find(
      (name) => !(name in webEnvironment),
    );
    if (missingWebSetting) {
      throw new Error(
        `${description} web service is missing ${missingWebSetting}.`,
      );
    }

    for (const [service, definition] of Object.entries(config.services ?? {})) {
      if (service === "web") continue;
      const exposedEventAuthorizationSetting =
        eventAuthorizationEnvironmentNames.find(
          (name) => name in (definition.environment ?? {}),
        );
      if (exposedEventAuthorizationSetting) {
        throw new Error(
          `${description} ${service} service unexpectedly receives ${exposedEventAuthorizationSetting}.`,
        );
      }
      const exposedSetting = modelEnvironmentNames.find(
        (name) => name in (definition.environment ?? {}),
      );
      if (exposedSetting) {
        throw new Error(
          `${description} ${service} service unexpectedly receives ${exposedSetting}.`,
        );
      }
    }

    for (const service of ["web", "migrate", "postgres"] as const) {
      for (const name of workerAvailabilityEnvironmentNames) {
        if (name in (config.services?.[service]?.environment ?? {})) {
          throw new Error(
            `${description} ${service} unexpectedly receives ${name}.`,
          );
        }
      }
    }

    for (const service of ["web", "worker", "postgres"] as const) {
      const healthcheck = JSON.stringify(
        config.services?.[service]?.healthcheck ?? null,
      );
      if (/LLM_|model|external-fakes|MASTODON_API_ORIGIN/i.test(healthcheck)) {
        throw new Error(
          `${description} ${service} healthcheck unexpectedly probes a business dependency.`,
        );
      }
    }
  }
  for (const service of ["web", "worker"] as const) {
    const productionEnvironment =
      baseConfig.services?.[service]?.environment ?? {};
    const leakedTestSetting = systemTestRemoteTransportNames.find(
      (name) => name in productionEnvironment,
    );
    if (leakedTestSetting) {
      throw new Error(
        `Production Compose ${service} unexpectedly exposes ${leakedTestSetting}.`,
      );
    }
    const systemEnvironment =
      systemConfig.services?.[service]?.environment ?? {};
    if (
      systemEnvironment.MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT_ENABLED !==
        "true" ||
      systemEnvironment.MASTODON_SYSTEM_TEST_REMOTE_ORIGIN !==
        "https://organizer.other.test" ||
      systemEnvironment.MASTODON_SYSTEM_TEST_REMOTE_TRANSPORT_ORIGIN !==
        "http://external-fakes:4000"
    ) {
      throw new Error(
        `System test ${service} does not have the exact guarded remote transport mapping.`,
      );
    }
  }
  if (
    systemConfig.services?.web?.environment?.LLM_API_BASE_URL !==
    "http://external-fakes:4000/model/v1"
  ) {
    throw new Error(
      "System test web service does not use the private model fake origin.",
    );
  }
  if ("external-fakes" in (systemConfig.services?.web?.depends_on ?? {})) {
    throw new Error(
      "System test web service unexpectedly treats the model fake as a startup dependency.",
    );
  }
  if (baseWorker.command !== null && baseWorker.command !== undefined) {
    throw new Error(
      "Production Compose unexpectedly overrides the Worker command.",
    );
  }
  const expectedSystemCommand = [
    "node",
    "index.cjs",
    "--use-system-test-randomness",
  ];
  if (
    JSON.stringify(systemWorker.command) !==
    JSON.stringify(expectedSystemCommand)
  ) {
    throw new Error(
      `System test Worker command is ${JSON.stringify(systemWorker.command)}; expected ${JSON.stringify(expectedSystemCommand)}.`,
    );
  }
}

export async function verifyModelFakePrivacyState(
  externalFakeOrigin: string,
  expectedRequestCount: number,
): Promise<void> {
  const response = await fetch(
    new URL("/model/__test/state", externalFakeOrigin),
  );
  if (!response.ok) {
    throw new Error(`Model fake state returned ${response.status}.`);
  }
  const state = (await response.json()) as Record<string, unknown>;
  const keys = Object.keys(state).sort();
  const expectedKeys = [
    "delayMs",
    "invalidEnvelopeCount",
    "requestCount",
    "scenario",
  ];
  if (JSON.stringify(keys) !== JSON.stringify(expectedKeys)) {
    throw new Error(
      `Model fake state exposes unexpected retained fields: ${keys.join(", ")}.`,
    );
  }
  if (state.requestCount !== expectedRequestCount) {
    throw new Error(
      `Model fake recorded ${String(state.requestCount)} requests; expected ${expectedRequestCount}.`,
    );
  }
  if (state.invalidEnvelopeCount !== 0) {
    throw new Error(
      `Model fake rejected ${String(state.invalidEnvelopeCount)} request envelopes.`,
    );
  }
}

export function assertProtectedValuesAbsent(
  description: string,
  text: string,
  protectedValues: readonly string[],
): void {
  const leaked = protectedValues.find(
    (value) => value.length > 0 && text.includes(value),
  );
  if (leaked) {
    throw new Error(`${description} contains protected event data.`);
  }
}

const protectedDiagnosticValues = [
  "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=",
  "compose-bot-token",
  "compose-client-secret",
  "compose-model-fixture-token",
  "fake-organizer-access-token",
  "fake-authorization-code",
  "奖品详情",
  "participant_one",
  "participant_two",
  "participant_three",
  "participant_four",
  "organizer@",
  "/users/organizer",
  "giveaway</p>",
] as const;

const protectedDiagnosticPatterns = [
  /\/api\/auth\/mastodon\/callback\?[^\s]*\b(?:code|state|error)=/iu,
  /[?&](?:code|state)=[^\s&]+/iu,
  /(?:callback|redirect_uri)=[^\s&]+/iu,
] as const;

export function assertDiagnosticContentSafe(
  description: string,
  text: string,
  additionalProtectedValues: readonly string[] = [],
): void {
  assertProtectedValuesAbsent(description, text, [
    ...protectedDiagnosticValues,
    ...additionalProtectedValues,
  ]);
  if (protectedDiagnosticPatterns.some((pattern) => pattern.test(text))) {
    throw new Error(`${description} contains protected event data.`);
  }
}

export async function verifyComposeLogsContainNoProtectedValues(
  runner: CommandRunner,
  context: ComposeContext,
): Promise<void> {
  const logs = await runner.runCompose(["logs", "--no-color"], {
    capture: true,
  });
  assertDiagnosticContentSafe(
    "Compose logs",
    `${logs.stdout}\n${logs.stderr}`,
    [context.postgresPassword],
  );
}

export async function verifyRecoveryDiagnostics(
  runner: CommandRunner,
  context: ComposeContext,
): Promise<void> {
  const { stdout } = await runner.runCompose(
    [
      "exec",
      "--no-TTY",
      "postgres",
      "psql",
      "--username",
      context.postgresUser,
      "--dbname",
      context.postgresDatabase,
      "--tuples-only",
      "--no-align",
      "--command",
      `SELECT json_build_object(
        'queueBacklog', (
          SELECT count(*) FROM pgboss.job
           WHERE name = 'lucky_mastodon_work'
             AND state IN ('created', 'retry', 'active')
        ),
        'failedJobs', (
          SELECT count(*) FROM pgboss.job
           WHERE name = 'lucky_mastodon_work' AND state = 'failed'
        ),
        'deadLetters', (
          SELECT count(*) FROM pgboss.job
           WHERE name = 'lucky_mastodon_dead_letter'
             AND state <> 'completed'
        ),
        'publicationUncertainty', (
          SELECT count(*) FROM bot_publications
           WHERE state IN ('ambiguous', 'deferred')
        ),
        'activeRecoveries', (
          SELECT count(*) FROM instance_operation_recoveries
           WHERE state IN ('waiting', 'probing')
        )
      );`,
    ],
    { capture: true },
  );
  assertDiagnosticContentSafe("Recovery diagnostics", stdout, [
    context.postgresPassword,
  ]);
  const diagnostics = JSON.parse(stdout) as Record<string, unknown>;
  for (const key of [
    "queueBacklog",
    "failedJobs",
    "deadLetters",
    "publicationUncertainty",
    "activeRecoveries",
  ]) {
    if (
      typeof diagnostics[key] !== "number" ||
      !Number.isSafeInteger(diagnostics[key]) ||
      diagnostics[key] < 0
    ) {
      throw new Error(`Recovery diagnostic ${key} is invalid.`);
    }
  }
  if (diagnostics.failedJobs !== 0 || diagnostics.deadLetters !== 0) {
    throw new Error("Recovery diagnostics contain failed or dead-letter jobs.");
  }
  if (diagnostics.publicationUncertainty !== 0) {
    throw new Error("Recovery diagnostics contain unresolved publications.");
  }
  console.info(
    JSON.stringify({ event: "recovery_diagnostics", ...diagnostics }),
  );
}

export async function runMigrationAndVerify(
  runner: CommandRunner,
  context: ComposeContext,
): Promise<void> {
  await runner.runCompose([
    "up",
    "--detach",
    "--no-build",
    "--no-deps",
    "migrate",
  ]);

  const { stdout: migrationContainerId } = await runner.runCompose(
    ["ps", "--all", "--quiet", "migrate"],
    { capture: true },
  );
  if (!migrationContainerId) {
    throw new Error("Compose did not retain the completed migrate container.");
  }

  const startedAt = Date.now();
  while (Date.now() - startedAt < 90_000) {
    const status = await inspect(
      runner,
      migrationContainerId,
      "{{.State.Status}}",
    );
    if (status === "exited") {
      const exitCode = await inspect(
        runner,
        migrationContainerId,
        "{{.State.ExitCode}}",
      );
      if (exitCode !== "0") {
        throw new Error(`The migrate service exited with ${exitCode}.`);
      }
      break;
    }
    if (status === "dead") {
      throw new Error("The migrate service entered the dead state.");
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 500));
  }
  const finalStatus = await inspect(
    runner,
    migrationContainerId,
    "{{.State.Status}}",
  );
  if (finalStatus !== "exited") {
    throw new Error("The migrate service did not finish before timeout.");
  }

  await verifyHardenedContainer(runner, migrationContainerId, [
    `${context.projectName}_database`,
  ]);

  const { stdout } = await runner.runCompose(
    [
      "exec",
      "--no-TTY",
      "postgres",
      "psql",
      "--username",
      context.postgresUser,
      "--dbname",
      context.postgresDatabase,
      "--tuples-only",
      "--no-align",
      "--command",
      "SELECT count(*) FROM drizzle.__drizzle_migrations;",
    ],
    { capture: true },
  );
  const migrationCount = Number.parseInt(stdout, 10);
  if (!Number.isInteger(migrationCount) || migrationCount < 1) {
    throw new Error(
      `Migration history count is ${stdout}, expected at least one.`,
    );
  }
}

async function verifySingleNodeProcess(
  runner: CommandRunner,
  containerId: string,
  service: ApplicationService,
): Promise<void> {
  const { stdout } = await runner.runDocker(
    ["top", containerId, "-eo", "pid,comm,args"],
    { capture: true },
  );
  const entrypointPattern =
    service === "web" ? /(?:server\.js|next-server)/ : /index\.cjs/;
  const applicationProcesses = stdout
    .split(/\r?\n/)
    .slice(1)
    .filter(
      (line) => !line.includes("docker-init") && entrypointPattern.test(line),
    );
  if (applicationProcesses.length !== 1) {
    throw new Error(
      `${service} has ${applicationProcesses.length} application processes, expected one.`,
    );
  }
}

async function verifyHardenedContainer(
  runner: CommandRunner,
  containerId: string,
  expectedNetworks: readonly string[],
): Promise<void> {
  const readOnly = await inspect(
    runner,
    containerId,
    "{{.HostConfig.ReadonlyRootfs}}",
  );
  if (readOnly !== "true") {
    throw new Error(
      "A hardened container does not use a read-only root filesystem.",
    );
  }

  const droppedCapabilities = JSON.parse(
    await inspect(runner, containerId, "{{json .HostConfig.CapDrop}}"),
  ) as string[];
  if (!droppedCapabilities.includes("ALL")) {
    throw new Error(
      "A hardened container does not drop all Linux capabilities.",
    );
  }

  const securityOptions = JSON.parse(
    await inspect(runner, containerId, "{{json .HostConfig.SecurityOpt}}"),
  ) as string[];
  if (
    !securityOptions.some((option) => option.startsWith("no-new-privileges"))
  ) {
    throw new Error(
      "A hardened container does not prevent privilege escalation.",
    );
  }

  const networks = Object.keys(
    JSON.parse(
      await inspect(runner, containerId, "{{json .NetworkSettings.Networks}}"),
    ) as Record<string, unknown>,
  ).sort();
  const expected = [...expectedNetworks].sort();
  if (JSON.stringify(networks) !== JSON.stringify(expected)) {
    throw new Error(
      `Container networks are ${networks.join(", ")}; expected ${expected.join(", ")}.`,
    );
  }
}

function requireContainerId(
  containerIds: ReadonlyMap<string, string>,
  service: string,
): string {
  const containerId = containerIds.get(service);
  if (!containerId) {
    throw new Error(`The ${service} container ID was not recorded.`);
  }
  return containerId;
}

export async function verifyOperationalStack(
  runner: CommandRunner,
  context: ComposeContext,
): Promise<string> {
  const containerIds = new Map<string, string>();
  for (const service of healthyServices) {
    const containerId = await getContainerId(runner, service);
    containerIds.set(service, containerId);
    const health = await inspect(
      runner,
      containerId,
      "{{.State.Health.Status}}",
    );
    if (health !== "healthy") {
      throw new Error(`${service} health is ${health}, expected healthy.`);
    }
  }

  const webImageId = await inspect(
    runner,
    requireContainerId(containerIds, "web"),
    "{{.Image}}",
  );
  const workerImageId = await inspect(
    runner,
    requireContainerId(containerIds, "worker"),
    "{{.Image}}",
  );
  if (webImageId === workerImageId) {
    throw new Error("Web and Worker containers unexpectedly use one image.");
  }

  for (const service of ["web", "worker"] as const) {
    const containerId = requireContainerId(containerIds, service);
    const version = await inspect(
      runner,
      containerId,
      '{{index .Config.Labels "org.opencontainers.image.version"}}',
    );
    const revision = await inspect(
      runner,
      containerId,
      '{{index .Config.Labels "org.opencontainers.image.revision"}}',
    );
    if (
      version !== context.applicationVersion ||
      revision !== context.sourceRevision
    ) {
      throw new Error(
        `${service} image metadata is ${version}/${revision}, expected ${context.applicationVersion}/${context.sourceRevision}.`,
      );
    }
    await verifyHardenedContainer(runner, containerId, [
      `${context.projectName}_application`,
      `${context.projectName}_database`,
    ]);
    await verifySingleNodeProcess(runner, containerId, service);
  }

  await verifyHardenedContainer(
    runner,
    requireContainerId(containerIds, "external-fakes"),
    [`${context.projectName}_application`],
  );
  await runner.runCompose(
    [
      "exec",
      "--no-TTY",
      "external-fakes",
      "node",
      "-e",
      "const { existsSync } = require('node:fs'); process.exit(existsSync('/app/main.cjs') && !existsSync('/app/node_modules') ? 0 : 1)",
    ],
    { capture: true },
  );

  const workerPorts = JSON.parse(
    await inspect(
      runner,
      requireContainerId(containerIds, "worker"),
      "{{json .NetworkSettings.Ports}}",
    ),
  ) as Record<string, unknown>;
  if (workerPorts["3001/tcp"] !== null) {
    throw new Error("The Worker health port is unexpectedly published.");
  }

  const { stdout: publishedWebPort } = await runner.runCompose(
    ["port", "web", "3000"],
    { capture: true },
  );
  const portMatch = publishedWebPort.match(/:(\d+)$/);
  if (!portMatch) {
    throw new Error(`Could not parse the web port from ${publishedWebPort}.`);
  }
  const webOrigin = `http://127.0.0.1:${portMatch[1]}`;

  const webHealthResponse = await fetch(`${webOrigin}/api/health/live`);
  if (!webHealthResponse.ok) {
    throw new Error(`Web liveness returned ${webHealthResponse.status}.`);
  }
  const webHealth = (await webHealthResponse.json()) as {
    service?: unknown;
    status?: unknown;
  };
  if (webHealth.service !== "web" || webHealth.status !== "ok") {
    throw new Error("Web liveness returned an unexpected payload.");
  }

  const { stdout: workerHealthOutput } = await runner.runCompose(
    [
      "exec",
      "--no-TTY",
      "worker",
      "node",
      "-e",
      "fetch('http://127.0.0.1:3001/health/live').then(async (response) => { if (!response.ok) process.exit(1); console.log(await response.text()); }).catch(() => process.exit(1))",
    ],
    { capture: true },
  );
  const workerHealth = JSON.parse(workerHealthOutput) as {
    service?: unknown;
    status?: unknown;
  };
  if (workerHealth.service !== "worker" || workerHealth.status !== "ok") {
    throw new Error("Worker liveness returned an unexpected payload.");
  }

  await runner.runCompose(
    [
      "exec",
      "--no-TTY",
      "worker",
      "node",
      "-e",
      "fetch('http://external-fakes:4000/health/live').then((response) => process.exit(response.ok ? 0 : 1)).catch(() => process.exit(1))",
    ],
    { capture: true },
  );

  return webOrigin;
}

export async function verifyWorkerLifecycle(
  runner: CommandRunner,
): Promise<void> {
  const workerContainerId = await getContainerId(runner, "worker");
  await runner.runCompose(["stop", "worker"]);
  const { stdout: workerLogs } = await runner.runCompose(
    ["logs", "--no-color", "worker"],
    { capture: true },
  );
  if (
    !workerLogs.includes("Worker received SIGTERM; shutting down.") ||
    !workerLogs.includes("Worker stopped.")
  ) {
    throw new Error("Worker logs do not confirm graceful shutdown.");
  }

  await runner.runDocker(["start", workerContainerId]);
  await waitForHealthy(runner, "worker");
  await verifySingleNodeProcess(
    runner,
    await getContainerId(runner, "worker"),
    "worker",
  );

  const { stdout: migrationLogs } = await runner.runCompose(
    ["logs", "--no-color", "migrate"],
    { capture: true },
  );
  const completedMigrations = migrationLogs.match(
    /Database migrations complete;/g,
  );
  if (completedMigrations?.length !== 1) {
    throw new Error(
      `The migrate service completed ${completedMigrations?.length ?? 0} times; expected once.`,
    );
  }
}
