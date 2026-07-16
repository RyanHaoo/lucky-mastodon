import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

const projectDirectory = fileURLToPath(new URL("..", import.meta.url));
const composeFile = fileURLToPath(new URL("../compose.yaml", import.meta.url));
const projectName = `lucky-mastodon-test-${process.pid}-${randomUUID().slice(0, 8)}`;
const applicationImage = `${projectName}:local`;
const expectedServices = ["postgres", "web", "worker"];
const commandEnvironment = {
  ...process.env,
  APP_IMAGE: applicationImage,
  POSTGRES_DB: "lucky_mastodon_test",
  POSTGRES_PASSWORD: "compose-test-password",
  POSTGRES_USER: "lucky_mastodon_test",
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

  const webImage = await inspect(containerIds.get("web"), "{{.Image}}");
  const workerImage = await inspect(containerIds.get("worker"), "{{.Image}}");
  if (webImage !== workerImage) {
    throw new Error("Web and Worker containers do not use the same image.");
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

  console.info("Compose verification passed for postgres, web, and worker.");
}

let failure;

try {
  await runCompose(["build", "web"]);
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

  const imageRemoval = await runDocker(["image", "remove", applicationImage], {
    allowFailure: true,
    capture: true,
    ignoreSignal: true,
  });
  if (imageRemoval.code !== 0) {
    failure ??= new Error(`Could not remove test image ${applicationImage}.`);
    console.error(`Could not remove test image ${applicationImage}.`);
  }
}

if (receivedSignal) {
  console.error(`Compose test interrupted by ${receivedSignal}.`);
  process.exitCode = receivedSignal === "SIGINT" ? 130 : 143;
} else if (failure) {
  console.error(failure);
  process.exitCode = 1;
}
