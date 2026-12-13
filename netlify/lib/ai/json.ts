import type { z } from "zod";

export type JsonParseResult =
  | { ok: true; value: unknown }
  | { ok: false; message: string };

/**
 * Models occasionally wrap JSON in a Markdown fence or add one sentence of
 * preamble even when asked not to. Extract the JSON value without "fixing"
 * anything inside it.
 */
export function extractJson(text: string): JsonParseResult {
  const trimmed = text.replace(/^\uFEFF/, "").trim();
  if (trimmed.length === 0) return { ok: false, message: "empty output" };

  const direct = tryParse(trimmed);
  if (direct.ok) return direct;

  const fence = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(trimmed);
  if (fence?.[1]) {
    const fenced = tryParse(fence[1].trim());
    if (fenced.ok) return fenced;
  }

  for (const [open, close] of [
    ["{", "}"],
    ["[", "]"],
  ] as const) {
    const start = trimmed.indexOf(open);
    const end = trimmed.lastIndexOf(close);
    if (start !== -1 && end > start) {
      const sliced = tryParse(trimmed.slice(start, end + 1));
      if (sliced.ok) return sliced;
    }
  }

  return { ok: false, message: "no JSON object or array found" };
}

function tryParse(text: string): JsonParseResult {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (error) {
    return {
      ok: false,
      message: error instanceof Error ? error.message : "invalid JSON",
    };
  }
}

export type SchemaParseResult<T> =
  | { ok: true; data: T }
  | { ok: false; message: string };

export function parseWithSchema<T>(schema: z.ZodType<T>, value: unknown): SchemaParseResult<T> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return { ok: true, data: parsed.data as T };
  return { ok: false, message: formatIssues(parsed.error) };
}

export function parseJsonWithSchema<T>(
  schema: z.ZodType<T>,
  text: string,
): SchemaParseResult<T> {
  const extracted = extractJson(text);
  if (!extracted.ok) return extracted;
  return parseWithSchema(schema, extracted.value);
}

export function formatIssues(error: z.ZodError): string {
  return error.issues
    .slice(0, 8)
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "root";
      return `${path}: ${issue.message}`;
    })
    .join("; ");
}
