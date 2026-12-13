import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AiClient } from "../../netlify/lib/ai/client";
import { compareTranslations, splitInstruction, translatePoints, verifyLanguage } from "../../netlify/lib/ai/stages";
import { backtranslatePrompt, splitPrompt } from "../../netlify/lib/ai/prompts";
import { backtranslateSchema, gradeSchema, splitSchema } from "../../netlify/lib/ai/schemas";
import {
  cleanupGatewayEnv,
  configureGatewayEnv,
  disableGatewayEnv,
  gatewayMock,
} from "../support/ai";
import { MemoryAiStore } from "../support/ai";
import { POINT, SPANISH, backReply, gradeReply, splitReply, translateReply } from "../support/fixtures";

beforeEach(() => {
  configureGatewayEnv();
});

afterEach(() => {
  cleanupGatewayEnv();
});

function splitSpec(instruction = "Aisle 4 is closed all shift.") {
  const prompt = splitPrompt(instruction);
  return {
    stage: "split" as const,
    system: prompt.system,
    user: prompt.user,
    schema: splitSchema,
  };
}

describe("AiClient", () => {
  it("calls the gateway, records telemetry and returns typed data", async () => {
    const store = new MemoryAiStore();
    const mock = gatewayMock({ anthropic: [splitReply()] });
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });

    const result = await client.json(splitSpec());

    expect(result.meta.provider).toBe("anthropic");
    expect(result.meta.model).toBe("claude-haiku-5-5");
    expect(result.meta.cached).toBe(false);
    expect(result.data).toHaveProperty("points");
    expect(store.calls).toHaveLength(1);
    expect(store.calls[0]).toMatchObject({
      stage: "split",
      provider: "anthropic",
      model: "claude-haiku-5-5",
      ok: true,
      isFallback: false,
      fromCache: false,
    });
    expect(store.calls[0]?.estCredits).toBeGreaterThan(0);
    expect(mock.calls[0]?.body).toMatchObject({
      model: "claude-haiku-5-5",
      messages: [{ role: "user" }],
    });
  });

  it("falls back to the next provider when the primary returns 500", async () => {
    const store = new MemoryAiStore();
    const mock = gatewayMock({
      anthropic: [{ status: 500 }],
      openai: [splitReply()],
    });
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });

    const result = await client.json(splitSpec());

    expect(result.meta.model).toBe("gpt-5.4-mini");
    expect(result.meta.provider).toBe("openai");
    expect(result.meta.fallback).toBe(true);
    expect(store.calls.map((call) => call.ok)).toEqual([false, true]);
    expect(store.calls[1]?.isFallback).toBe(true);
  });

  it("repairs invalid JSON once on the same model", async () => {
    const store = new MemoryAiStore();
    const mock = gatewayMock({
      anthropic: ["This is not JSON.", splitReply()],
    });
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });

    const result = await client.json(splitSpec());

    expect(result.meta.repaired).toBe(true);
    expect(result.meta.fallback).toBe(false);
    expect(result.meta.model).toBe("claude-haiku-5-5");
    expect(store.calls).toHaveLength(2);
    expect(store.calls[0]?.ok).toBe(false);
    expect(store.calls[1]?.ok).toBe(true);
  });

  it("serves an identical input from the stage cache and labels the hit", async () => {
    const store = new MemoryAiStore();
    const mock = gatewayMock({ anthropic: [splitReply()] });
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });

    const first = await client.json(splitSpec());
    const second = await client.json(splitSpec());

    expect(first.meta.cached).toBe(false);
    expect(second.meta.cached).toBe(true);
    expect(second.meta.at).toBe("2026-12-13T09:00:00.000Z");
    expect(mock.calls).toHaveLength(1);
    expect(store.calls).toHaveLength(2);
    expect(store.calls[1]).toMatchObject({ fromCache: true, estCredits: 0, ok: true });
  });

  it("keeps the cache on at the soft limit even when a live run is requested", async () => {
    const store = new MemoryAiStore();
    const mock = gatewayMock({ anthropic: [splitReply()] });
    const firstClient = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });
    await firstClient.json(splitSpec());

    store.credits = 65;
    const secondClient = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });
    const result = await secondClient.json({ ...splitSpec(), context: { skipCache: true } });

    expect(result.meta.cached).toBe(true);
    expect(mock.calls).toHaveLength(1);
  });

  it("blocks a new live briefing at the hard limit", async () => {
    const store = new MemoryAiStore();
    store.credits = 90;
    const mock = gatewayMock({ anthropic: [splitReply()] });
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });

    await expect(client.json(splitSpec())).rejects.toMatchObject({
      code: "credit_guard",
      retryable: false,
    });
    expect(mock.calls).toHaveLength(0);
  });

  it("still allows grading at the hard limit", async () => {
    const store = new MemoryAiStore();
    store.credits = 90;
    const mock = gatewayMock({ openai: [gradeReply(["P1"], "understood")] });
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });
    const prompt = splitPrompt("Aisle 4 is closed all shift.");

    const result = await client.json({
      stage: "grade_a",
      system: prompt.system,
      user: prompt.user,
      schema: gradeSchema,
    });

    expect(result.meta.provider).toBe("openai");
    expect(mock.calls).toHaveLength(1);
  });

  it("chooses a fallback that preserves provider independence", async () => {
    const store = new MemoryAiStore();
    const mock = gatewayMock({
      google: [{ status: 500 }],
      openai: [backReply()],
    });
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });
    const prompt = backtranslatePrompt(SPANISH, [
      { label: "P1", text_native: "El pasillo 4 está cerrado.", question_native: "¿Qué ruta tomas?" },
    ]);

    const result = await client.json({
      stage: "backtranslate",
      system: prompt.system,
      user: prompt.user,
      schema: backtranslateSchema,
      disallowProviders: ["anthropic"],
    });

    expect(result.meta.provider).toBe("openai");
    expect(result.meta.model).toBe("gpt-5.4-nano");
    expect(result.meta.fallback).toBe(true);
  });

  it("reports missing gateway configuration without inventing a result", async () => {
    disableGatewayEnv();
    const store = new MemoryAiStore();
    const mock = gatewayMock({});
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });

    await expect(client.json(splitSpec())).rejects.toMatchObject({
      code: "missing_gateway_env",
      retryable: false,
    });
    expect(mock.calls).toHaveLength(0);
  });

  it("records the language on every per-language call", async () => {
    const store = new MemoryAiStore();
    const mock = gatewayMock({ anthropic: [translateReply()] });
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });

    await translatePoints(SPANISH, [POINT], { client, context: { briefId: null } });

    expect(store.calls).toHaveLength(1);
    expect(store.calls[0]).toMatchObject({ stage: "translate", languageCode: "es", ok: true });
  });

  it("keeps compare and split helpers on the same typed path", async () => {
    const store = new MemoryAiStore();
    const mock = gatewayMock({
      anthropic: [splitReply(), translateReply()],
      openai: [JSON.stringify({ items: [{ label: "P1", verdict: "match", note: "" }] })],
    });
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });

    const split = await splitInstruction("Aisle 4 is closed all shift.", client);
    expect(split.kind).toBe("instruction");
    if (split.kind !== "instruction") return;

    const translate = await translatePoints(SPANISH, split.points, { client });
    const compare = await compareTranslations(
      SPANISH,
      split.points,
      [{ label: "P1", text_back: "Aisle 4 is closed.", question_back: "Which route?" }],
      { client },
    );

    expect(translate.items).toHaveLength(1);
    expect(compare.items[0]?.verdict).toBe("match");
    expect(store.calls.map((call) => call.stage)).toEqual(["split", "translate", "compare"]);
  });

  it("verifies a language, retries one drifted point and re-checks it", async () => {
    const store = new MemoryAiStore();
    const mock = gatewayMock({
      google: [
        backReply(["P1"], "Aisle 4 is closed."),
        backReply(["P1"], "Aisle 4 is closed for the whole shift."),
      ],
      openai: [
        JSON.stringify({ items: [{ label: "P1", verdict: "lost_detail", note: "whole shift" }] }),
        JSON.stringify({ items: [{ label: "P1", verdict: "match", note: "" }] }),
      ],
      anthropic: [translateReply(["P1"], "El pasillo 4 está cerrado todo el turno.")],
    });
    const client = new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 });

    const result = await verifyLanguage({
      language: SPANISH,
      points: [POINT],
      translations: [
        {
          label: "P1",
          text_native: "El pasillo 4 está cerrado.",
          question_native: "¿Qué ruta tomas?",
        },
      ],
      translatorProvider: "anthropic",
      client,
    });

    expect(result.action).toBe("verified");
    expect(result.items[0]?.attempt).toBe(2);
    expect(result.items[0]?.verdict).toBe("match");
    expect(result.retry?.labels).toEqual(["P1"]);
    expect(result.retry?.failed).toBe(false);
    expect(store.calls.map((call) => call.stage)).toEqual([
      "backtranslate",
      "compare",
      "translate",
      "backtranslate",
      "compare",
    ]);
  });
});
