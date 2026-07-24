import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import { Pool } from "pg";
import { migrateJobQueueSchema } from "./job-queue.js";

export interface MigrateDatabaseOptions {
  connectionString: string;
  migrationsFolder: string;
}

/**
 * Applies all pending Drizzle migrations and returns the recorded history size.
 */
export async function migrateDatabase({
  connectionString,
  migrationsFolder,
}: MigrateDatabaseOptions): Promise<number> {
  const pool = new Pool({ connectionString });

  try {
    await migrate(drizzle(pool), { migrationsFolder });
    await migrateJobQueueSchema(connectionString);

    const result = await pool.query<{ count: string }>(
      'SELECT COUNT(*) AS count FROM "drizzle"."__drizzle_migrations"',
    );
    const count = Number.parseInt(result.rows[0]?.count ?? "", 10);

    if (!Number.isSafeInteger(count) || count < 0) {
      throw new Error("Drizzle migration history returned an invalid count.");
    }

    return count;
  } finally {
    await pool.end();
  }
}
