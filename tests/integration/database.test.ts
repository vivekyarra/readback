import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { RECORDED_BRIEF_ID, TEMPLATE_CREW_ID } from "../../shared/constants";
import { dbAiStore } from "../../netlify/lib/ai/store";
import { newCrewToken } from "../../netlify/lib/auth";
import { crewRowCounts, many, one, ping, query, schemaVersion } from "../../netlify/lib/db";
import {
  appendEvent,
  readCrewChain,
  verifyChain,
} from "../../netlify/lib/events";
import { applyMigrations } from "../../scripts/lib/migrate";

const EVENT_CREW = randomUUID();

beforeAll(async () => {
  const result = await applyMigrations({ reset: true });
  expect(result.version).toBe("0005");
  const { hash } = newCrewToken();
  await query(
    `INSERT INTO crews (id, name, site_type, supervisor, owner_token)
     VALUES ($1, 'Test crew · hash chain', 'warehouse', 'Test Supervisor', $2)`,
    [EVENT_CREW, hash],
  );
}, 120_000);

afterAll(async () => {
  await query("DELETE FROM crews WHERE id = $1", [EVENT_CREW]);
});

describe("schema", () => {
  it("reports its version and accepts queries", async () => {
    expect(await ping()).toBe(true);
    expect(await schemaVersion()).toBe("0005");
  });

  it("seeds the 30-day synthetic crew", async () => {
    const counts = await crewRowCounts(TEMPLATE_CREW_ID);
    expect(counts).toMatchObject({
      crews: 1,
      workers: 12,
      briefs: 40,
      points: 160,
      deliveries: 200,
      point_results: 800,
      translations: 646,
      answers: 0,
      verdicts: 0,
      clarifications: 0,
      events: 0,
      ai_calls: 0,
    });
  });

  it("contains the documented failure patterns", async () => {
    const closed = await one<{ failures: string; total: string }>(
      `SELECT failures, total FROM v_term_failures
       WHERE crew_id = $1 AND language_code = 'es' AND term = 'closed'`,
      [TEMPLATE_CREW_ID],
    );
    expect(Number(closed?.failures)).toBe(7);

    const conditional = await one<{ failures: string }>(
      `SELECT failures FROM v_term_failures
       WHERE crew_id = $1 AND language_code = 'ne' AND term = 'when handling'`,
      [TEMPLATE_CREW_ID],
    );
    expect(Number(conditional?.failures)).toBe(5);

    const ordering = await one<{ failures: string }>(
      `SELECT failures FROM v_term_failures
       WHERE crew_id = $1 AND language_code = 'vi' AND term = 'report before cleaning'`,
      [TEMPLATE_CREW_ID],
    );
    expect(Number(ordering?.failures)).toBe(3);

    const drift = await one<{ drifted: string; total: string }>(
      `SELECT drifted, total FROM v_drift_by_language
       WHERE crew_id = $1 AND language_code = 'tl'`,
      [TEMPLATE_CREW_ID],
    );
    expect(Number(drift?.drifted)).toBe(6);
    expect(Number(drift?.total)).toBe(160);
  });

  it("computes comprehension by language", async () => {
    const rows = await many<{ language_code: string; rate: string }>(
      `SELECT language_code, rate FROM v_language_comprehension
       WHERE crew_id = $1 ORDER BY language_code`,
      [TEMPLATE_CREW_ID],
    );
    expect(rows).toHaveLength(7);
    for (const row of rows) {
      expect(Number(row.rate)).toBeGreaterThan(0.85);
      expect(Number(row.rate)).toBeLessThanOrEqual(1);
    }
  });

  it("stores a complete recorded fallback run", async () => {
    const counts = await many<{ table_name: string; rows: string }>(
      `SELECT 'answers' AS table_name, count(*)::text AS rows FROM answers a
         JOIN deliveries d ON d.id = a.delivery_id WHERE d.brief_id = $1
       UNION ALL SELECT 'verdicts', count(*)::text FROM verdicts v
         JOIN answers a ON a.id = v.answer_id
         JOIN deliveries d ON d.id = a.delivery_id WHERE d.brief_id = $1
       UNION ALL SELECT 'results', count(*)::text FROM point_results pr
         JOIN deliveries d ON d.id = pr.delivery_id WHERE d.brief_id = $1
       UNION ALL SELECT 'clarifications', count(*)::text FROM clarifications c
         JOIN deliveries d ON d.id = c.delivery_id WHERE d.brief_id = $1
       UNION ALL SELECT 'ai_calls', count(*)::text FROM ai_calls WHERE brief_id = $1`,
      [RECORDED_BRIEF_ID],
    );
    expect(Object.fromEntries(counts.map((row) => [row.table_name, Number(row.rows)]))).toEqual({
      answers: 18,
      verdicts: 36,
      results: 18,
      clarifications: 2,
      ai_calls: 28,
    });

    const progress = await one<{
      deliveries: string;
      cleared: string;
      needs_followup: string;
      waiting: string;
    }>(
      `SELECT deliveries, cleared, needs_followup, waiting
       FROM v_brief_progress WHERE brief_id = $1`,
      [RECORDED_BRIEF_ID],
    );
    expect(progress).toMatchObject({
      deliveries: "5",
      cleared: "4",
      needs_followup: "0",
      waiting: "1",
    });
  });
});

describe("AI telemetry", () => {
  it("records a per-language call and caches a stage result", async () => {
    const callId = await dbAiStore.recordCall({
      crewId: EVENT_CREW,
      briefId: null,
      stage: "translate",
      provider: "anthropic",
      model: "claude-haiku-5-5",
      languageCode: "es",
      latencyMs: 123,
      inputTokens: 100,
      outputTokens: 50,
      ok: true,
      isFallback: false,
      fromCache: false,
      estCredits: 0.0625,
      error: null,
    });
    expect(callId).toBeGreaterThan(0);

    const stored = await one<{ language_code: string; est_credits: string }>(
      "SELECT language_code, est_credits FROM ai_calls WHERE id = $1",
      [callId],
    );
    expect(stored?.language_code).toBe("es");
    expect(Number(stored?.est_credits)).toBe(0.0625);

    const key = `integration-${EVENT_CREW}`;
    await dbAiStore.putCachedStage({
      key,
      stage: "translate",
      model: "claude-haiku-5-5",
      output: { items: [{ label: "P1", text_native: "cerrado", question_native: "¿Qué haces?" }] },
      sourceCallId: callId,
    });
    try {
      const cached = await dbAiStore.getCachedStage(key);
      expect(cached?.output).toMatchObject({ items: [{ label: "P1" }] });
      expect(cached?.latencyMs).toBe(123);
      expect(cached?.sourceCallId).toBe(callId);
    } finally {
      await query("DELETE FROM stage_cache WHERE key = $1", [key]);
    }
  });
});

describe("event ledger", () => {
  it("appends a verifiable chain", async () => {
    await query("DELETE FROM events WHERE crew_id = $1", [EVENT_CREW]);
    const { withTransaction } = await import("../../netlify/lib/db");
    await withTransaction(async (client) => {
      await appendEvent(client, {
        crewId: EVENT_CREW,
        actor: "supervisor",
        type: "crew_created",
        payload: { name: "Dock 3", nested: { z: 1, a: 2 }, unicode: "Ramón" },
      });
      await appendEvent(client, {
        crewId: EVENT_CREW,
        actor: "ai",
        type: "brief_sent",
        payload: { workers: 5, drift: { language: "tl", term: "nitrile" } },
      });
    });

    const rows = await readCrewChain(EVENT_CREW);
    expect(rows).toHaveLength(2);
    expect(verifyChain(rows)).toMatchObject({ ok: true, checked: 2, brokenAt: null });
  });

  it("serialises concurrent appends instead of forking the chain", async () => {
    const { withTransaction } = await import("../../netlify/lib/db");
    await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        withTransaction((client) =>
          appendEvent(client, {
            crewId: EVENT_CREW,
            actor: "worker",
            type: "answer_submitted",
            payload: { worker: index, text: `answer ${index}` },
          }),
        ),
      ),
    );

    const rows = await readCrewChain(EVENT_CREW);
    expect(rows).toHaveLength(6);
    expect(verifyChain(rows).ok).toBe(true);
    for (let index = 1; index < rows.length; index += 1) {
      expect(rows[index]?.prev_hash).toBe(rows[index - 1]?.hash);
    }
  });

  it("detects a database-level payload edit", async () => {
    await query(
      `UPDATE events SET payload = payload || '{"tampered": true}'::jsonb
       WHERE crew_id = $1 AND type = 'brief_sent'`,
      [EVENT_CREW],
    );
    const rows = await readCrewChain(EVENT_CREW);
    const result = verifyChain(rows);
    expect(result.ok).toBe(false);
    expect(result.reason).toBe("hash_mismatch");
  });
});
