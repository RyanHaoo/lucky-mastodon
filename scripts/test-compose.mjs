import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const projectDirectory = fileURLToPath(new URL("..", import.meta.url));
const composeFile = fileURLToPath(new URL("../compose.yaml", import.meta.url));
const projectName = `lucky-mastodon-test-${process.pid}-${randomUUID().slice(0, 8)}`;
const applicationVersion = `test-${randomUUID().slice(0, 8)}`;
const sourceRevision = randomUUID().replaceAll("-", "");
const webImage = `${projectName}-web:${applicationVersion}`;
const workerImage = `${projectName}-worker:${applicationVersion}`;
const expectedServices = ["postgres", "web", "worker"];
const commandEnvironment = {
  ...process.env,
  APP_VERSION: applicationVersion,
  IMAGE_PREFIX: projectName,
  POSTGRES_DB: "lucky_mastodon_test",
  POSTGRES_PASSWORD: "compose-test-password",
  POSTGRES_USER: "lucky_mastodon_test",
  SOURCE_REVISION: sourceRevision,
  WEB_PORT: "0",
};
delete commandEnvironment.COMPOSE_FILE;
delete commandEnvironment.COMPOSE_PROFILES;
delete commandEnvironment.COMPOSE_PROJECT_NAME;

let activeChild;
let activeChildIgnoresSignal = false;
let receivedSignal;

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    receivedSignal ??= signal;
    if (!activeChildIgnoresSignal) {
      activeChild?.kill(signal);
    }
  });
}

function runDocker(arguments_, options = {}) {
  const {
    allowFailure = false,
    capture = false,
    ignoreSignal = false,
  } = options;

  if (receivedSignal && !ignoreSignal) {
    return Promise.reject(new Error(`Interrupted by ${receivedSignal}.`));
  }

  return new Promise((resolve, reject) => {
    const child = spawn("docker", arguments_, {
      cwd: projectDirectory,
      env: commandEnvironment,
      stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    });
    activeChild = child;
    activeChildIgnoresSignal = ignoreSignal;

    let stderr = "";
    let stdout = "";

    if (capture) {
      child.stdout.setEncoding("utf8");
      child.stderr.setEncoding("utf8");
      child.stdout.on("data", (chunk) => {
        stdout += chunk;
      });
      child.stderr.on("data", (chunk) => {
        stderr += chunk;
      });
    }

    child.on("error", (error) => {
      if (activeChild === child) {
        activeChild = undefined;
        activeChildIgnoresSignal = false;
      }
      reject(error);
    });
    child.on("close", (code) => {
      if (activeChild === child) {
        activeChild = undefined;
        activeChildIgnoresSignal = false;
      }

      if (code === 0 || allowFailure) {
        resolve({ code, stderr: stderr.trim(), stdout: stdout.trim() });
        return;
      }

      const detail = stderr.trim() ? `\n${stderr.trim()}` : "";
      reject(
        new Error(
          `docker ${arguments_.join(" ")} exited with ${code}.${detail}`,
        ),
      );
    });
  });
}

function runCompose(arguments_, options) {
  return runDocker(
    [
      "compose",
      "--file",
      composeFile,
      "--project-name",
      projectName,
      ...arguments_,
    ],
    options,
  );
}

async function getContainerId(service) {
  const { stdout } = await runCompose(["ps", "--quiet", service], {
    capture: true,
  });

  if (!stdout) {
    throw new Error(`Compose did not create the ${service} container.`);
  }

  return stdout;
}

async function inspect(containerId, format) {
  const { stdout } = await runDocker(
    ["inspect", "--format", format, containerId],
    { capture: true },
  );
  return stdout;
}

async function waitForHealthy(service, timeoutMilliseconds = 60_000) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMilliseconds) {
    const containerId = await getContainerId(service);
    const health = await inspect(containerId, "{{.State.Health.Status}}");
    if (health === "healthy") {
      return;
    }
    if (health === "unhealthy") {
      throw new Error(`${service} became unhealthy.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }

  throw new Error(`${service} did not become healthy within 60 seconds.`);
}

async function verifySingleNodeProcess(containerId, service) {
  const { stdout } = await runDocker(
    ["top", containerId, "-eo", "pid,comm,args"],
    { capture: true },
  );
  const entrypointPattern =
    service === "web" ? /(?:server\.js|next-server)/ : /index\.js/;
  const applicationProcesses = stdout
    .split(/\r?\n/)
    .slice(1)
    .filter(
      (line) => !line.includes("docker-init") && entrypointPattern.test(line),
    );

  if (applicationProcesses.length !== 1) {
    throw new Error(
      `${service} has ${applicationProcesses.length} application entrypoint processes, expected one.`,
    );
  }
}

async function verifyStack() {
  const containerIds = new Map();

  for (const service of expectedServices) {
    const containerId = await getContainerId(service);
    containerIds.set(service, containerId);

    const health = await inspect(containerId, "{{.State.Health.Status}}");
    if (health !== "healthy") {
      throw new Error(`${service} health is ${health}, expected healthy.`);
    }
  }

  const webImageId = await inspect(containerIds.get("web"), "{{.Image}}");
  const workerImageId = await inspect(containerIds.get("worker"), "{{.Image}}");
  if (webImageId === workerImageId) {
    throw new Error("Web and Worker containers unexpectedly use one image.");
  }

  for (const service of ["web", "worker"]) {
    const containerId = containerIds.get(service);
    const version = await inspect(
      containerId,
      '{{index .Config.Labels "org.opencontainers.image.version"}}',
    );
    const revision = await inspect(
      containerId,
      '{{index .Config.Labels "org.opencontainers.image.revision"}}',
    );
    if (version !== applicationVersion || revision !== sourceRevision) {
      throw new Error(
        `${service} image metadata is ${version}/${revision}, expected ${applicationVersion}/${sourceRevision}.`,
      );
    }

    await verifySingleNodeProcess(containerId, service);
  }

  const workerPorts = JSON.parse(
    await inspect(
      containerIds.get("worker"),
      "{{json .NetworkSettings.Ports}}",
    ),
  );
  if (workerPorts["3001/tcp"] !== null) {
    throw new Error("The Worker health port is unexpectedly published.");
  }

  const { stdout: publishedWebPort } = await runCompose(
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
  const webHealth = await webHealthResponse.json();
  if (webHealth.service !== "web" || webHealth.status !== "ok") {
    throw new Error("Web liveness returned an unexpected payload.");
  }

  const pageResponse = await fetch(`${webOrigin}/zh-CN`);
  if (!pageResponse.ok) {
    throw new Error(`Localized page returned ${pageResponse.status}.`);
  }

  const { stdout: workerHealthOutput } = await runCompose(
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
  const workerHealth = JSON.parse(workerHealthOutput);
  if (workerHealth.service !== "worker" || workerHealth.status !== "ok") {
    throw new Error("Worker liveness returned an unexpected payload.");
  }

  await runCompose(["stop", "worker"]);
  const { stdout: workerLogs } = await runCompose(
    ["logs", "--no-color", "worker"],
    { capture: true },
  );
  if (
    !workerLogs.includes("Worker received SIGTERM; shutting down.") ||
    !workerLogs.includes("Worker stopped.")
  ) {
    throw new Error("Worker logs do not confirm graceful shutdown.");
  }

  await runCompose(["start", "worker"]);
  await waitForHealthy("worker");
  await verifySingleNodeProcess(await getContainerId("worker"), "worker");

  console.info("Compose verification passed for postgres, web, and worker.");
}

let failure;

try {
  await runCompose(["build", "web", "worker"]);
  await runCompose([
    "up",
    "--detach",
    "--no-build",
    "--wait",
    "--wait-timeout",
    "180",
  ]);
  await verifyStack();
} catch (error) {
  failure = error;
  console.error("Compose verification failed.");
  await runCompose(["ps"], {
    allowFailure: true,
    ignoreSignal: true,
  });
  await runCompose(["logs", "--no-color", "--tail", "100"], {
    allowFailure: true,
    ignoreSignal: true,
  });
} finally {
  try {
    await runCompose(
      ["down", "--volumes", "--remove-orphans", "--timeout", "10"],
      { ignoreSignal: true },
    );
  } catch (error) {
    failure ??= error;
    console.error("Compose teardown failed.", error);
  }

  for (const image of [webImage, workerImage]) {
    const imageRemoval = await runDocker(["image", "remove", image], {
      allowFailure: true,
      capture: true,
      ignoreSignal: true,
    });
    if (imageRemoval.code !== 0) {
      failure ??= new Error(`Could not remove test image ${image}.`);
      console.error(`Could not remove test image ${image}.`);
    }
  }
}

if (receivedSignal) {
  console.error(`Compose test interrupted by ${receivedSignal}.`);
  process.exitCode = receivedSignal === "SIGINT" ? 130 : 143;
} else if (failure) {
  console.error(failure);
  process.exitCode = 1;
}
