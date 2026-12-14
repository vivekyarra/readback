import { describe, expect, it } from "vitest";

import {
  answerablePoints,
  answerRound,
  clampAnswer,
  initialPhase,
  missingPoints,
  needsLanguageChoice,
  phaseAfterAnswer,
  phaseAfterPoll,
  pollsForChange,
  stepLabel,
} from "../../src/lib/worker";
import type { WorkerPointDTO, WorkerViewDTO } from "../../shared/api";

function point(overrides: Partial<WorkerPointDTO> = {}): WorkerPointDTO {
  return {
    pointId: "point-1",
    label: "P1",
    textNative: "Texto",
    questionNative: "¿Pregunta?",
    critical: true,
    round: 1,
    answered: false,
    answerText: null,
    clarificationId: null,
    understood: false,
    ...overrides,
  };
}

function view(overrides: Partial<WorkerViewDTO> = {}): WorkerViewDTO {
  return {
    crew: { id: "crew-1", name: "Dock 3", supervisor: "Sam" },
    briefId: "brief-1",
    deliveryId: "delivery-1",
    workerId: "worker-1",
    workerName: "You",
    role: "Supervisor",
    language: {
      code: "es",
      name: "Spanish",
      nativeName: "Español",
      dir: "ltr",
      speech: "es-ES",
    },
    canChooseLanguage: false,
    status: "sent",
    round: 1,
    points: [point()],
    clarifications: [],
    allUnderstood: false,
    pendingClarification: false,
    checking: false,
    recorded: false,
    sentAt: "2026-01-01T00:00:00.000Z",
    ...overrides,
  };
}

describe("worker state machine", () => {
  it("never lets a background poll pull a worker off the question screen", () => {
    // Regression: the 3 s poll reset "questions" to "brief" while status was "opened".
    expect(phaseAfterPoll("questions", view({ status: "opened" }))).toBe("questions");
    expect(phaseAfterPoll("brief", view({ status: "opened" }))).toBe("brief");
    // Real progress still moves the screen on.
    expect(phaseAfterPoll("questions", view({ status: "answered", checking: true }))).toBe(
      "checking",
    );
    expect(
      phaseAfterPoll("waiting", view({ status: "cleared", allUnderstood: true })),
    ).toBe("done");
  });

  it("asks for a language before anything else when the slot has none", () => {
    const current = view({ language: null, canChooseLanguage: true });
    expect(needsLanguageChoice(current)).toBe(true);
    expect(initialPhase(current)).toBe("language");
  });

  it("keeps the recorded run read-only even when every point is understood", () => {
    const current = view({
      recorded: true,
      status: "cleared",
      allUnderstood: true,
      points: [point({ answered: true, understood: true })],
    });
    expect(initialPhase(current)).toBe("brief");
    expect(pollsForChange(current)).toBe(false);
  });

  it("routes a fresh sent briefing to the briefing screen and answered state to waiting", () => {
    expect(initialPhase(view({ status: "sent" }))).toBe("brief");
    expect(initialPhase(view({ status: "opened" }))).toBe("brief");
    expect(initialPhase(view({ status: "answered" }))).toBe("waiting");
    expect(initialPhase(view({ status: "cleared", allUnderstood: true }))).toBe("done");
  });

  it("shows checking and clarification rounds before the done state", () => {
    expect(initialPhase(view({ checking: true, status: "answered" }))).toBe("checking");
    expect(
      initialPhase(
        view({
          pendingClarification: true,
          round: 2,
          points: [point({ round: 2, clarificationId: "clarification-1" })],
        }),
      ),
    ).toBe("questions");
    expect(initialPhase(view({ allUnderstood: true }))).toBe("done");
  });

  it("only asks clarified points again during a clarification round", () => {
    const current = view({
      pendingClarification: true,
      round: 2,
      points: [
        point({ pointId: "p1", label: "P1", answered: true, understood: true }),
        point({ pointId: "p2", label: "P2", round: 2, clarificationId: "c-1" }),
        point({ pointId: "p3", label: "P3", round: 2 }),
      ],
    });
    expect(answerablePoints(current).map((item) => item.pointId)).toEqual(["p2"]);
    expect(answerRound(current)).toBe(2);
    expect(missingPoints(current, { p2: "  " })).toHaveLength(1);
    expect(missingPoints(current, { p2: "route B" })).toHaveLength(0);
  });

  it("returns to the briefing when a submit leaves answerable points in a sent state", () => {
    const current = view({ status: "sent", points: [point({ answered: false })] });
    expect(phaseAfterAnswer(current)).toBe("brief");
    expect(phaseAfterAnswer(view({ status: "answered", checking: true }))).toBe("checking");
    expect(phaseAfterAnswer(view({ status: "needs_followup", pendingClarification: true }))).toBe(
      "questions",
    );
  });

  it("stops polling once the worker is cleared or waiting on a clarification answer", () => {
    expect(pollsForChange(view({ status: "cleared", allUnderstood: true }))).toBe(false);
    expect(pollsForChange(view({ status: "needs_followup" }))).toBe(true);
    expect(pollsForChange(view({ pendingClarification: true }))).toBe(false);
  });

  it("clamps drafts and formats progress", () => {
    expect(clampAnswer("abcdef", 3)).toBe("abc");
    expect(clampAnswer("abc", 5)).toBe("abc");
    expect(stepLabel(0, 4)).toBe("1 / 4");
    expect(stepLabel(3, 4)).toBe("4 / 4");
  });
});
