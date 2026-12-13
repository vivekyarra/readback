import { describe, expect, it } from "vitest";

import {
  GENESIS_HASH,
  eventHash,
  stableStringify,
  verifyChain,
  type EventRow,
} from "../../netlify/lib/events";

const crewId = "8f1f3f0e-4f0a-4f7f-9b1a-1f0d6a2d9c11";

function buildChain(
  events: Array<{ type: string; payload: Record<string, unknown>; actor?: string }>,
): EventRow[] {
  let prevHash = GENESIS_HASH;
  return events.map((event, index) => {
    const createdAt = new Date(`2026-12-01T10:00:0${index}.000Z`);
    const hash = eventHash({
      prevHash,
      crewId,
      briefId: null,
      workerId: null,
      actor: event.actor ?? "system",
      type: event.type,
      payload: event.payload,
      createdAt,
    });
    const row: EventRow = {
      id: index + 1,
      crew_id: crewId,
      brief_id: null,
      worker_id: null,
      actor: event.actor ?? "system",
      type: event.type,
      payload: event.payload,
      prev_hash: prevHash,
      hash,
      created_at: createdAt,
    };
    prevHash = hash;
    return row;
  });
}

describe("stableStringify", () => {
  it("sorts keys at every level", () => {
    expect(stableStringify({ b: 1, a: { d: 4, c: 3 } })).toBe(
      '{"a":{"c":3,"d":4},"b":1}',
    );
    expect(stableStringify([{ z: 1, a: 2 }])).toBe('[{"a":2,"z":1}]');
  });

  it("produces the same hash for key-order variants", () => {
    const base = {
      prevHash: GENESIS_HASH,
      crewId,
      briefId: null,
      workerId: null,
      actor: "ai",
      type: "graded",
      createdAt: new Date("2026-12-01T10:00:00Z"),
    };
    const a = eventHash({ ...base, payload: { verdict: "understood", point: "P1" } });
    const b = eventHash({ ...base, payload: { point: "P1", verdict: "understood" } });
    expect(a).toBe(b);
  });
});

describe("hash-chained events", () => {
  it("verifies an untouched chain", () => {
    const rows = buildChain([
      { type: "crew_created", payload: { crew: "Dock 3" } },
      { type: "brief_sent", payload: { workers: 5 } },
      { type: "graded", payload: { point: "P1", verdict: "understood", unicode: "Ramón" } },
    ]);
    expect(verifyChain(rows)).toEqual({ ok: true, checked: 3, brokenAt: null, reason: null });
  });

  it("detects a modified payload", () => {
    const rows = buildChain([
      { type: "crew_created", payload: { crew: "Dock 3" } },
      { type: "graded", payload: { verdict: "misunderstood" } },
    ]);
    const tampered = rows.map((row) => ({ ...row }));
    if (tampered[1]) {
      tampered[1].payload = { verdict: "understood" };
    }
    const result = verifyChain(tampered);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("hash_mismatch");
    expect(result.brokenAt).toBe(2);
  });

  it("detects a deleted event", () => {
    const rows = buildChain([
      { type: "crew_created", payload: {} },
      { type: "brief_created", payload: {} },
      { type: "brief_sent", payload: {} },
    ]);
    const withoutMiddle = [rows[0], rows[2]].filter((row): row is EventRow => Boolean(row));
    const result = verifyChain(withoutMiddle);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("prev_hash_mismatch");
  });

  it("rejects a row without a hash", () => {
    const rows = buildChain([{ type: "crew_created", payload: {} }]);
    const broken = rows.map((row) => ({ ...row, hash: null }));
    expect(verifyChain(broken).reason).toBe("missing_hash");
  });

  it("does not depend on row order", () => {
    const rows = buildChain([
      { type: "crew_created", payload: {} },
      { type: "brief_created", payload: {} },
    ]);
    expect(verifyChain([...rows].reverse()).ok).toBe(true);
  });
});
