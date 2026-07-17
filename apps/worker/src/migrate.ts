import { migrateDatabase } from "@lucky-mastodon/db/migrate";

async function main() {
  const connectionString = process.env.DATABASE_URL;
  const migrationsFolder = process.env.DATABASE_MIGRATIONS_PATH;

  if (!connectionString) {
    throw new Error("DATABASE_URL is required to run database migrations.");
  }

  if (!migrationsFolder) {
    throw new Error(
      "DATABASE_MIGRATIONS_PATH is required to run database migrations.",
    );
  }

  const migrationCount = await migrateDatabase({
    connectionString,
    migrationsFolder,
  });

  console.info(
    `Database migrations complete; ${migrationCount} migration(s) recorded.`,
  );
}

void main().catch((error: unknown) => {
  console.error("Database migration failed.", error);
  process.exitCode = 1;
});
