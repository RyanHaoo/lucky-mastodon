import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

import ts from "typescript";

const repositoryRoot = fileURLToPath(new URL("..", import.meta.url));
const expectedWorkspaces = new Map([
  ["packages/domain", "@lucky-mastodon/domain"],
  ["packages/db", "@lucky-mastodon/db"],
  ["packages/i18n", "@lucky-mastodon/i18n"],
  ["packages/mastodon", "@lucky-mastodon/mastodon"],
  ["apps/web", "@lucky-mastodon/web"],
  ["apps/worker", "@lucky-mastodon/worker"],
]);
const dependencyFields = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];
const ignoredSourceDirectories = new Set([
  ".next",
  "coverage",
  "dist",
  "node_modules",
]);

async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

function getDependencies(manifest) {
  return Object.assign(
    {},
    ...dependencyFields.map((field) => manifest[field] ?? {}),
  );
}

async function findWorkspaceManifestPaths() {
  const manifestPaths = [];

  for (const parent of ["packages", "apps"]) {
    const entries = await readdir(path.join(repositoryRoot, parent), {
      withFileTypes: true,
    });

    for (const entry of entries) {
      if (entry.isDirectory()) {
        manifestPaths.push(`${parent}/${entry.name}`);
      }
    }
  }

  return manifestPaths.sort();
}

async function findSourceFiles(directory) {
  const files = [];
  const entries = await readdir(directory, { withFileTypes: true });

  for (const entry of entries) {
    if (entry.isDirectory() && ignoredSourceDirectories.has(entry.name)) {
      continue;
    }

    const entryPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await findSourceFiles(entryPath)));
    } else if (/\.(?:[cm]?ts|tsx)$/.test(entry.name)) {
      files.push(entryPath);
    }
  }

  return files;
}

function collectModuleSpecifiers(sourceText, filePath) {
  const sourceFile = ts.createSourceFile(
    filePath,
    sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const specifiers = [];

  function visit(node) {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference) &&
      node.moduleReference.expression &&
      ts.isStringLiteral(node.moduleReference.expression)
    ) {
      specifiers.push(node.moduleReference.expression.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      specifiers.push(node.arguments[0].text);
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return specifiers;
}

function getInternalPackageName(specifier) {
  const match = specifier.match(/^(@lucky-mastodon\/[^/]+)/);
  return match?.[1];
}

function findDependencyCycle(graph) {
  const visiting = new Set();
  const visited = new Set();

  function visit(node, pathToNode) {
    if (visiting.has(node)) {
      const cycleStart = pathToNode.indexOf(node);
      return [...pathToNode.slice(cycleStart), node];
    }
    if (visited.has(node)) {
      return undefined;
    }

    visiting.add(node);
    for (const dependency of graph.get(node) ?? []) {
      const cycle = visit(dependency, [...pathToNode, node]);
      if (cycle) {
        return cycle;
      }
    }
    visiting.delete(node);
    visited.add(node);
    return undefined;
  }

  for (const node of graph.keys()) {
    const cycle = visit(node, []);
    if (cycle) {
      return cycle;
    }
  }

  return undefined;
}

const rootManifest = await readJson(path.join(repositoryRoot, "package.json"));
const errors = [];

if (
  JSON.stringify(rootManifest.workspaces) !==
  JSON.stringify(["packages/*", "apps/*"])
) {
  errors.push('Root workspaces must be exactly ["packages/*", "apps/*"].');
}
if (Object.keys(rootManifest.dependencies ?? {}).length > 0) {
  errors.push("The repository root must not declare runtime dependencies.");
}

const discoveredPaths = await findWorkspaceManifestPaths();
const expectedPaths = [...expectedWorkspaces.keys()].sort();
for (const workspacePath of expectedPaths) {
  if (!discoveredPaths.includes(workspacePath)) {
    errors.push(`Missing workspace: ${workspacePath}.`);
  }
}
for (const workspacePath of discoveredPaths) {
  if (!expectedWorkspaces.has(workspacePath)) {
    errors.push(`Unexpected workspace: ${workspacePath}.`);
  }
}

const manifests = new Map();
for (const [workspacePath, expectedName] of expectedWorkspaces) {
  try {
    const manifest = await readJson(
      path.join(repositoryRoot, workspacePath, "package.json"),
    );
    manifests.set(expectedName, { manifest, workspacePath });

    if (manifest.name !== expectedName) {
      errors.push(`${workspacePath} must be named ${expectedName}.`);
    }
    if (manifest.version !== rootManifest.version) {
      errors.push(
        `${expectedName} version ${manifest.version ?? "<missing>"} must match ${rootManifest.version}.`,
      );
    }
    if (manifest.private !== true) {
      errors.push(`${expectedName} must be private.`);
    }
  } catch (error) {
    errors.push(`Cannot read ${workspacePath}/package.json: ${error.message}`);
  }
}

const internalNames = new Set(expectedWorkspaces.values());
const appNames = new Set(["@lucky-mastodon/web", "@lucky-mastodon/worker"]);
const graph = new Map();

for (const [workspaceName, { manifest, workspacePath }] of manifests) {
  const dependencies = getDependencies(manifest);
  const internalDependencies = [];

  for (const [dependencyName, dependencyVersion] of Object.entries(
    dependencies,
  )) {
    if (!internalNames.has(dependencyName)) {
      continue;
    }

    internalDependencies.push(dependencyName);
    if (dependencyVersion !== rootManifest.version) {
      errors.push(
        `${workspaceName} must depend on ${dependencyName} at ${rootManifest.version}, not ${dependencyVersion}.`,
      );
    }
    if (workspacePath.startsWith("packages/") && appNames.has(dependencyName)) {
      errors.push(`${workspaceName} must not depend on app ${dependencyName}.`);
    }
  }

  graph.set(workspaceName, internalDependencies);

  for (const sourceFile of await findSourceFiles(
    path.join(repositoryRoot, workspacePath),
  )) {
    const sourceText = await readFile(sourceFile, "utf8");
    for (const specifier of collectModuleSpecifiers(sourceText, sourceFile)) {
      const internalName = getInternalPackageName(specifier);
      if (
        internalName &&
        internalName !== workspaceName &&
        !Object.hasOwn(dependencies, internalName)
      ) {
        errors.push(
          `${workspaceName} imports undeclared workspace dependency ${internalName} in ${path.relative(repositoryRoot, sourceFile)}.`,
        );
      }
    }
  }
}

const cycle = findDependencyCycle(graph);
if (cycle) {
  errors.push(`Workspace dependency cycle: ${cycle.join(" -> ")}.`);
}

if (errors.length > 0) {
  for (const error of errors) {
    console.error(`- ${error}`);
  }
  process.exitCode = 1;
} else {
  console.info(
    `Workspace contract verified for ${expectedWorkspaces.size} private workspaces at version ${rootManifest.version}.`,
  );
}
