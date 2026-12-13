import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

import { databaseUrl } from "../../netlify/lib/db";

const HERE = dirname(fileURLToPath(import.meta.url));
export const MIGRATIONS_DIR = resolve(HERE, "../../netlify/database/migrations");

export type MigrationFile = {
  version: string;
  file: string;
  sql: string;
  checksum: string;
};

export type MigrationResult = {
  applied: string[];
  skipped: string[];
  version: string | null;
};

function checksum(sql: string): string {
  return createHash("sha256").update(sql, "utf8").digest("hex");
}

export async function listMigrations(): Promise<MigrationFile[]> {
  const names = (await readdir(MIGRATIONS_DIR))
    .filter((name) => name.endsWith(".sql"))
    .sort((a, b) => a.localeCompare(b));

  const migrations: MigrationFile[] = [];
  for (const name of names) {
    if (!/^\d+_[a-z0-9_-]+\.sql$/.test(name)) {
      throw new Error(
        `Invalid migration filename "${name}". Expected <number>_<lowercase-slug>.sql.`,
      );
    }
    const sql = await readFile(resolve(MIGRATIONS_DIR, name), "utf8");
    migrations.push({
      version: name.replace(/\.sql$/, ""),
      file: name,
      sql,
      checksum: checksum(sql),
    });
  }
  return migrations;
}

async function ensureTrackingTable(client: pg.Client): Promise<void> {
  await client.query(`
    CREATE TABLE IF NOT EXISTS readback_local_migrations (
      version    text PRIMARY KEY,
      checksum   text NOT NULL,
      applied_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

export async function applyMigrations(options: {
  reset?: boolean;
  to?: string;
  statusOnly?: boolean;
} = {}): Promise<MigrationResult> {
  const client = new pg.Client({
    connectionString: databaseUrl(),
    application_name: "readback-migrate",
  });
  await client.connect();
  try {
    await client.query("SET statement_timeout = 0");
    await client.query("SET client_min_messages = warning");

    const migrations = await listMigrations();
    if (options.to) {
      const index = migrations.findIndex((migration) => migration.version === options.to);
      if (index === -1) throw new Error(`Unknown migration target: ${options.to}`);
      migrations.splice(index + 1);
    }

    if (options.reset) {
      await client.query("DROP SCHEMA IF EXISTS public CASCADE");
      await client.query("CREATE SCHEMA public");
      await client.query("GRANT ALL ON SCHEMA public TO public");
    }

    await ensureTrackingTable(client);

    const applied: string[] = [];
    const skipped: string[] = [];

    for (const migration of migrations) {
      const existing = await client.query<{ checksum: string }>(
        "SELECT checksum FROM readback_local_migrations WHERE version = $1",
        [migration.version],
      );

      if (existing.rows.length > 0) {
        const previous = existing.rows[0]?.checksum;
        if (previous !== migration.checksum) {
          throw new Error(
            `Checksum mismatch for ${migration.file}. The file changed after it was applied. ` +
              "Create a new migration instead of editing an applied one.",
          );
        }
        skipped.push(migration.version);
        continue;
      }

      if (options.statusOnly) {
        skipped.push(`${migration.version} (pending)`);
        continue;
      }

      await client.query("BEGIN");
      try {
        await client.query(migration.sql);
        await client.query(
          "INSERT INTO readback_local_migrations (version, checksum) VALUES ($1, $2)",
          [migration.version, migration.checksum],
        );
        await client.query("COMMIT");
        applied.push(migration.version);
      } catch (error) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${migration.file} failed: ${String(error)}`);
      }
    }

    const version = await client
      .query<{ value: string }>("SELECT value FROM readback_meta WHERE key = 'schema_version'")
      .then((result) => result.rows[0]?.value ?? null)
      .catch(() => null);

    return { applied, skipped, version };
  } finally {
    await client.end();
  }
}
