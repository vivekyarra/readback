import { randomUUID } from "node:crypto";
import { z } from "zod";

import { LIMITS } from "../../../shared/constants";
import { createBrief, getBriefState } from "./briefs";
import { getCalls } from "./calls";
import { createCrew, getCrewState } from "./crews";
import { health } from "./health";
import { getInsights, suggestForLanguage } from "./insights";
import { getLedger } from "./ledger";
import { showRecordedRun } from "./recorded";
import type { ApiDeps } from "./stages";
import { approveStage, sendStage, splitStage, translateStage, verifyStage } from "./stages";
import { clarifyDelivery, simulateDelivery, simulateReanswer } from "./deliveries";
import {
  chooseLanguage,
  submitAnswers,
  transcribeForWorker,
  workerViewByToken,
} from "./worker";
import { conditionalJson, errorResponse, jsonResponse, readJson } from "../http";
import { enforceRateLimit } from "../rate";
import { badRequest, HttpError } from "../errors";

const idSchema = z.string().uuid("id must be a UUID");

const createBriefSchema = z.object({
  crewId: z.string().uuid("crewId must be a UUID"),
  text: z
    .string()
    .trim()
    .min(LIMITS.instructionMin, `Write at least ${LIMITS.instructionMin} characters.`)
    .max(LIMITS.instructionMax, `Keep the instruction under ${LIMITS.instructionMax} characters.`),
});

const approveSchema = z.object({
  languageCode: z.string().trim().min(2).max(8),
});

const createCrewSchema = z.object({}).passthrough();

const workerIdSchema = z.object({
  workerId: z.string().uuid("workerId must be a UUID"),
});

const pointIdSchema = z.object({
  pointId: z.string().uuid("pointId must be a UUID"),
});

const workerLanguageSchema = z.object({
  languageCode: z.string().trim().min(2).max(8),
});

const workerAnswersSchema = z.object({
  round: z.number().int().min(1).max(LIMITS.maxClarificationRounds),
  answers: z
    .array(
      z.object({
        pointId: z.string().uuid("pointId must be a UUID"),
        text: z.string().trim().min(1).max(LIMITS.answerMax),
        viaVoice: z.boolean().optional(),
      }),
    )
    .min(1)
    .max(LIMITS.maxPoints),
});

const transcribeSchema = z.object({
  audioBase64: z.string().min(1, "Record something first."),
  mime: z.string().trim().min(3).max(80),
});

function uuidParam(value: string): string {
  const result = idSchema.safeParse(value);
  if (!result.success) throw badRequest("That id is not valid.", "invalid_id");
  return result.data;
}

function methodNotAllowed(allowed: readonly string[]): HttpError {
  return new HttpError(405, "method_not_allowed", "That method is not supported for this route.", {
    headers: { allow: allowed.join(", ") },
  });
}

function redactPath(pathname: string): string {
  return pathname.replace(/^\/api\/w\/[^/]+/, "/api/w/:token");
}

export async function handleApi(request: Request, deps: ApiDeps = {}): Promise<Response> {
  const requestId = randomUUID();
  const started = Date.now();
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, "") || "/";
  const method = request.method.toUpperCase();
  let response: Response;

  try {
    response = await route(request, method, pathname, deps);
  } catch (error) {
    response = errorResponse(error, requestId);
  }

  if (!response.headers.has("x-request-id")) {
    response.headers.set("x-request-id", requestId);
  }
  if (!response.headers.has("cache-control")) {
    response.headers.set("cache-control", "no-store");
  }

  const elapsed = Date.now() - started;
  console.log(
    `[readback] ${method} ${redactPath(pathname)} ${response.status} ${elapsed}ms ${requestId}`,
  );
  return response;
}

async function route(
  request: Request,
  method: string,
  pathname: string,
  deps: ApiDeps,
): Promise<Response> {
  if (pathname === "/api/health") {
    if (method !== "GET") throw methodNotAllowed(["GET"]);
    return jsonResponse(await health());
  }

  if (pathname === "/api/crews") {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    enforceRateLimit(request, "crew:create", 10);
    const body = await readJson(request, createCrewSchema);
    void body;
    return jsonResponse(await createCrew(), { status: 201 });
  }

  const crewMatch = /^\/api\/crews\/([^/]+)$/.exec(pathname);
  if (crewMatch?.[1]) {
    if (method !== "GET") throw methodNotAllowed(["GET"]);
    const crewId = uuidParam(crewMatch[1]);
    return jsonResponse(await getCrewState(request, crewId));
  }

  const ledgerMatch = /^\/api\/crews\/([^/]+)\/ledger$/.exec(pathname);
  if (ledgerMatch?.[1]) {
    if (method !== "GET") throw methodNotAllowed(["GET"]);
    const crewId = uuidParam(ledgerMatch[1]);
    enforceRateLimit(request, "crew:ledger", 60);
    return jsonResponse(await getLedger(request, crewId));
  }

  const insightsMatch = /^\/api\/crews\/([^/]+)\/insights$/.exec(pathname);
  if (insightsMatch?.[1]) {
    if (method !== "GET") throw methodNotAllowed(["GET"]);
    const crewId = uuidParam(insightsMatch[1]);
    enforceRateLimit(request, "crew:insights", 60);
    return jsonResponse(await getInsights(request, crewId));
  }

  const suggestMatch = /^\/api\/crews\/([^/]+)\/insights\/suggest$/.exec(pathname);
  if (suggestMatch?.[1]) {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    const crewId = uuidParam(suggestMatch[1]);
    enforceRateLimit(request, "crew:suggest", 10);
    const body = await readJson(request, approveSchema);
    return jsonResponse(await suggestForLanguage(request, crewId, body.languageCode, deps));
  }

  const callsMatch = /^\/api\/crews\/([^/]+)\/calls$/.exec(pathname);
  if (callsMatch?.[1]) {
    if (method !== "GET") throw methodNotAllowed(["GET"]);
    const crewId = uuidParam(callsMatch[1]);
    enforceRateLimit(request, "crew:calls", 60);
    return jsonResponse(await getCalls(request, crewId));
  }

  if (pathname === "/api/briefs") {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    enforceRateLimit(request, "brief:create", 30);
    const body = await readJson(request, createBriefSchema);
    return jsonResponse(await createBrief(request, body.crewId, body.text), { status: 201 });
  }

  const stageMatch = /^\/api\/briefs\/([^/]+)\/stage\/(split|translate|verify|send)$/.exec(
    pathname,
  );
  if (stageMatch?.[1] && stageMatch[2]) {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    const briefId = uuidParam(stageMatch[1]);
    const stage = stageMatch[2];
    enforceRateLimit(request, `stage:${stage}`, 30);
    switch (stage) {
      case "split":
        return jsonResponse(await splitStage(request, briefId, deps));
      case "translate":
        return jsonResponse(await translateStage(request, briefId, deps));
      case "verify":
        return jsonResponse(await verifyStage(request, briefId, deps));
      case "send":
        return jsonResponse(await sendStage(request, briefId, deps));
    }
  }

  const approveMatch = /^\/api\/briefs\/([^/]+)\/approve$/.exec(pathname);
  if (approveMatch?.[1]) {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    const briefId = uuidParam(approveMatch[1]);
    enforceRateLimit(request, "brief:approve", 30);
    const body = await readJson(request, approveSchema);
    return jsonResponse(await approveStage(request, briefId, body.languageCode, deps));
  }

  const recordedMatch = /^\/api\/briefs\/([^/]+)\/recorded$/.exec(pathname);
  if (recordedMatch?.[1]) {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    const briefId = uuidParam(recordedMatch[1]);
    enforceRateLimit(request, "brief:recorded", 20);
    return jsonResponse(await showRecordedRun(request, briefId));
  }

  const simulateMatch = /^\/api\/briefs\/([^/]+)\/simulate$/.exec(pathname);
  if (simulateMatch?.[1]) {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    const briefId = uuidParam(simulateMatch[1]);
    enforceRateLimit(request, "brief:simulate", 60);
    const body = await readJson(request, workerIdSchema);
    return jsonResponse(await simulateDelivery(request, briefId, body.workerId, deps));
  }

  const clarifyMatch = /^\/api\/deliveries\/([^/]+)\/clarify$/.exec(pathname);
  if (clarifyMatch?.[1]) {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    const deliveryId = uuidParam(clarifyMatch[1]);
    enforceRateLimit(request, "delivery:clarify", 30);
    const body = await readJson(request, pointIdSchema);
    return jsonResponse(await clarifyDelivery(request, deliveryId, body.pointId, deps));
  }

  const reanswerMatch = /^\/api\/deliveries\/([^/]+)\/simulate-reanswer$/.exec(pathname);
  if (reanswerMatch?.[1]) {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    const deliveryId = uuidParam(reanswerMatch[1]);
    enforceRateLimit(request, "delivery:reanswer", 60);
    const body = await readJson(request, pointIdSchema);
    return jsonResponse(await simulateReanswer(request, deliveryId, body.pointId, deps));
  }

  const workerTokenMatch = /^\/api\/w\/([^/]+)$/.exec(pathname);
  if (workerTokenMatch?.[1]) {
    if (method !== "GET") throw methodNotAllowed(["GET"]);
    enforceRateLimit(request, "worker:view", 120);
    return jsonResponse(await workerViewByToken(workerTokenMatch[1], { markOpened: true }));
  }

  const workerLanguageMatch = /^\/api\/w\/([^/]+)\/language$/.exec(pathname);
  if (workerLanguageMatch?.[1]) {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    enforceRateLimit(request, "worker:language", 10);
    const body = await readJson(request, workerLanguageSchema);
    const worker = await chooseLanguage(workerLanguageMatch[1], body.languageCode, deps);
    return jsonResponse({ worker });
  }

  const workerAnswersMatch = /^\/api\/w\/([^/]+)\/answers$/.exec(pathname);
  if (workerAnswersMatch?.[1]) {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    enforceRateLimit(request, "worker:answers", 20);
    const body = await readJson(request, workerAnswersSchema);
    const worker = await submitAnswers(workerAnswersMatch[1], body.round, body.answers, deps);
    return jsonResponse({ worker });
  }

  const workerTranscribeMatch = /^\/api\/w\/([^/]+)\/transcribe$/.exec(pathname);
  if (workerTranscribeMatch?.[1]) {
    if (method !== "POST") throw methodNotAllowed(["POST"]);
    enforceRateLimit(request, "worker:transcribe", 20);
    const body = await readJson(request, transcribeSchema);
    return jsonResponse(await transcribeForWorker(workerTranscribeMatch[1], body, deps));
  }

  const briefMatch = /^\/api\/briefs\/([^/]+)$/.exec(pathname);
  if (briefMatch?.[1]) {
    if (method !== "GET") throw methodNotAllowed(["GET"]);
    const briefId = uuidParam(briefMatch[1]);
    return conditionalJson(request, await getBriefState(request, briefId));
  }

  throw new HttpError(404, "not_found", "No such API route.", {
    hint: "Check the path and try again.",
  });
}
