import { fileURLToPath } from "node:url";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import { describe, expect, inject, it } from "vitest";
import { migrateDatabase } from "../src/migrate.js";

const migrationsFolder = fileURLToPath(new URL("../drizzle", import.meta.url));
const connectionString = inject("databaseUrl");

describe("PostgreSQL persistence foundation", () => {
  it("applies the scaffold migration exactly once and records its history", async () => {
    await expect(
      migrateDatabase({ connectionString, migrationsFolder }),
    ).resolves.toBe(1);
    await expect(
      migrateDatabase({ connectionString, migrationsFolder }),
    ).resolves.toBe(1);

    const pool = new Pool({ connectionString });

    try {
      const history = await pool.query<{ migration_table: string | null }>(
        "SELECT to_regclass('drizzle.__drizzle_migrations')::text AS migration_table",
      );
      expect(history.rows[0]?.migration_table).toBe(
        "drizzle.__drizzle_migrations",
      );
    } finally {
      await pool.end();
    }
  });

  it("executes PostgreSQL queries through Drizzle", async () => {
    const pool = new Pool({ connectionString });

    try {
      const result = await drizzle(pool).execute<{ answer: number }>(
        sql`SELECT 42::integer AS answer`,
      );
      expect(result.rows).toEqual([{ answer: 42 }]);
    } finally {
      await pool.end();
    }
  });

  it("rolls back changes made on one real connection", async () => {
    const pool = new Pool({ connectionString });
    const client = await pool.connect();

    try {
      await client.query("BEGIN");
      await client.query(
        "CREATE TABLE rollback_probe (id integer PRIMARY KEY)",
      );
      await client.query("INSERT INTO rollback_probe (id) VALUES (1)");
      await client.query("ROLLBACK");

      const result = await client.query<{ relation: string | null }>(
        "SELECT to_regclass('public.rollback_probe')::text AS relation",
      );
      expect(result.rows[0]?.relation).toBeNull();
    } finally {
      client.release();
      await pool.end();
    }
  });
});
