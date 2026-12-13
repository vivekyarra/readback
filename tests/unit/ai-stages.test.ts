import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { AiClient } from "../../netlify/lib/ai/client";
import {
  clarifyPoint,
  gradeAnswerPair,
  simulateWorker,
  splitInstruction,
  verifyLanguage,
} from "../../netlify/lib/ai/stages";
import type { PromptPoint } from "../../netlify/lib/ai/prompts";
import {
  cleanupGatewayEnv,
  configureGatewayEnv,
  gatewayMock,
} from "../support/ai";
import { MemoryAiStore } from "../support/ai";
import {
  POINT,
  SPANISH,
  backReply,
  gradeReply,
  splitReply,
} from "../support/fixtures";

beforeEach(configureGatewayEnv);
afterEach(cleanupGatewayEnv);

const SECOND: PromptPoint = {
  ...POINT,
  label: "P2",
  text: "Use route B along the dock wall.",
  key_terms: ["route B", "dock wall"],
  check_question: "Which route do you take to the back racks?",
  expected_answer: "Route B along the dock wall.",
};

function clientFor(
  store: MemoryAiStore,
  queues: Parameters<typeof gatewayMock>[0],
): { client: AiClient; mock: ReturnType<typeof gatewayMock> } {
  const mock = gatewayMock(queues);
  return { client: new AiClient({ store, fetchImpl: mock.fetchImpl, cap: 100 }), mock };
}

describe("split", () => {
  it("returns not_an_instruction without inventing points", async () => {
    const store = new MemoryAiStore();
    const { client } = clientFor(store, {
      anthropic: [JSON.stringify({ error: "not_an_instruction" })],
    });

    const result = await splitInstruction("Good morning everyone, have a nice day.", client);

    expect(result.kind).toBe("not_instruction");
    expect(store.calls).toHaveLength(1);
  });

  it("renumbers non-contiguous labels in order", async () => {
    const store = new MemoryAiStore();
    const payload = JSON.parse(splitReply());
    payload.points[0].label = "P7";
    payload.points[0].text = "Aisle 4 is closed for the whole shift.";
    const { client } = clientFor(store, { anthropic: [JSON.stringify(payload)] });

    const result = await splitInstruction("Aisle 4 is closed all shift.", client);

    expect(result.kind).toBe("instruction");
    if (result.kind !== "instruction") return;
    expect(result.points[0]?.label).toBe("P1");
  });
});

describe("verification", () => {
  it("keeps the first attempt and escalates when the retry cannot run", async () => {
    const store = new MemoryAiStore();
    const { client } = clientFor(store, {
      google: [backReply(["P1"], "Aisle 4 is closed.")],
      openai: [
        JSON.stringify({ items: [{ label: "P1", verdict: "lost_detail", note: "whole shift" }] }),
        { status: 500 },
      ],
      anthropic: [{ status: 500 }],
    });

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

    expect(result.action).toBe("needs_approval");
    expect(result.failedCritical).toBe(true);
    expect(result.retry?.failed).toBe(true);
    expect(result.items[0]?.attempt).toBe(1);
    expect(result.items[0]?.verdict).toBe("lost_detail");
  });
});

describe("two-grader agreement", () => {
  it("clears only points both graders understood", async () => {
    const store = new MemoryAiStore();
    const { client } = clientFor(store, {
      openai: [gradeReply(["P1", "P2"], "understood")],
      google: [
        JSON.stringify({
          items: [
            {
              label: "P1",
              verdict: "understood",
              evidence_quote: "pasillo 4 cerrado",
              answer_english: "Aisle 4 is closed.",
              misunderstanding: "",
              confidence: 0.8,
            },
            {
              label: "P2",
              verdict: "misunderstood",
              evidence_quote: "voy por el pasillo 4",
              answer_english: "I go through aisle 4.",
              misunderstanding: "Thinks route B is inside aisle 4.",
              confidence: 0.9,
            },
          ],
        }),
      ],
    });

    const result = await gradeAnswerPair({
      language: SPANISH,
      points: [POINT, SECOND],
      answers: [
        { label: "P1", question: "¿Qué ruta tomas?", answer: "No entro, está cerrado." },
        { label: "P2", question: "¿Qué ruta tomas?", answer: "Voy por el pasillo 4." },
      ],
      client,
    });

    expect(result.items[0]).toMatchObject({ finalVerdict: "understood", summary: null });
    expect(result.items[1]).toMatchObject({
      finalVerdict: "misunderstood",
      summary: "Thinks route B is inside aisle 4.",
    });
    expect(result.providers).toEqual({ a: "openai", b: "google" });
  });

  it("never turns a single grader into understanding", async () => {
    const store = new MemoryAiStore();
    const { client } = clientFor(store, {
      openai: [gradeReply(["P1"], "understood")],
      google: [{ status: 500 }],
      anthropic: [{ status: 500 }],
    });

    const result = await gradeAnswerPair({
      language: SPANISH,
      points: [POINT],
      answers: [{ label: "P1", question: "¿Qué ruta tomas?", answer: "No entro." }],
      client,
    });

    expect(result.items[0]).toMatchObject({
      finalVerdict: "unclear",
      summary: "Only one check completed",
      graderB: null,
    });
    expect(result.failures.b).toBeTruthy();
  });

  it("repairs a provider collision with a third model from another provider", async () => {
    const store = new MemoryAiStore();
    const { client } = clientFor(store, {
      openai: [{ status: 500 }, gradeReply(["P1"], "understood")],
      google: [{ status: 500 }],
      anthropic: [gradeReply(["P1"], "understood"), gradeReply(["P1"], "understood")],
    });

    const result = await gradeAnswerPair({
      language: SPANISH,
      points: [POINT],
      answers: [{ label: "P1", question: "¿Qué ruta tomas?", answer: "No entro." }],
      client,
    });

    expect(result.providers.a).toBe("anthropic");
    expect(result.providers.b).toBe("openai");
    expect(result.providers.a).not.toBe(result.providers.b);
    expect(result.items[0]?.finalVerdict).toBe("understood");
  });

  it("fails honestly when both graders are unavailable", async () => {
    const store = new MemoryAiStore();
    const { client } = clientFor(store, {
      openai: [{ status: 500 }],
      google: [{ status: 500 }],
      anthropic: [{ status: 500 }, { status: 500 }],
    });

    await expect(
      gradeAnswerPair({
        language: SPANISH,
        points: [POINT],
        answers: [{ label: "P1", question: "¿Qué ruta tomas?", answer: "No entro." }],
        client,
      }),
    ).rejects.toBeTruthy();
  });
});

describe("clarify and simulate", () => {
  it("returns a bilingual clarification and a new question", async () => {
    const store = new MemoryAiStore();
    const { client } = clientFor(store, {
      anthropic: [
        JSON.stringify({
          clarification_native: "El pasillo 4 está CERRADO. No entres.",
          clarification_english: "Aisle 4 is CLOSED. Do not enter.",
          question_native: "¿Qué haces si necesitas llegar a los estantes traseros?",
          question_english: "What do you do if you need the back racks?",
        }),
      ],
    });

    const result = await clarifyPoint({
      language: SPANISH,
      point: POINT,
      workerAnswer: "Voy por el pasillo 4.",
      misunderstanding: "Thinks aisle 4 is the nearest route.",
      client,
    });

    expect(result.clarification.clarification_native).toContain("CERRADO");
    expect(result.meta.stage).toBe("clarify");
  });

  it("role-plays a worker in their language", async () => {
    const store = new MemoryAiStore();
    const { client } = clientFor(store, {
      anthropic: [
        JSON.stringify({
          answers: [{ label: "P1", answer_native: "No entro, uso la ruta B." }],
        }),
      ],
    });

    const result = await simulateWorker({
      worker: {
        name: "Ramón",
        role: "Forklift operator",
        languageName: "Spanish",
        profile: "You understand everything.",
      },
      points: [
        {
          ...POINT,
          text_native: "El pasillo 4 está cerrado todo el turno.",
          question_native: "¿Qué ruta tomas?",
        },
      ],
      client,
    });

    expect(result.answers).toEqual([{ label: "P1", answerNative: "No entro, uso la ruta B." }]);
    expect(result.meta.stage).toBe("simulate");
  });
});
