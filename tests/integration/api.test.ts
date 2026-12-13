import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type { BriefStateDTO, CreateCrewResponse, CrewStateDTO, HealthDTO } from "../../shared/api";
import { SEED_POINTS } from "../../shared/demo";
import { AiClient } from "../../netlify/lib/ai/client";
import { dbAiStore } from "../../netlify/lib/ai/store";
import { crewRowCounts, many, one, query, scalar } from "../../netlify/lib/db";
import { handleApi } from "../../netlify/lib/api/router";
import { resetRateLimits } from "../../netlify/lib/rate";
import { applyMigrations } from "../../scripts/lib/migrate";
import { cleanupGatewayEnv, configureGatewayEnv, gatewayMock } from "../support/ai";

const LABELS = ["P1", "P2", "P3", "P4"] as const;

const CUSTOM_POINTS = [
  {
    label: "P1",
    text: "Aisle 7 is closed for maintenance all night.",
    critical: true,
    keyTerms: ["aisle 7", "closed", "all night"],
    checkQuestion: "A pallet you need is in aisle 7. What do you do?",
    expectedAnswer: "Do not enter aisle 7; it is closed all night.",
    commonMisreadings: ["Thinks aisle 7 is only partly closed."],
  },
  {
    label: "P2",
    text: "Use the east door beside the loading bay.",
    critical: true,
    keyTerms: ["east door", "loading bay"],
    checkQuestion: "How do you reach the yard while aisle 7 is closed?",
    expectedAnswer: "Use the east door beside the loading bay.",
    commonMisreadings: ["Uses the west door."],
  },
  {
    label: "P3",
    text: "Wear cut-resistant gloves when handling the glass.",
    critical: true,
    keyTerms: ["cut-resistant gloves", "glass"],
    checkQuestion: "You need to move a box of glass. What do you wear?",
    expectedAnswer: "Cut-resistant gloves, before touching the glass.",
    commonMisreadings: ["Wears ordinary gloves."],
  },
  {
    label: "P4",
    text: "Report every broken pallet before moving it.",
    critical: true,
    keyTerms: ["broken pallet", "report before moving"],
    checkQuestion: "You find a pallet with a broken board. What comes first?",
    expectedAnswer: "Report the broken pallet before moving it.",
    commonMisreadings: ["Moves it first and reports later."],
  },
] as const;

let client: AiClient;

beforeAll(async () => {
  const result = await applyMigrations({ reset: true });
  expect(result.version).toBe("0006");
  configureGatewayEnv();
}, 120_000);

afterAll(() => {
  cleanupGatewayEnv();
});

beforeEach(() => {
  resetRateLimits();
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
  options: {
    token?: string;
    body?: unknown;
    ifNoneMatch?: string;
    ai?: AiClient;
  } = {},
): Promise<Response> {
  const headers: Record<string, string> = {};
  if (options.token) headers["x-crew-token"] = options.token;
  if (options.body !== undefined) headers["content-type"] = "application/json";
  if (options.ifNoneMatch) headers["if-none-match"] = options.ifNoneMatch;
  const request = new Request(`http://readback.test${path}`, {
    method,
    headers,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });
  return handleApi(request, { ai: options.ai ?? client });
}

async function json<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

async function newCrew(): Promise<CreateCrewResponse> {
  const response = await api("POST", "/api/crews", { body: {} });
  expect(response.status).toBe(201);
  return json<CreateCrewResponse>(response);
}

type SplitPointInput = {
  label: string;
  text: string;
  critical: boolean;
  keyTerms: readonly string[];
  checkQuestion: string;
  expectedAnswer: string;
  commonMisreadings: readonly string[];
};

function splitFor(points: readonly SplitPointInput[] = SEED_POINTS): string {
  return JSON.stringify({
    points: points.map((point) => ({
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

function translated(labels: readonly string[] = LABELS, prefix = "Texto del turno"): string {
  return JSON.stringify({
    items: labels.map((label) => ({
      label,
      text_native: `${prefix} ${label}.`,
      question_native: `¿Qué haces en ${label}?`,
    })),
  });
}

function backTranslated(labels: readonly string[] = LABELS, prefix = "Shift text"): string {
  return JSON.stringify({
    items: labels.map((label) => ({
      label,
      text_back: `${prefix} ${label}.`,
      question_back: `What do you do in ${label}?`,
    })),
  });
}

function compared(
  verdict: "match" | "minor_drift" | "lost_detail" | "meaning_changed",
  labels: readonly string[] = LABELS,
  note = "",
): string {
  return JSON.stringify({
    items: labels.map((label) => ({ label, verdict, note })),
  });
}

function comparedMixed(seriousLabels: readonly string[]): string {
  return JSON.stringify({
    items: LABELS.map((label) => ({
      label,
      verdict: seriousLabels.includes(label) ? "lost_detail" : "match",
      note: seriousLabels.includes(label) ? "Key term lost specificity." : "",
    })),
  });
}

describe("API core", () => {
  it("creates a private crew, five workers and a seed brief", async () => {
    const crew = await newCrew();
    expect(crew.crewToken.length).toBeGreaterThan(40);

    const stateResponse = await api("GET", `/api/crews/${crew.crewId}`, {
      token: crew.crewToken,
    });
    expect(stateResponse.status).toBe(200);
    const state = await json<CrewStateDTO>(stateResponse);
    expect(state.crew.name).toBe("Dock 3 · Night shift");
    expect(state.crew.supervisor).toBe("Sam Patel");
    expect(state.workers).toHaveLength(5);
    expect(state.workers.map((worker) => worker.languageCode)).toEqual([
      "es",
      "tl",
      "ne",
      "vi",
      null,
    ]);
    expect(state.briefs).toHaveLength(1);
    expect(state.briefs[0]?.isSeed).toBe(true);
    expect(state.briefs[0]?.status).toBe("draft");

    const unauthorized = await api("GET", `/api/crews/${crew.crewId}`);
    expect(unauthorized.status).toBe(401);
    const wrongToken = await api("GET", `/api/crews/${crew.crewId}`, { token: "nope" });
    expect(wrongToken.status).toBe(401);
  });

  it("runs split, translate, verify and send end to end", async () => {
    const crew = await newCrew();
    await query("DELETE FROM stage_cache");
    useGateway({
      anthropic: [splitFor(), translated(), translated(), translated(), translated()],
      google: [backTranslated(), backTranslated(), backTranslated(), backTranslated()],
      openai: [
        compared("match"),
        compared("match"),
        compared("match"),
        compared("match"),
      ],
    });

    const splitResponse = await api("POST", `/api/briefs/${crew.briefId}/stage/split`, {
      token: crew.crewToken,
    });
    expect(splitResponse.status).toBe(200);
    const splitState = await json<BriefStateDTO>(splitResponse);
    expect(splitState.brief.status).toBe("split_done");
    expect(splitState.points).toHaveLength(4);
    expect(splitState.points[2]?.keyTerms).toContain("nitrile gloves");
    expect(splitState.failures).toEqual([]);

    const translateResponse = await api(
      "POST",
      `/api/briefs/${crew.briefId}/stage/translate`,
      { token: crew.crewToken },
    );
    expect(translateResponse.status).toBe(200);
    const translatedState = await json<BriefStateDTO>(translateResponse);
    expect(translatedState.brief.status).toBe("translated");
    expect(translatedState.languages).toHaveLength(4);
    expect(translatedState.translations.filter((item) => item.isCurrent)).toHaveLength(16);
    for (const language of translatedState.languages) {
      expect(language.status).toBe("translated");
      expect(language.total).toBe(4);
    }

    const verifyResponse = await api("POST", `/api/briefs/${crew.briefId}/stage/verify`, {
      token: crew.crewToken,
    });
    expect(verifyResponse.status).toBe(200);
    const verifiedState = await json<BriefStateDTO>(verifyResponse);
    expect(verifiedState.brief.status).toBe("verified");
    expect(verifiedState.failures).toEqual([]);
    for (const language of verifiedState.languages) {
      expect(language.status).toBe("verified");
      expect(language.verifiedCount).toBe(4);
      expect(language.retried).toBe(false);
    }
    expect(
      verifiedState.translations
        .filter((item) => item.isCurrent)
        .every((item) => item.driftVerdict === "match"),
    ).toBe(true);

    const firstGet = await api("GET", `/api/briefs/${crew.briefId}`, {
      token: crew.crewToken,
    });
    expect(firstGet.status).toBe(200);
    const etag = firstGet.headers.get("etag");
    expect(etag).toMatch(/^".+"$/);
    const notModified = await api("GET", `/api/briefs/${crew.briefId}`, {
      token: crew.crewToken,
      ifNoneMatch: etag ?? "",
    });
    expect(notModified.status).toBe(304);

    const sendResponse = await api("POST", `/api/briefs/${crew.briefId}/stage/send`, {
      token: crew.crewToken,
    });
    expect(sendResponse.status).toBe(200);
    const sentState = await json<BriefStateDTO>(sendResponse);
    expect(sentState.brief.status).toBe("sent");
    expect(sentState.brief.sentAt).not.toBeNull();
    expect(sentState.deliveries).toHaveLength(5);
    expect(new Set(sentState.deliveries.map((delivery) => delivery.accessToken)).size).toBe(5);
    for (const delivery of sentState.deliveries) {
      expect(delivery.accessToken).toHaveLength(24);
      expect(delivery.status).toBe("sent");
    }

    const resend = await api("POST", `/api/briefs/${crew.briefId}/stage/send`, {
      token: crew.crewToken,
    });
    expect(resend.status).toBe(200);
    const resentState = await json<BriefStateDTO>(resend);
    expect(resentState.deliveries.map((delivery) => delivery.deliveryId)).toEqual(
      sentState.deliveries.map((delivery) => delivery.deliveryId),
    );

    const eventRows = await many<{ type: string }>(
      "SELECT type FROM events WHERE brief_id = $1 ORDER BY id",
      [crew.briefId],
    );
    expect(eventRows.filter((row) => row.type === "points_split")).toHaveLength(1);
    expect(eventRows.filter((row) => row.type === "translated")).toHaveLength(4);
    expect(eventRows.filter((row) => row.type === "translation_verified")).toHaveLength(4);
    expect(eventRows.filter((row) => row.type === "brief_sent")).toHaveLength(1);

    const providers = await many<{ provider: string }>(
      "SELECT DISTINCT provider FROM ai_calls WHERE brief_id = $1 ORDER BY provider",
      [crew.briefId],
    );
    expect(providers.map((row) => row.provider)).toEqual(["anthropic", "google", "openai"]);
  }, 60_000);

  it("holds a critical drift for approval, retries once, then sends", async () => {
    const crew = await newCrew();
    await query("DELETE FROM stage_cache");
    const instruction =
      "Night shift: aisle 7 is closed for maintenance. Use the east door beside the loading bay. Wear cut-resistant gloves when handling the glass. Report every broken pallet before moving it.";
    useGateway({
      anthropic: [
        splitFor(CUSTOM_POINTS),
        translated(),
        translated(),
        translated(),
        translated(),
        translated(["P1"], "Cierre definitivo"),
        translated(["P1"], "Cierre definitivo"),
        translated(["P1"], "Cierre definitivo"),
        translated(["P1"], "Cierre definitivo"),
      ],
      google: [
        backTranslated(),
        backTranslated(),
        backTranslated(),
        backTranslated(),
        backTranslated(["P1"], "Retry back"),
        backTranslated(["P1"], "Retry back"),
        backTranslated(["P1"], "Retry back"),
        backTranslated(["P1"], "Retry back"),
      ],
      openai: [
        comparedMixed(["P1"]),
        comparedMixed(["P1"]),
        comparedMixed(["P1"]),
        comparedMixed(["P1"]),
        compared("lost_detail", ["P1"], "Still no specificity."),
        compared("lost_detail", ["P1"], "Still no specificity."),
        compared("lost_detail", ["P1"], "Still no specificity."),
        compared("lost_detail", ["P1"], "Still no specificity."),
      ],
    });

    const briefResponse = await api("POST", "/api/briefs", {
      token: crew.crewToken,
      body: { crewId: crew.crewId, text: instruction },
    });
    expect(briefResponse.status).toBe(201);
    const created = await json<BriefStateDTO>(briefResponse);
    expect(created.brief.isSeed).toBe(false);
    const briefId = created.brief.id;

    expect(
      (
        await api("POST", `/api/briefs/${briefId}/stage/split`, {
          token: crew.crewToken,
        })
      ).status,
    ).toBe(200);

    expect(
      (
        await api("POST", `/api/briefs/${briefId}/stage/translate`, {
          token: crew.crewToken,
        })
      ).status,
    ).toBe(200);

    const verifyResponse = await api("POST", `/api/briefs/${briefId}/stage/verify`, {
      token: crew.crewToken,
    });
    expect(verifyResponse.status).toBe(200);
    const verified = await json<BriefStateDTO>(verifyResponse);
    expect(verified.brief.status).toBe("needs_approval");
    for (const language of verified.languages) {
      expect(language.status).toBe("needs_approval");
      expect(language.retried).toBe(true);
      expect(language.driftedLabels).toEqual(["P1"]);
    }
    expect(verified.translations).toHaveLength(20);

    const blocked = await api("POST", `/api/briefs/${briefId}/stage/send`, {
      token: crew.crewToken,
    });
    expect(blocked.status).toBe(409);
    const blockedBody = (await blocked.json()) as { error: { code: string } };
    expect(blockedBody.error.code).toBe("needs_approval");

    let last: BriefStateDTO | null = null;
    for (const code of ["es", "tl", "ne", "vi"]) {
      const approval = await api("POST", `/api/briefs/${briefId}/approve`, {
        token: crew.crewToken,
        body: { languageCode: code },
      });
      expect(approval.status).toBe(200);
      last = await json<BriefStateDTO>(approval);
    }
    expect(last?.brief.status).toBe("verified");
    expect(last?.approvals).toHaveLength(4);

    const approvals = await scalar<number>(
      "SELECT count(*)::int FROM translation_approvals WHERE brief_id = $1",
      [briefId],
    );
    expect(approvals).toBe(4);

    const sent = await api("POST", `/api/briefs/${briefId}/stage/send`, {
      token: crew.crewToken,
    });
    expect(sent.status).toBe(200);
    const sentState = await json<BriefStateDTO>(sent);
    expect(sentState.brief.status).toBe("sent");

    const driftEvents = await scalar<number>(
      "SELECT count(*)::int FROM events WHERE brief_id = $1 AND type = 'drift_detected'",
      [briefId],
    );
    expect(driftEvents).toBe(4);
    const approvalEvents = await scalar<number>(
      "SELECT count(*)::int FROM events WHERE brief_id = $1 AND type = 'translation_approved_unverified'",
      [briefId],
    );
    expect(approvalEvents).toBe(4);
  }, 60_000);

  it("copies the recorded run with fresh tokens and no fake AI calls", async () => {
    const crew = await newCrew();
    const response = await api("POST", `/api/briefs/${crew.briefId}/recorded`, {
      token: crew.crewToken,
    });
    expect(response.status).toBe(200);
    const state = await json<BriefStateDTO>(response);
    expect(state.recorded).toBe(true);
    expect(state.brief.source).toBe("recorded");
    expect(state.brief.status).toBe("sent");
    expect(state.points).toHaveLength(4);
    expect(state.translations).toHaveLength(17);
    expect(state.deliveries).toHaveLength(5);
    expect(state.clarifications).toHaveLength(2);
    expect(state.pending).toBe(false);
    for (const language of state.languages) {
      expect(language.status).toBe("verified");
    }
    const tagalog = state.languages.find((language) => language.code === "tl");
    expect(tagalog?.retried).toBe(true);
    expect(tagalog?.driftedLabels).toEqual([]);

    const ramon = state.deliveries.find((delivery) => delivery.workerName === "Ramón Ortiz");
    expect(ramon?.status).toBe("cleared");
    expect(ramon?.counts.understood).toBe(4);
    expect(ramon?.results.filter((result) => result.label === "P1")).toHaveLength(2);

    const counts = await crewRowCounts(crew.crewId);
    expect(counts).toMatchObject({
      points: 4,
      translations: 17,
      deliveries: 5,
      answers: 18,
      verdicts: 36,
      point_results: 18,
      clarifications: 2,
      ai_calls: 0,
      events: 3,
    });

    const templateTokens = await many<{ access_token: string }>(
      `SELECT access_token FROM deliveries
       WHERE brief_id = '00000000-0000-0000-0000-000000000002'`,
    );
    const copiedTokens = new Set(state.deliveries.map((delivery) => delivery.accessToken));
    for (const row of templateTokens) {
      expect(copiedTokens.has(row.access_token)).toBe(false);
    }

    const again = await api("POST", `/api/briefs/${crew.briefId}/recorded`, {
      token: crew.crewToken,
    });
    const againState = await json<BriefStateDTO>(again);
    expect(againState.deliveries.map((delivery) => delivery.deliveryId)).toEqual(
      state.deliveries.map((delivery) => delivery.deliveryId),
    );
    expect(
      await scalar<number>(
        "SELECT count(*)::int FROM events WHERE brief_id = $1 AND type = 'recorded_run_shown'",
        [crew.briefId],
      ),
    ).toBe(1);
  }, 60_000);

  it("rejects invalid input, unknown workers' tokens, and custom recorded runs", async () => {
    const crew = await newCrew();

    const shortBrief = await api("POST", "/api/briefs", {
      token: crew.crewToken,
      body: { crewId: crew.crewId, text: "Too short" },
    });
    expect(shortBrief.status).toBe(400);
    expect(((await shortBrief.json()) as { error: { code: string } }).error.code).toBe(
      "invalid_body",
    );

    const badId = await api("GET", "/api/briefs/not-a-uuid", { token: crew.crewToken });
    expect(badId.status).toBe(400);

    const custom = await api("POST", "/api/briefs", {
      token: crew.crewToken,
      body: {
        crewId: crew.crewId,
        text: "Use the north stair until the lift is repaired this afternoon.",
      },
    });
    const customState = await json<BriefStateDTO>(custom);
    const recorded = await api("POST", `/api/briefs/${customState.brief.id}/recorded`, {
      token: crew.crewToken,
    });
    expect(recorded.status).toBe(409);
    expect(((await recorded.json()) as { error: { code: string } }).error.code).toBe(
      "recorded_seed_only",
    );

    const unknownLanguage = await api("POST", `/api/briefs/${crew.briefId}/approve`, {
      token: crew.crewToken,
      body: { languageCode: "xx" },
    });
    expect(unknownLanguage.status).toBe(409);

    const missing = await api("GET", "/api/nope");
    expect(missing.status).toBe(404);
  });

  it("marks a stage failed when the gateway is absent, then still offers the recorded run", async () => {
    const crew = await newCrew();
    cleanupGatewayEnv();
    try {
      await query("DELETE FROM stage_cache");
      const failing = new AiClient({
        store: dbAiStore,
        fetchImpl: async () => {
          throw new Error("fetch should not run without gateway env");
        },
        timeoutMs: 1_000,
        cap: 1_000,
      });
      const split = await api("POST", `/api/briefs/${crew.briefId}/stage/split`, {
        token: crew.crewToken,
        ai: failing,
      });
      expect(split.status).toBe(503);
      const error = (await split.json()) as { error: { code: string; message: string } };
      expect(error.error.code).toBe("stage_failed");
      expect(error.error.message).toMatch(/Gateway/i);

      const stateResponse = await api("GET", `/api/briefs/${crew.briefId}`, {
        token: crew.crewToken,
      });
      const state = await json<BriefStateDTO>(stateResponse);
      expect(state.brief.status).toBe("failed");
      expect(state.brief.error).toMatch(/Gateway/i);

      const recorded = await api("POST", `/api/briefs/${crew.briefId}/recorded`, {
        token: crew.crewToken,
      });
      expect(recorded.status).toBe(200);
      const recordedState = await json<BriefStateDTO>(recorded);
      expect(recordedState.recorded).toBe(true);
    } finally {
      configureGatewayEnv();
    }
  }, 60_000);

  it("reports database, migration and gateway health without exposing keys", async () => {
    const response = await api("GET", "/api/health");
    expect(response.status).toBe(200);
    const body = await json<HealthDTO>(response);
    expect(body.db).toBe("ok");
    expect(body.migrations).toBe("0006");
    expect(body.gateway).toEqual({ anthropic: true, google: true, openai: true });
    expect(body.demoMode).toBe(false);
    expect(body.ai.creditCap).toBeGreaterThan(0);
    expect(body.ai.mode).toBe("normal");
    const raw = JSON.stringify(body);
    expect(raw).not.toContain("test-anthropic-key");
    expect(raw).not.toContain("test-openai-key");
    expect(raw).not.toContain("test-google-key");
  });
});

describe("recorded template integrity", () => {
  it("still has 18 scripted answers and 2 clarifications", async () => {
    const answers = await scalar<number>(
      `SELECT count(*)::int FROM answers a JOIN deliveries d ON d.id = a.delivery_id
       WHERE d.brief_id = '00000000-0000-0000-0000-000000000002'`,
    );
    expect(answers).toBe(18);
    const clarifications = await scalar<number>(
      `SELECT count(*)::int FROM clarifications c JOIN deliveries d ON d.id = c.delivery_id
       WHERE d.brief_id = '00000000-0000-0000-0000-000000000002'`,
    );
    expect(clarifications).toBe(2);
    const template = await one<{ is_template: boolean }>(
      "SELECT is_template FROM crews WHERE id = '00000000-0000-0000-0000-000000000003'",
    );
    expect(template?.is_template).toBe(true);
  });
});
