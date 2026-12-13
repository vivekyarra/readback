import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type {
  BriefStateDTO,
  CallsDTO,
  CreateCrewResponse,
  InsightsDTO,
  LedgerDTO,
  SuggestResponse,
} from "../../shared/api";
import { SEED_POINTS } from "../../shared/demo";
import { AiClient } from "../../netlify/lib/ai/client";
import { dbAiStore } from "../../netlify/lib/ai/store";
import { query } from "../../netlify/lib/db";
import { handleApi } from "../../netlify/lib/api/router";
import { resetRateLimits } from "../../netlify/lib/rate";
import { applyMigrations } from "../../scripts/lib/migrate";
import { cleanupGatewayEnv, configureGatewayEnv, gatewayMock } from "../support/ai";

const LABELS = ["P1", "P2", "P3", "P4"] as const;

let client: AiClient;

beforeAll(async () => {
  const result = await applyMigrations({ reset: true });
  expect(result.version).toBe("0006");
  configureGatewayEnv();
}, 120_000);

afterAll(() => {
  cleanupGatewayEnv();
});

beforeEach(async () => {
  resetRateLimits();
  await query("DELETE FROM stage_cache");
  await query("DELETE FROM insight_cache");
});

function useGateway(queues: Parameters<typeof gatewayMock>[0]): void {
  const gateway = gatewayMock(queues);
  client = new AiClient({
    store: dbAiStore,
    fetchImpl: gateway.fetchImpl,
    timeoutMs: 5_000,
    cap: 1_000,
  });
}

async function api(
  method: string,
  path: string,
  options: { token?: string; body?: unknown } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.token) headers["x-crew-token"] = options.token;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  const request = new Request(`http://readback.test${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return handleApi(request, { ai: client });
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function newCrew(): Promise<CreateCrewResponse> {
  const response = await api("POST", "/api/crews", { body: {} });
  expect(response.status).toBe(201);
  return json<CreateCrewResponse>(response);
}

function splitFor(): string {
  return JSON.stringify({
    points: SEED_POINTS.map((point) => ({
      label: point.label,
      text: point.text,
      critical: point.critical,
      key_terms: point.keyTerms,
      check_question: point.checkQuestion,
      expected_answer: point.expectedAnswer,
      common_misreadings: point.commonMisreadings,
    })),
    ambiguities: [],
  });
}

function translated(labels: readonly string[] = LABELS): string {
  return JSON.stringify({
    items: labels.map((label) => ({
      label,
      text_native: `Texto del turno ${label}.`,
      question_native: `¿Qué haces en ${label}?`,
    })),
  });
}

function backTranslated(labels: readonly string[] = LABELS): string {
  return JSON.stringify({
    items: labels.map((label) => ({
      label,
      text_back: `Shift text ${label}.`,
      question_back: `What do you do in ${label}?`,
    })),
  });
}

function compared(labels: readonly string[] = LABELS): string {
  return JSON.stringify({
    items: labels.map((label) => ({ label, verdict: "match", note: "" })),
  });
}

function gradeReply(
  verdicts: Record<string, "understood" | "misunderstood" | "unclear">,
): string {
  return JSON.stringify({
    items: Object.entries(verdicts).map(([label, verdict]) => ({
      label,
      verdict,
      evidence_quote: `quote for ${label}`,
      answer_english: `English answer for ${label}`,
      misunderstanding: verdict === "understood" ? "" : "Missed the exact action.",
      confidence: 0.9,
    })),
  });
}

const roundOneVerdicts = {
  P1: "misunderstood" as const,
  P2: "understood" as const,
  P3: "understood" as const,
  P4: "understood" as const,
};

const suggestion = {
  term: "aisle 4",
  why_it_fails: "Workers read it as a place to collect stock, not a closed zone.",
  better_phrasing_english: "Do not enter aisle 4 at any time during this shift.",
  better_phrasing_native: "No entre al pasillo 4 en ningún momento durante este turno.",
};

/** A gateway script for the full pipeline through one simulated worker's answers. */
function pipelineQueues(): Parameters<typeof gatewayMock>[0] {
  return {
    anthropic: [splitFor(), translated(), translated(), translated(), translated()],
    google: [
      backTranslated(),
      backTranslated(),
      backTranslated(),
      backTranslated(),
      gradeReply(roundOneVerdicts),
      gradeReply({ P1: "understood" }),
    ],
    openai: [
      compared(),
      compared(),
      compared(),
      compared(),
      gradeReply(roundOneVerdicts),
      gradeReply({ P1: "understood" }),
    ],
  };
}

async function runPipeline(crew: CreateCrewResponse): Promise<BriefStateDTO> {
  useGateway(pipelineQueues());
  for (const stage of ["split", "translate", "verify", "send"]) {
    const response = await api("POST", `/api/briefs/${crew.briefId}/stage/${stage}`, {
      token: crew.crewToken,
    });
    expect(response.status).toBe(200);
  }
  const sent = await json<BriefStateDTO>(
    await api("GET", `/api/briefs/${crew.briefId}`, { token: crew.crewToken }),
  );
  const ramon = sent.deliveries.find((delivery) => delivery.workerName === "Ramón Ortiz");
  expect(ramon).toBeDefined();

  const simulate = await api("POST", `/api/briefs/${crew.briefId}/simulate`, {
    token: crew.crewToken,
    body: { workerId: ramon?.workerId },
  });
  expect(simulate.status).toBe(200);

  const p1 = sent.points.find((point) => point.label === "P1");
  const clarify = await api("POST", `/api/deliveries/${ramon?.deliveryId}/clarify`, {
    token: crew.crewToken,
    body: { pointId: p1?.id },
  });
  expect(clarify.status).toBe(200);
  const reanswer = await api(
    "POST",
    `/api/deliveries/${ramon?.deliveryId}/simulate-reanswer`,
    { token: crew.crewToken, body: { pointId: p1?.id } },
  );
  expect(reanswer.status).toBe(200);
  return json<BriefStateDTO>(reanswer);
}

describe("proof layer", () => {
  it("draws the per-point ledger and verifies the event chain", async () => {
    const crew = await newCrew();
    await runPipeline(crew);

    const response = await api("GET", `/api/crews/${crew.crewId}/ledger`, {
      token: crew.crewToken,
    });
    expect(response.status).toBe(200);
    const ledger = await json<LedgerDTO>(response);

    expect(ledger.points).toHaveLength(4);
    expect(ledger.workers).toHaveLength(5);
    expect(ledger.brief?.id).toBe(crew.briefId);
    expect(ledger.integrity.ok).toBe(true);
    expect(ledger.integrity.reason).toBeNull();
    expect(ledger.integrity.checked).toBeGreaterThan(10);
    expect(ledger.events.length).toBeGreaterThan(10);

    const ramon = ledger.workers.find((row) => row.name === "Ramón Ortiz");
    expect(ramon).toBeDefined();
    expect(ramon?.status).toBe("cleared");
    const p1 = ramon?.cells.find((cell) => cell.label === "P1");
    expect(p1?.finalVerdict).toBe("understood");
    expect(p1?.round).toBe(2);
    expect(p1?.decidedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    const p2 = ramon?.cells.find((cell) => cell.label === "P2");
    expect(p2?.finalVerdict).toBe("understood");
    expect(p2?.round).toBe(1);

    const maricel = ledger.workers.find((row) => row.name === "Maricel Santos");
    expect(maricel?.status).toBe("sent");
    expect(maricel?.cells.every((cell) => cell.finalVerdict === null)).toBe(true);

    // Events are newest first and expose the hash so the UI can show the chain.
    expect(ledger.events[0]?.hash).toHaveLength(64);
    const newest = ledger.events[0];
    const oldest = ledger.events[ledger.events.length - 1];
    expect(Number(newest?.id)).toBeGreaterThan(Number(oldest?.id));

    // Tampering with a stored payload breaks the chain on the next read.
    await query(
      `UPDATE events SET payload = payload || '{"tampered":true}'::jsonb
       WHERE id = (SELECT min(id) FROM events WHERE crew_id = $1)`,
      [crew.crewId],
    );
    const tampered = await json<LedgerDTO>(
      await api("GET", `/api/crews/${crew.crewId}/ledger`, { token: crew.crewToken }),
    );
    expect(tampered.integrity.ok).toBe(false);
    expect(tampered.integrity.reason).toBe("hash_mismatch");
    expect(tampered.integrity.brokenAt).not.toBeNull();
  }, 90_000);

  it("aggregates insights over the current crew and the synthetic sample history", async () => {
    const crew = await newCrew();
    await runPipeline(crew);

    const response = await api("GET", `/api/crews/${crew.crewId}/insights`, {
      token: crew.crewToken,
    });
    expect(response.status).toBe(200);
    const insights = await json<InsightsDTO>(response);

    expect(insights.includesSampleHistory).toBe(true);
    expect(insights.sampleCrewName).toContain("synthetic");
    expect(insights.languages.length).toBeGreaterThanOrEqual(4);
    expect(insights.totals.results).toBeGreaterThan(500);
    expect(insights.totals.understood).toBeGreaterThan(0);
    expect(insights.totals.rate).toBeGreaterThan(0);
    expect(insights.totals.rate).toBeLessThanOrEqual(1);

    const spanish = insights.languages.find((row) => row.languageCode === "es");
    expect(spanish).toBeDefined();
    expect(spanish?.languageName).toBe("Spanish");
    expect(spanish?.comprehension.total).toBeGreaterThan(0);
    expect(spanish?.comprehension.rate).toBeGreaterThan(0);
    expect(spanish?.trend).toHaveLength(30);
    expect(spanish?.terms.length).toBeGreaterThan(0);
    expect(spanish?.terms[0]?.failures).toBeGreaterThan(0);
    expect(spanish?.terms[0]?.rate).toBeGreaterThan(0);
    expect(spanish?.examples.length).toBeGreaterThan(0);

    // The current crew's own round-one miss is included, not just the sample.
    const currentCrewRows = await query<{ count: number }>(
      `SELECT count(*)::int AS count FROM point_results pr
       JOIN deliveries d ON d.id = pr.delivery_id
       JOIN briefs b ON b.id = d.brief_id WHERE b.crew_id = $1`,
      [crew.crewId],
    );
    expect(currentCrewRows.rows[0]?.count).toBe(5);
  }, 90_000);

  it("suggests clearer phrasing once and answers the second request from the cache", async () => {
    const crew = await newCrew();
    await runPipeline(crew);
    useGateway({ anthropic: [JSON.stringify({ suggestions: [suggestion] })] });

    const first = await api("POST", `/api/crews/${crew.crewId}/insights/suggest`, {
      token: crew.crewToken,
      body: { languageCode: "es" },
    });
    expect(first.status).toBe(200);
    const suggested = await json<SuggestResponse>(first);
    expect(suggested.cached).toBe(false);
    expect(suggested.credits).toBeGreaterThan(0);
    expect(suggested.suggestions).toHaveLength(1);
    expect(suggested.suggestions[0]?.term).toBe("aisle 4");
    expect(suggested.suggestions[0]?.betterNative).toContain("pasillo 4");

    const second = await api("POST", `/api/crews/${crew.crewId}/insights/suggest`, {
      token: crew.crewToken,
      body: { languageCode: "es" },
    });
    expect(second.status).toBe(200);
    const cached = await json<SuggestResponse>(second);
    expect(cached.cached).toBe(true);
    expect(cached.credits).toBe(0);
    expect(cached.suggestions).toEqual(suggested.suggestions);

    const unknown = await api("POST", `/api/crews/${crew.crewId}/insights/suggest`, {
      token: crew.crewToken,
      body: { languageCode: "xx" },
    });
    expect(unknown.status).toBe(400);
    expect(((await unknown.json()) as { error: { code: string } }).error.code).toBe(
      "unknown_language",
    );
  }, 90_000);

  it("lists every AI call and the row counts the claim depends on", async () => {
    const crew = await newCrew();
    await runPipeline(crew);

    const response = await api("GET", `/api/crews/${crew.crewId}/calls`, {
      token: crew.crewToken,
    });
    expect(response.status).toBe(200);
    const calls = await json<CallsDTO>(response);

    expect(calls.calls.length).toBeGreaterThan(10);
    const stages = new Set(calls.calls.map((call) => call.stage));
    for (const stage of ["split", "translate", "backtranslate", "compare", "grade_a", "grade_b"]) {
      expect(stages.has(stage)).toBe(true);
    }
    expect(calls.calls.every((call) => call.ok)).toBe(true);
    expect(calls.calls.every((call) => call.latencyMs >= 0)).toBe(true);
    expect(calls.calls.some((call) => call.model === "claude-haiku-5-5")).toBe(true);
    expect(calls.calls.some((call) => call.provider === "google")).toBe(true);
    expect(calls.calls.some((call) => call.provider === "openai")).toBe(true);

    const counts = new Map(calls.counts.map((row) => [row.table, row.count]));
    expect(counts.get("workers")).toBe(5);
    expect(counts.get("points")).toBe(4);
    expect(counts.get("deliveries")).toBe(5);
    expect(counts.get("answers")).toBe(5);
    expect(counts.get("verdicts")).toBe(10);
    expect(counts.get("point_results")).toBe(5);
    expect(counts.get("events")).toBeGreaterThan(10);
    expect(counts.get("ai_calls")).toBe(calls.calls.length);
  }, 90_000);

  it("requires the crew token for every proof route", async () => {
    const crew = await newCrew();
    for (const path of ["ledger", "insights", "calls"]) {
      const response = await api("GET", `/api/crews/${crew.crewId}/${path}`);
      expect(response.status).toBe(401);
    }
    const suggest = await api("POST", `/api/crews/${crew.crewId}/insights/suggest`, {
      body: { languageCode: "es" },
    });
    expect(suggest.status).toBe(401);
  }, 30_000);
});
