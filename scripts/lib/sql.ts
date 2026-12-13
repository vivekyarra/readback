import { createHash } from "node:crypto";

/** Stable UUIDv4-shaped identifier derived from the supplied parts. */
export function deterministicUuid(namespace: string, ...parts: Array<string | number>): string {
  const digest = createHash("sha256").update([namespace, ...parts].join("\u0001")).digest();
  const bytes = Buffer.from(digest.subarray(0, 16));
  bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
  bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
  const hex = bytes.toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/** A deterministic 24-char URL-safe token. */
export function deterministicToken(namespace: string, ...parts: Array<string | number>): string {
  return createHash("sha256")
    .update(["token", namespace, ...parts].join("\u0001"))
    .digest("base64url")
    .slice(0, 24);
}

export function sqlString(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export function sqlNullableString(value: string | null | undefined): string {
  return value === null || value === undefined ? "NULL" : sqlString(value);
}

export function sqlBool(value: boolean): string {
  return value ? "TRUE" : "FALSE";
}

export function sqlNumber(value: number): string {
  if (!Number.isFinite(value)) throw new Error(`Invalid SQL number: ${value}`);
  return String(value);
}

export function sqlTimestamp(value: Date): string {
  return sqlString(value.toISOString());
}

export function sqlJson(value: unknown): string {
  return `${sqlString(JSON.stringify(value))}::jsonb`;
}

export function sqlTextArray(values: readonly string[]): string {
  if (values.length === 0) return `'{}'::text[]`;
  return `ARRAY[${values.map(sqlString).join(", ")}]::text[]`;
}

export function insertStatements(
  table: string,
  columns: readonly string[],
  rows: readonly (readonly string[])[],
  chunkSize = 200,
): string {
  if (rows.length === 0) return "";
  const chunks: string[] = [];
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const slice = rows.slice(offset, offset + chunkSize);
    const values = slice.map((row) => {
      if (row.length !== columns.length) {
        throw new Error(`Row for ${table} has ${row.length} values, expected ${columns.length}`);
      }
      return `  (${row.join(", ")})`;
    });
    chunks.push(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES\n${values.join(",\n")}\nON CONFLICT DO NOTHING;`,
    );
  }
  return chunks.join("\n\n");
}

export function insertJoinedStatements(
  table: string,
  columns: readonly string[],
  joinedRows: readonly string[],
  chunkSize = 200,
): string {
  if (joinedRows.length === 0) return "";
  const chunks: string[] = [];
  for (let offset = 0; offset < joinedRows.length; offset += chunkSize) {
    const slice = joinedRows.slice(offset, offset + chunkSize);
    chunks.push(
      `INSERT INTO ${table} (${columns.join(", ")}) VALUES\n${slice
        .map((row) => `  (${row})`)
        .join(",\n")}\nON CONFLICT DO NOTHING;`,
    );
  }
  return chunks.join("\n\n");
}

/** Deterministic mulberry32 generator, good enough for fixture shapes. */
export function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
