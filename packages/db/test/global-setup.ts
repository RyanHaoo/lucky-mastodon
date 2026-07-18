import { fileURLToPath } from "node:url";
import { PostgreSqlContainer } from "@testcontainers/postgresql";
import type { TestProject } from "vitest/node";
import { migrateDatabase } from "../src/migrate.js";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

export default async function setup(project: TestProject) {
  const container = await new PostgreSqlContainer(
    "postgres:18-alpine3.23",
  ).start();
  const databaseUrl = container.getConnectionUri();
  const migrationsFolder = fileURLToPath(
    new URL("../drizzle", import.meta.url),
  );

  await migrateDatabase({ connectionString: databaseUrl, migrationsFolder });

  project.provide("databaseUrl", databaseUrl);

  return async () => {
    await container.stop();
  };
}
