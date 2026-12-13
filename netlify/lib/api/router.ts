import { randomUUID } from "node:crypto";
import { z } from "zod";

import { LIMITS } from "../../../shared/constants";
import { createBrief, getBriefState } from "./briefs";
import { createCrew, getCrewState } from "./crews";
import { health } from "./health";
import { showRecordedRun } from "./recorded";
import type { ApiDeps } from "./stages";
import { approveStage, sendStage, splitStage, translateStage, verifyStage } from "./stages";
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
