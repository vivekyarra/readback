import { createHash } from "node:crypto";
import type { PoolClient } from "pg";

import { many, withTransaction } from "./db";

export const GENESIS_HASH = "0".repeat(64);

export type EventActor = "supervisor" | "ai" | "worker" | "system";

export type NewEvent = {
  crewId: string;
  briefId?: string | null;
  workerId?: string | null;
  actor: EventActor;
  type: string;
  payload?: Record<string, unknown>;
};

export type EventRow = {
  id: string | number;
  crew_id: string;
  brief_id: string | null;
  worker_id: string | null;
  actor: string;
  type: string;
  payload: Record<string, unknown>;
  prev_hash: string | null;
  hash: string | null;
  created_at: Date | string;
};

export type AppendResult = {
  id: number;
  hash: string;
  prevHash: string;
  createdAt: Date;
};

/** Deterministic JSON: object keys sorted at every level. */
export function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value) ?? "null";
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  const record = value as Record<string, unknown>;
  const keys = Object.keys(record).sort();
  return `{${keys
    .filter((key) => record[key] !== undefined)
    .map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`)
    .join(",")}}`;
}

export function eventHash(input: {
  prevHash: string;
  crewId: string;
  briefId: string | null;
  workerId: string | null;
  actor: string;
  type: string;
  payload: Record<string, unknown>;
  createdAt: Date;
}): string {
  const envelope = {
    crewId: input.crewId,
    briefId: input.briefId,
    workerId: input.workerId,
    actor: input.actor,
    type: input.type,
    payload: input.payload,
    createdAt: input.createdAt.toISOString(),
  };
  return createHash("sha256")
    .update(input.prevHash)
    .update("\n")
    .update(stableStringify(envelope))
    .digest("hex");
}

/**
 * Append one event inside an existing transaction.
 *
 * A per-crew advisory lock serialises appends, so two functions finishing in
 * parallel cannot fork the chain. The caller must already be in a transaction.
 */
export async function appendEvent(client: PoolClient, event: NewEvent): Promise<AppendResult> {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [event.crewId]);

  const last = await client.query<{ hash: string | null }>(
    "SELECT hash FROM events WHERE crew_id = $1 ORDER BY id DESC LIMIT 1",
    [event.crewId],
  );
  const prevHash = last.rows[0]?.hash ?? GENESIS_HASH;
  const createdAt = new Date();
  const payload = event.payload ?? {};
  const hash = eventHash({
    prevHash,
    crewId: event.crewId,
    briefId: event.briefId ?? null,
    workerId: event.workerId ?? null,
    actor: event.actor,
    type: event.type,
    payload,
    createdAt,
  });

  const inserted = await client.query<{ id: string }>(
    `INSERT INTO events
       (crew_id, brief_id, worker_id, actor, type, payload, prev_hash, hash, created_at)
     VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9)
     RETURNING id`,
    [
      event.crewId,
      event.briefId ?? null,
      event.workerId ?? null,
      event.actor,
      event.type,
      JSON.stringify(payload),
      prevHash,
      hash,
      createdAt,
    ],
  );

  return {
    id: Number(inserted.rows[0]?.id ?? 0),
    hash,
    prevHash,
    createdAt,
  };
}

export async function appendEventStandalone(event: NewEvent): Promise<AppendResult> {
  return withTransaction((client) => appendEvent(client, event));
}

export type ChainVerification = {
  ok: boolean;
  checked: number;
  brokenAt: number | null;
  reason: "prev_hash_mismatch" | "hash_mismatch" | "missing_hash" | null;
};

/** Verify a crew's event chain. Pure: no database access. */
export function verifyChain(rows: readonly EventRow[]): ChainVerification {
  const ordered = [...rows].sort((a, b) => Number(a.id) - Number(b.id));
  let previous = GENESIS_HASH;
  for (const row of ordered) {
    if (!row.hash || !row.prev_hash) {
      return { ok: false, checked: ordered.indexOf(row), brokenAt: Number(row.id), reason: "missing_hash" };
    }
    if (row.prev_hash !== previous) {
      return {
        ok: false,
        checked: ordered.indexOf(row),
        brokenAt: Number(row.id),
        reason: "prev_hash_mismatch",
      };
    }
    const createdAt = row.created_at instanceof Date ? row.created_at : new Date(row.created_at);
    const expected = eventHash({
      prevHash: row.prev_hash,
      crewId: row.crew_id,
      briefId: row.brief_id,
      workerId: row.worker_id,
      actor: row.actor,
      type: row.type,
      payload: row.payload,
      createdAt,
    });
    if (expected !== row.hash) {
      return {
        ok: false,
        checked: ordered.indexOf(row),
        brokenAt: Number(row.id),
        reason: "hash_mismatch",
      };
    }
    previous = row.hash;
  }
  return { ok: true, checked: ordered.length, brokenAt: null, reason: null };
}

export async function readCrewChain(crewId: string): Promise<EventRow[]> {
  return many<EventRow>(
    `SELECT id, crew_id, brief_id, worker_id, actor, type, payload, prev_hash, hash, created_at
     FROM events WHERE crew_id = $1 ORDER BY id ASC`,
    [crewId],
  );
}
