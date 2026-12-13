import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import type {
  BriefStateDTO,
  CreateCrewResponse,
  WorkerViewDTO,
} from "../../shared/api";
import { SEED_ANSWERS, SEED_CLARIFICATIONS, SEED_POINTS } from "../../shared/demo";
import { AiClient } from "../../netlify/lib/ai/client";
import { dbAiStore } from "../../netlify/lib/ai/store";
import { many, query, scalar } from "../../netlify/lib/db";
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

async function runSeedPipeline(crew: CreateCrewResponse): Promise<BriefStateDTO> {
  const split = await api("POST", `/api/briefs/${crew.briefId}/stage/split`, {
    token: crew.crewToken,
  });
  expect(split.status).toBe(200);
  expect(
    (
      await api("POST", `/api/briefs/${crew.briefId}/stage/translate`, {
        token: crew.crewToken,
      })
    ).status,
  ).toBe(200);
  expect(
    (
      await api("POST", `/api/briefs/${crew.briefId}/stage/verify`, {
        token: crew.crewToken,
      })
    ).status,
  ).toBe(200);
  const send = await api("POST", `/api/briefs/${crew.briefId}/stage/send`, {
    token: crew.crewToken,
  });
  expect(send.status).toBe(200);
  return json<BriefStateDTO>(send);
}

describe("worker loop", () => {
  it("shows a worker only their briefing, grades an answer, and clears a clarified point", async () => {
    const crew = await newCrew();
    useGateway({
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
    });

    const sent = await runSeedPipeline(crew);
    const ramonDelivery = sent.deliveries.find((delivery) => delivery.workerName === "Ramón Ortiz");
    expect(ramonDelivery).toBeDefined();
    const token = ramonDelivery?.accessToken ?? "";
    expect(token).toHaveLength(24);

    const viewResponse = await api("GET", `/api/w/${token}`);
    expect(viewResponse.status).toBe(200);
    const view = await json<WorkerViewDTO>(viewResponse);
    expect(view.language?.code).toBe("es");
    expect(view.recorded).toBe(false);
    expect(view.status).toBe("opened");
    expect(view.round).toBe(1);
    expect(view.points).toHaveLength(4);
    expect(view.points.every((point) => point.textNative.length > 0)).toBe(true);
    expect(view.points[0]?.textNative).toContain("P1");
    // The worker payload never carries grader verdicts or another worker's data.
    expect(Object.keys(view)).not.toContain("deliveries");
    expect(JSON.stringify(view)).not.toContain("grader");

    const openedState = await json<BriefStateDTO>(
      await api("GET", `/api/briefs/${crew.briefId}`, { token: crew.crewToken }),
    );
    const openedDelivery = openedState.deliveries.find(
      (delivery) => delivery.workerName === "Ramón Ortiz",
    );
    expect(openedDelivery?.status).toBe("opened");

    const answers = view.points.map((point) => ({
      pointId: point.pointId,
      text: `Respuesta ${point.label}`,
    }));
    const firstAnswer = await api("POST", `/api/w/${token}/answers`, {
      body: { round: 1, answers },
    });
    expect(firstAnswer.status).toBe(200);
    const afterFirst = await json<{ worker: WorkerViewDTO }>(firstAnswer);
    expect(afterFirst.worker.status).toBe("needs_followup");
    expect(afterFirst.worker.allUnderstood).toBe(false);
    expect(afterFirst.worker.points.find((point) => point.label === "P1")?.understood).toBe(false);
    expect(afterFirst.worker.points.find((point) => point.label === "P2")?.understood).toBe(true);

    const p1 = view.points.find((point) => point.label === "P1");
    expect(p1).toBeDefined();
    const clarify = await api("POST", `/api/deliveries/${ramonDelivery?.deliveryId}/clarify`, {
      token: crew.crewToken,
      body: { pointId: p1?.pointId },
    });
    expect(clarify.status).toBe(200);
    const clarifiedState = await json<BriefStateDTO>(clarify);
    const frozen = SEED_CLARIFICATIONS.find(
      (row) => row.workerKey === "ramon" && row.label === "P1",
    );
    const clarification = clarifiedState.clarifications.find(
      (row) => row.deliveryId === ramonDelivery?.deliveryId,
    );
    expect(clarification?.clarificationNative).toBe(frozen?.clarificationNative);

    const pending = await json<WorkerViewDTO>(await api("GET", `/api/w/${token}`));
    expect(pending.pendingClarification).toBe(true);
    expect(pending.round).toBe(2);
    const pendingP1 = pending.points.find((point) => point.label === "P1");
    expect(pendingP1?.round).toBe(2);
    expect(pendingP1?.clarificationId).not.toBeNull();
    expect(pending.points.filter((point) => point.round === 2)).toHaveLength(1);

    const secondAnswer = await api("POST", `/api/w/${token}/answers`, {
      body: {
        round: 2,
        answers: [{ pointId: p1?.pointId, text: "No entro al pasillo 4, está cerrado." }],
      },
    });
    expect(secondAnswer.status).toBe(200);
    const afterSecond = await json<{ worker: WorkerViewDTO }>(secondAnswer);
    expect(afterSecond.worker.status).toBe("cleared");
    expect(afterSecond.worker.allUnderstood).toBe(true);
    expect(afterSecond.worker.points.every((point) => point.understood)).toBe(true);

    const types = await many<{ type: string }>(
      "SELECT type FROM events WHERE brief_id = $1 ORDER BY id",
      [crew.briefId],
    );
    const counts = types.reduce<Record<string, number>>((acc, row) => {
      acc[row.type] = (acc[row.type] ?? 0) + 1;
      return acc;
    }, {});
    expect(counts.delivery_opened).toBe(1);
    expect(counts.answer_submitted).toBe(2);
    expect(counts.graded).toBe(2);
    expect(counts.clarification_sent).toBe(1);
    expect(counts.worker_cleared).toBe(1);
    expect(counts.followup_needed).toBe(1);

    const verdicts = await scalar<number>(
      `SELECT count(*)::int FROM verdicts v
       JOIN answers a ON a.id = v.answer_id
       JOIN deliveries d ON d.id = a.delivery_id
       WHERE d.brief_id = $1`,
      [crew.briefId],
    );
    // Two graders for each of the four round-one answers and the one reanswer.
    expect(verdicts).toBe(10);
  }, 60_000);

  it("lets a simulated worker answer, get clarified, and clear in round two", async () => {
    const crew = await newCrew();
    useGateway({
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
    });

    const sent = await runSeedPipeline(crew);
    const ramon = sent.deliveries.find((delivery) => delivery.workerName === "Ramón Ortiz");
    expect(ramon).toBeDefined();

    const simulate = await api("POST", `/api/briefs/${crew.briefId}/simulate`, {
      token: crew.crewToken,
      body: { workerId: ramon?.workerId },
    });
    expect(simulate.status).toBe(200);
    const simulated = await json<BriefStateDTO>(simulate);
    const afterSimulate = simulated.deliveries.find(
      (delivery) => delivery.deliveryId === ramon?.deliveryId,
    );
    expect(afterSimulate?.status).toBe("needs_followup");

    const frozenAnswer = SEED_ANSWERS.find(
      (row) => row.workerKey === "ramon" && row.round === 1 && row.label === "P1",
    );
    const storedAnswer = await scalar<string>(
      `SELECT a.answer_text FROM answers a
       JOIN deliveries d ON d.id = a.delivery_id
       WHERE d.brief_id = $1 AND d.id = $2 AND a.round = 1 AND a.point_id = (
         SELECT id FROM points WHERE brief_id = $1 AND label = 'P1'
       )`,
      [crew.briefId, ramon?.deliveryId],
    );
    expect(storedAnswer).toBe(frozenAnswer?.answerText);

    const p1 = await scalar<string>(
      "SELECT id FROM points WHERE brief_id = $1 AND label = 'P1'",
      [crew.briefId],
    );
    const clarify = await api("POST", `/api/deliveries/${ramon?.deliveryId}/clarify`, {
      token: crew.crewToken,
      body: { pointId: p1 },
    });
    expect(clarify.status).toBe(200);

    const reanswer = await api(
      "POST",
      `/api/deliveries/${ramon?.deliveryId}/simulate-reanswer`,
      { token: crew.crewToken, body: { pointId: p1 } },
    );
    expect(reanswer.status).toBe(200);
    const cleared = await json<BriefStateDTO>(reanswer);
    const afterReanswer = cleared.deliveries.find(
      (delivery) => delivery.deliveryId === ramon?.deliveryId,
    );
    expect(afterReanswer?.status).toBe("cleared");
    expect(
      afterReanswer?.results.filter((result) => result.label === "P1").map((r) => r.finalVerdict),
    ).toEqual(["misunderstood", "understood"]);

    const frozen = SEED_CLARIFICATIONS.find(
      (row) => row.workerKey === "ramon" && row.label === "P1",
    );
    const clarification = await scalar<string>(
      "SELECT clarification_native FROM clarifications WHERE delivery_id = $1 AND round = 2",
      [ramon?.deliveryId],
    );
    expect(clarification).toBe(frozen?.clarificationNative);
  }, 60_000);

  it("translates a judge's language on demand and refuses to change it later", async () => {
    const crew = await newCrew();
    useGateway({
      anthropic: [
        splitFor(),
        translated(),
        translated(),
        translated(),
        translated(),
        translated(LABELS, "Texte du poste"),
      ],
      google: [
        backTranslated(),
        backTranslated(),
        backTranslated(),
        backTranslated(),
        backTranslated(LABELS, "French back"),
      ],
      openai: [compared(), compared(), compared(), compared(), compared()],
    });

    const sent = await runSeedPipeline(crew);
    const judge = sent.deliveries.find((delivery) => delivery.isJudgeSlot);
    expect(judge).toBeDefined();
    expect(judge?.languageCode).toBeNull();

    const view = await json<WorkerViewDTO>(await api("GET", `/api/w/${judge?.accessToken}`));
    expect(view.canChooseLanguage).toBe(true);
    expect(view.language).toBeNull();
    expect(view.points.every((point) => point.questionNative.length > 0)).toBe(true);

    const choose = await api("POST", `/api/w/${judge?.accessToken}/language`, {
      body: { languageCode: "fr" },
    });
    expect(choose.status).toBe(200);
    const chosen = (await json<{ worker: WorkerViewDTO }>(choose)).worker;
    expect(chosen.language?.code).toBe("fr");
    expect(chosen.canChooseLanguage).toBe(false);
    expect(chosen.points.every((point) => point.textNative.includes("Texte du poste"))).toBe(true);

    const french = await scalar<number>(
      `SELECT count(*)::int FROM translations t
       JOIN points p ON p.id = t.point_id
       WHERE p.brief_id = $1 AND t.language_code = 'fr' AND t.is_current`,
      [crew.briefId],
    );
    expect(french).toBe(4);

    const again = await api("POST", `/api/w/${judge?.accessToken}/language`, {
      body: { languageCode: "es" },
    });
    expect(again.status).toBe(409);
    const body = (await again.json()) as { error: { code: string } };
    expect(body.error.code).toBe("language_already_chosen");

    const briefStatus = await scalar<string>("SELECT status FROM briefs WHERE id = $1", [
      crew.briefId,
    ]);
    expect(briefStatus).toBe("sent");
  }, 60_000);

  it("transcribes a spoken answer and rejects unsupported audio", async () => {
    const crew = await newCrew();
    useGateway({
      anthropic: [splitFor(), translated(), translated(), translated(), translated()],
      google: [
        backTranslated(),
        backTranslated(),
        backTranslated(),
        backTranslated(),
        JSON.stringify({ text: "No entro al pasillo 4." }),
      ],
      openai: [compared(), compared(), compared(), compared()],
    });

    const sent = await runSeedPipeline(crew);
    const ramon = sent.deliveries.find((delivery) => delivery.workerName === "Ramón Ortiz");
    const token = ramon?.accessToken ?? "";

    const ok = await api("POST", `/api/w/${token}/transcribe`, {
      body: { audioBase64: "data:audio/webm;base64,AAAA", mime: "audio/webm;codecs=opus" },
    });
    expect(ok.status).toBe(200);
    expect(await json<{ text: string }>(ok)).toEqual({ text: "No entro al pasillo 4." });

    const bad = await api("POST", `/api/w/${token}/transcribe`, {
      body: { audioBase64: "AAAA", mime: "text/plain" },
    });
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { error: { code: string } }).error.code).toBe("audio_format");
  }, 60_000);

  it("keeps a worker's answers when both graders fail, then regrades the stored round", async () => {
    const crew = await newCrew();
    useGateway({
      anthropic: [splitFor(), translated(), translated(), translated(), translated()],
      google: [
        backTranslated(),
        backTranslated(),
        backTranslated(),
        backTranslated(),
        new Error("grader B is down"),
        gradeReply(roundOneVerdicts),
      ],
      openai: [
        compared(),
        compared(),
        compared(),
        compared(),
        new Error("grader A is down"),
        gradeReply(roundOneVerdicts),
      ],
    });

    const sent = await runSeedPipeline(crew);
    const ramon = sent.deliveries.find((delivery) => delivery.workerName === "Ramón Ortiz");
    const token = ramon?.accessToken ?? "";
    const view = await json<WorkerViewDTO>(await api("GET", `/api/w/${token}`));
    const answers = view.points.map((point) => ({
      pointId: point.pointId,
      text: `Respuesta guardada ${point.label}`,
    }));

    const failed = await api("POST", `/api/w/${token}/answers`, {
      body: { round: 1, answers },
    });
    expect(failed.status).toBe(503);
    expect(((await failed.json()) as { error: { code: string } }).error.code).toBe(
      "grading_failed",
    );

    const storedAfterFailure = await scalar<number>(
      "SELECT count(*)::int FROM answers WHERE delivery_id = $1 AND round = 1",
      [ramon?.deliveryId],
    );
    expect(storedAfterFailure).toBe(4);
    expect(
      await scalar<number>(
        "SELECT count(*)::int FROM point_results WHERE delivery_id = $1",
        [ramon?.deliveryId],
      ),
    ).toBe(0);

    const retry = await api("POST", `/api/w/${token}/answers`, {
      body: { round: 1, answers: answers.slice(0, 1) },
    });
    expect(retry.status).toBe(200);
    const regraded = await json<{ worker: WorkerViewDTO }>(retry);
    expect(regraded.worker.status).toBe("needs_followup");
    expect(
      await scalar<number>(
        "SELECT count(*)::int FROM answers WHERE delivery_id = $1 AND round = 1",
        [ramon?.deliveryId],
      ),
    ).toBe(4);
    expect(
      await scalar<number>(
        "SELECT count(*)::int FROM point_results WHERE delivery_id = $1 AND round = 1",
        [ramon?.deliveryId],
      ),
    ).toBe(4);
  }, 60_000);

  it("keeps the recorded run readable but locked, and rejects unknown worker tokens", async () => {
    const crew = await newCrew();

    const recordedResponse = await api("POST", `/api/briefs/${crew.briefId}/recorded`, {
      token: crew.crewToken,
    });
    expect(recordedResponse.status).toBe(200);
    const recorded = await json<BriefStateDTO>(recordedResponse);
    expect(recorded.brief.source).toBe("recorded");

    const delivery = recorded.deliveries.find((item) => item.workerName === "Ramón Ortiz");
    expect(delivery).toBeDefined();

    const viewResponse = await api("GET", `/api/w/${delivery?.accessToken}`);
    expect(viewResponse.status).toBe(200);
    const view = await json<WorkerViewDTO>(viewResponse);
    expect(view.recorded).toBe(true);
    expect(view.points.length).toBeGreaterThan(0);
    expect(view.points.every((point) => point.textNative.length > 0)).toBe(true);

    const answers = view.points.map((point) => ({
      pointId: point.pointId,
      text: "No puedo responder: es una demo grabada.",
    }));
    const lockedAnswer = await api("POST", `/api/w/${delivery?.accessToken}/answers`, {
      body: { round: 1, answers },
    });
    expect(lockedAnswer.status).toBe(409);
    expect(((await lockedAnswer.json()) as { error: { code: string } }).error.code).toBe(
      "recorded_locked",
    );

    const judge = recorded.deliveries.find((item) => item.isJudgeSlot);
    const lockedLanguage = await api("POST", `/api/w/${judge?.accessToken}/language`, {
      body: { languageCode: "fr" },
    });
    expect(lockedLanguage.status).toBe(409);
    expect(((await lockedLanguage.json()) as { error: { code: string } }).error.code).toBe(
      "recorded_locked",
    );

    const lockedSimulate = await api("POST", `/api/briefs/${crew.briefId}/simulate`, {
      token: crew.crewToken,
      body: { workerId: delivery?.workerId },
    });
    expect(lockedSimulate.status).toBe(409);
    expect(((await lockedSimulate.json()) as { error: { code: string } }).error.code).toBe(
      "recorded_locked",
    );

    const unknown = await api("GET", "/api/w/not-a-real-token");
    expect(unknown.status).toBe(404);
    expect(((await unknown.json()) as { error: { code: string } }).error.code).toBe(
      "bad_worker_token",
    );
  }, 60_000);
});
