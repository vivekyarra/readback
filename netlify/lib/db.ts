import pg from "pg";
import type { PoolClient, QueryResult, QueryResultRow } from "pg";

const LOCAL_FALLBACK = "postgres://readback:readback@localhost:54329/readback";

type GlobalWithPool = typeof globalThis & { __readbackPool?: pg.Pool };
const globalWithPool = globalThis as GlobalWithPool;

export class MissingDatabaseUrlError extends Error {
  constructor() {
    super(
      "No database connection string. Set NETLIFY_DB_URL (production) or DATABASE_URL (local/CI).",
    );
    this.name = "MissingDatabaseUrlError";
  }
}

export function databaseUrl(): string {
  const url = process.env.NETLIFY_DB_URL ?? process.env.DATABASE_URL;
  if (url && url.trim().length > 0) return url.trim();
  if (process.env.NODE_ENV !== "production") return LOCAL_FALLBACK;
  throw new MissingDatabaseUrlError();
}

function isLocalHost(connectionString: string): boolean {
  try {
    const url = new URL(connectionString);
    return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname === "::1";
  } catch {
    return false;
  }
}

function sslFor(connectionString: string): pg.PoolConfig["ssl"] {
  if (isLocalHost(connectionString)) return undefined;
  let mode: string | null = null;
  try {
    mode = new URL(connectionString).searchParams.get("sslmode");
  } catch {
    // Fall through to the verified default.
  }
  if (mode === "disable") return undefined;
  if (mode === "require" || mode === "prefer") return { rejectUnauthorized: false };
  return { rejectUnauthorized: true };
}

export function createPool(connectionString = databaseUrl()): pg.Pool {
  return new pg.Pool({
    connectionString,
    max: 5,
    idleTimeoutMillis: 15_000,
    connectionTimeoutMillis: 10_000,
    query_timeout: 20_000,
    allowExitOnIdle: true,
    ssl: sslFor(connectionString),
  });
}

export function getPool(): pg.Pool {
  if (!globalWithPool.__readbackPool) {
    globalWithPool.__readbackPool = createPool();
  }
  return globalWithPool.__readbackPool;
}

export async function closePool(): Promise<void> {
  const pool = globalWithPool.__readbackPool;
  if (!pool) return;
  globalWithPool.__readbackPool = undefined;
  await pool.end();
}

export async function query<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
): Promise<QueryResult<T>> {
  return getPool().query<T>(text, params as unknown[]);
}

export async function many<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
): Promise<T[]> {
  const result = await query<T>(text, params);
  return result.rows;
}

export async function one<T extends QueryResultRow = QueryResultRow>(
  text: string,
  params: readonly unknown[] = [],
): Promise<T | null> {
  const result = await query<T>(text, params);
  return result.rows[0] ?? null;
}

export async function scalar<T extends string | number | boolean | null>(
  text: string,
  params: readonly unknown[] = [],
): Promise<T | null> {
  const result = await query<Record<string, T>>(text, params);
  const row = result.rows[0];
  if (!row) return null;
  return Object.values(row)[0] ?? null;
}

export async function withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      // The original error is more useful than a rollback failure.
    }
    throw error;
  } finally {
    client.release();
  }
}

/** Serialise work for one crew inside a transaction. */
export async function withCrewLock<T>(
  client: PoolClient,
  crewId: string,
  fn: () => Promise<T>,
): Promise<T> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [crewId]);
  return fn();
}

export async function schemaVersion(): Promise<string | null> {
  try {
    return await scalar<string>("SELECT value FROM readback_meta WHERE key = 'schema_version'");
  } catch {
    return null;
  }
}

export async function ping(): Promise<boolean> {
  try {
    await query("SELECT 1");
    return true;
  } catch {
    return false;
  }
}

export async function crewRowCounts(crewId: string): Promise<Record<string, number>> {
  const rows = await many<{ table_name: string; rows: string }>(
    `SELECT 'crews' AS table_name, count(*)::text AS rows FROM crews WHERE id = $1
     UNION ALL SELECT 'workers', count(*)::text FROM workers WHERE crew_id = $1
     UNION ALL SELECT 'briefs', count(*)::text FROM briefs WHERE crew_id = $1
     UNION ALL SELECT 'points', count(*)::text FROM points p JOIN briefs b ON b.id = p.brief_id WHERE b.crew_id = $1
     UNION ALL SELECT 'translations', count(*)::text FROM translations t JOIN points p ON p.id = t.point_id JOIN briefs b ON b.id = p.brief_id WHERE b.crew_id = $1
     UNION ALL SELECT 'deliveries', count(*)::text FROM deliveries d JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1
     UNION ALL SELECT 'answers', count(*)::text FROM answers a JOIN deliveries d ON d.id = a.delivery_id JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1
     UNION ALL SELECT 'verdicts', count(*)::text FROM verdicts v JOIN answers a ON a.id = v.answer_id JOIN deliveries d ON d.id = a.delivery_id JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1
     UNION ALL SELECT 'point_results', count(*)::text FROM point_results pr JOIN deliveries d ON d.id = pr.delivery_id JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1
     UNION ALL SELECT 'clarifications', count(*)::text FROM clarifications c JOIN deliveries d ON d.id = c.delivery_id JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1
     UNION ALL SELECT 'events', count(*)::text FROM events WHERE crew_id = $1
     UNION ALL SELECT 'ai_calls', count(*)::text FROM ai_calls WHERE crew_id = $1`,
    [crewId],
  );
  return Object.fromEntries(rows.map((row) => [row.table_name, Number(row.rows)]));
}
