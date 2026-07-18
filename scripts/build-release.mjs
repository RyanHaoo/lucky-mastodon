#!/usr/bin/env node

import { execFileSync, spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

function run(command, arguments_) {
  const result = spawnSync(command, arguments_, {
    cwd: repositoryRoot,
    stdio: "inherit",
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} exited with code ${result.status}.`);
  }
}

function output(command, arguments_) {
  return execFileSync(command, arguments_, {
    cwd: repositoryRoot,
    encoding: "utf8",
  }).trim();
}

function readPlatform(arguments_) {
  if (arguments_.length === 0) return "linux/amd64";
  if (arguments_.length === 2 && arguments_[0] === "--platform") {
    if (/^linux\/(amd64|arm64)$/.test(arguments_[1])) return arguments_[1];
  }
  throw new Error("Usage: npm run release:build -- [--platform linux/amd64]");
}

function timestamp() {
  return new Date()
    .toISOString()
    .replaceAll(/[-:]/g, "")
    .replace(/\.\d{3}Z$/, "Z");
}

function main() {
  const platform = readPlatform(process.argv.slice(2));
  const packageJson = JSON.parse(
    readFileSync(path.join(repositoryRoot, "package.json"), "utf8"),
  );
  const revision = output("git", ["rev-parse", "HEAD"]);
  const shortRevision = output("git", ["rev-parse", "--short=8", "HEAD"]);
  const dirty = output("git", ["status", "--porcelain"]).length > 0;
  const releaseVersion = `${packageJson.version}-${shortRevision}${dirty ? `-dirty-${timestamp()}` : ""}`;
  const releaseDirectory = path.join(
    repositoryRoot,
    "artifacts",
    "releases",
    releaseVersion,
  );
  const webImage = `${packageJson.name}-web:${releaseVersion}`;
  const workerImage = `${packageJson.name}-worker:${releaseVersion}`;

  if (existsSync(releaseDirectory)) {
    throw new Error(`Release directory already exists: ${releaseDirectory}`);
  }
  mkdirSync(releaseDirectory, { recursive: true });

  try {
    for (const [target, image] of [
      ["web-runner", webImage],
      ["worker-runner", workerImage],
    ]) {
      console.log(`Building ${image} for ${platform}...`);
      run("docker", [
        "buildx",
        "build",
        "--platform",
        platform,
        "--target",
        target,
        "--build-arg",
        `APP_VERSION=${releaseVersion}`,
        "--build-arg",
        `SOURCE_REVISION=${revision}`,
        "--tag",
        image,
        "--load",
        repositoryRoot,
      ]);
    }

    run("docker", [
      "image",
      "save",
      "--output",
      path.join(releaseDirectory, "images.tar"),
      webImage,
      workerImage,
    ]);
    copyFileSync(
      path.join(repositoryRoot, "compose.yaml"),
      path.join(releaseDirectory, "compose.yaml"),
    );
    writeFileSync(
      path.join(releaseDirectory, ".env.release"),
      `APP_VERSION=${releaseVersion}\nSOURCE_REVISION=${revision}\n`,
      "utf8",
    );

    console.log(`Release created: ${releaseDirectory}`);
  } catch (error) {
    rmSync(releaseDirectory, { recursive: true, force: true });
    throw error;
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
