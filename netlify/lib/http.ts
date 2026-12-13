import { createHash } from "node:crypto";
import type { z } from "zod";

import { badRequest, errorBody, HttpError, isHttpError } from "./errors";

const MAX_BODY_BYTES = 1_200_000;

const BASE_HEADERS: Record<string, string> = {
  "cache-control": "no-store",
  "x-content-type-options": "nosniff",
};

export type JsonOptions = {
  status?: number;
  headers?: Record<string, string>;
};

export function jsonResponse(body: unknown, options: JsonOptions = {}): Response {
  return new Response(JSON.stringify(body), {
    status: options.status ?? 200,
    headers: {
      ...BASE_HEADERS,
      "content-type": "application/json; charset=utf-8",
      ...options.headers,
    },
  });
}

/** JSON with a content hash ETag; answers 304 when the client already has it. */
export function conditionalJson(request: Request, body: unknown): Response {
  const text = JSON.stringify(body);
  const tag = `"${createHash("sha256").update(text, "utf8").digest("base64url")}"`;
  const headers = {
    ...BASE_HEADERS,
    "content-type": "application/json; charset=utf-8",
    etag: tag,
  };

  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch && etagMatches(ifNoneMatch, tag)) {
    return new Response(null, { status: 304, headers });
  }
  return new Response(text, { status: 200, headers });
}

function etagMatches(header: string, tag: string): boolean {
  return header
    .split(",")
    .map((value) => value.trim().replace(/^W\//, ""))
    .some((value) => value === tag || value === "*");
}

export async function readJson<T>(request: Request, schema: z.ZodType<T>): Promise<T> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
    throw new HttpError(413, "body_too_large", "That request body is too large.");
  }

  let raw = "";
  try {
    raw = await request.text();
  } catch {
    throw badRequest("The request body could not be read.", "invalid_body");
  }
  if (raw.trim().length === 0) raw = "{}";
  if (Buffer.byteLength(raw, "utf8") > MAX_BODY_BYTES) {
    throw new HttpError(413, "body_too_large", "That request body is too large.");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw badRequest("The request body must be valid JSON.", "invalid_json");
  }

  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new HttpError(400, "invalid_body", "Some fields are missing or invalid.", {
      details: result.error.issues.slice(0, 8).map((issue) => ({
        path: issue.path.join("."),
        message: issue.message,
      })),
    });
  }
  return result.data;
}

export function errorResponse(error: unknown, requestId?: string): Response {
  const headers: Record<string, string> = {
    ...BASE_HEADERS,
    ...(requestId ? { "x-request-id": requestId } : {}),
  };

  if (isHttpError(error)) {
    return jsonResponse(errorBody(error), {
      status: error.status,
      headers: { ...headers, ...(error.headers ?? {}) },
    });
  }

  const detail = error instanceof Error ? error.message : String(error);
  console.error(`[readback] unhandled api error${requestId ? ` ${requestId}` : ""}: ${detail}`);
  return jsonResponse(errorBody(error), { status: 500, headers });
}
