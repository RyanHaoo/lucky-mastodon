#!/usr/bin/env node

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

const remoteDeploy = `set -euo pipefail
incoming=$1
remote_directory=$2
compose_project=$3

cleanup() {
  rm -f -- "$incoming/images.tar" "$incoming/compose.yaml" "$incoming/.env.release" "$incoming/.env.staging"
  rmdir -- "$incoming" 2>/dev/null || true
}
trap cleanup EXIT

docker load --input "$incoming/images.tar"

candidate=(docker compose --project-name "$compose_project" --env-file "$incoming/.env.staging" --env-file "$incoming/.env.release" --file "$incoming/compose.yaml")
"\${candidate[@]}" config --quiet
"\${candidate[@]}" run --rm --no-deps --interactive=false --no-TTY worker node /app/index.cjs --check-public-randomness
"\${candidate[@]}" run --rm --no-deps --interactive=false --no-TTY worker node /app/index.cjs --check-configured-mastodon

install -m 600 "$incoming/.env.staging" "$remote_directory/.env"
install -m 644 "$incoming/.env.release" "$remote_directory/.env.release"
install -m 644 "$incoming/compose.yaml" "$remote_directory/compose.yaml"

cd "$remote_directory"
compose=(docker compose --project-name "$compose_project" --env-file .env --env-file .env.release --file compose.yaml)
"\${compose[@]}" up --detach --no-build --wait --wait-timeout 120 postgres
"\${compose[@]}" run --rm --no-deps --interactive=false --no-TTY migrate
"\${compose[@]}" up --detach --no-build --no-deps --remove-orphans --wait --wait-timeout 120 web worker
"\${compose[@]}" ps
`;

function run(command, arguments_, options = {}) {
  const result = spawnSync(command, arguments_, {
    cwd: repositoryRoot,
    input: options.input,
    stdio: options.input
      ? ["pipe", "inherit", "inherit"]
      : ["ignore", "inherit", "inherit"],
  });
  if (result.error && !options.allowFailure) throw result.error;
  if (result.status !== 0 && !options.allowFailure) {
    throw new Error(`${command} exited with code ${result.status}.`);
  }
}

function readArguments(arguments_) {
  let releaseDirectory;
  let environmentFile = ".env.staging";

  for (let index = 0; index < arguments_.length; index++) {
    const argument = arguments_[index];
    if (argument === "--env") {
      environmentFile = arguments_[++index];
      if (!environmentFile) throw new Error("--env requires a file path.");
    } else if (!argument.startsWith("-") && !releaseDirectory) {
      releaseDirectory = argument;
    } else {
      throw new Error(
        "Usage: npm run deploy:staging -- <release-directory> [--env .env.staging]",
      );
    }
  }
  if (!releaseDirectory) {
    throw new Error(
      "Usage: npm run deploy:staging -- <release-directory> [--env .env.staging]",
    );
  }

  return {
    environmentFile: path.resolve(repositoryRoot, environmentFile),
    releaseDirectory: path.resolve(repositoryRoot, releaseDirectory),
  };
}

function readDotEnv(file) {
  if (!existsSync(file)) throw new Error(`File not found: ${file}`);
  return parseEnv(readFileSync(file, "utf8"));
}

function requireValues(values, names, source) {
  for (const name of names) {
    if (!values[name]) throw new Error(`${name} must be set in ${source}.`);
  }
}

async function main() {
  const { environmentFile, releaseDirectory } = readArguments(
    process.argv.slice(2),
  );
  const files = {
    archive: path.join(releaseDirectory, "images.tar"),
    compose: path.join(releaseDirectory, "compose.yaml"),
    releaseEnvironment: path.join(releaseDirectory, ".env.release"),
  };
  for (const file of Object.values(files)) {
    if (!existsSync(file)) throw new Error(`Release file not found: ${file}`);
  }

  const environment = readDotEnv(environmentFile);
  const release = readDotEnv(files.releaseEnvironment);
  requireValues(
    environment,
    [
      "STAGING_SSH_TARGET",
      "STAGING_REMOTE_DIRECTORY",
      "STAGING_COMPOSE_PROJECT",
      "WEB_BIND_ADDRESS",
      "WEB_PORT",
      "IMAGE_PREFIX",
      "APP_ORIGIN",
      "MASTODON_ORIGIN",
      "MASTODON_CLIENT_ID",
      "MASTODON_CLIENT_SECRET",
      "MASTODON_BOT_ACCESS_TOKEN",
      "CREDENTIAL_ENCRYPTION_KEY",
      "POSTGRES_PASSWORD",
    ],
    environmentFile,
  );
  requireValues(
    release,
    ["APP_VERSION", "SOURCE_REVISION"],
    files.releaseEnvironment,
  );

  if (environment.WEB_BIND_ADDRESS !== "127.0.0.1") {
    throw new Error("WEB_BIND_ADDRESS must remain 127.0.0.1 for staging.");
  }
  if (!/^[A-Za-z0-9._@-]+$/.test(environment.STAGING_SSH_TARGET)) {
    throw new Error("STAGING_SSH_TARGET contains unsupported characters.");
  }
  if (
    !/^\/[A-Za-z0-9._/-]+$/.test(environment.STAGING_REMOTE_DIRECTORY) ||
    environment.STAGING_REMOTE_DIRECTORY.split("/").includes("..")
  ) {
    throw new Error("STAGING_REMOTE_DIRECTORY must be a simple absolute path.");
  }
  if (!/^[a-z0-9][a-z0-9_-]+$/.test(environment.STAGING_COMPOSE_PROJECT)) {
    throw new Error("STAGING_COMPOSE_PROJECT contains unsupported characters.");
  }
  if (!/^[A-Za-z0-9._-]+$/.test(release.APP_VERSION)) {
    throw new Error("APP_VERSION contains unsupported characters.");
  }

  const healthUrl = new URL("/api/health/live", environment.APP_ORIGIN);
  const target = environment.STAGING_SSH_TARGET;
  const incoming = `${environment.STAGING_REMOTE_DIRECTORY}/.incoming-${release.APP_VERSION}-${randomUUID()}`;
  let remotePrepared = false;

  try {
    run("ssh", [
      "-o",
      "BatchMode=yes",
      target,
      `test -d '${environment.STAGING_REMOTE_DIRECTORY}' && test -w '${environment.STAGING_REMOTE_DIRECTORY}' && umask 077 && mkdir '${incoming}'`,
    ]);
    remotePrepared = true;

    run("scp", [
      "-q",
      files.archive,
      files.compose,
      files.releaseEnvironment,
      `${target}:${incoming}/`,
    ]);
    run("scp", ["-q", environmentFile, `${target}:${incoming}/.env.staging`]);

    run(
      "ssh",
      [
        "-o",
        "BatchMode=yes",
        target,
        "bash",
        "-s",
        "--",
        incoming,
        environment.STAGING_REMOTE_DIRECTORY,
        environment.STAGING_COMPOSE_PROJECT,
      ],
      { input: remoteDeploy },
    );
    remotePrepared = false;
  } finally {
    if (remotePrepared) {
      run(
        "ssh",
        [
          "-o",
          "BatchMode=yes",
          target,
          `rm -f -- '${incoming}/images.tar' '${incoming}/compose.yaml' '${incoming}/.env.release' '${incoming}/.env.staging'; rmdir -- '${incoming}' 2>/dev/null || true`,
        ],
        { allowFailure: true },
      );
    }
  }

  const response = await fetch(healthUrl, {
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    throw new Error(`Staging health returned HTTP ${response.status}.`);
  }
  console.log(`Staging healthy: ${healthUrl}`);
  console.log(`Deployed release: ${release.APP_VERSION}`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
