import type { WorkerPointDTO, WorkerViewDTO } from "../../shared/api";

/**
 * The worker page is a small state machine. Keeping the transitions pure makes
 * it possible to test the awkward cases (a stored answer whose grading failed,
 * a clarification that arrives while the worker is waiting) without a browser.
 */
export type WorkerPhase = "language" | "brief" | "questions" | "checking" | "waiting" | "done";

/** The points the worker still has to answer, for the round they are on. */
export function answerablePoints(view: WorkerViewDTO): WorkerPointDTO[] {
  if (view.pendingClarification) {
    return view.points.filter((point) => point.clarificationId !== null && !point.answered);
  }
  return view.points.filter((point) => !point.answered);
}

/** All answerable points share a round; this is what the POST must send. */
export function answerRound(view: WorkerViewDTO): number {
  return answerablePoints(view)[0]?.round ?? view.round;
}

export function needsLanguageChoice(view: WorkerViewDTO): boolean {
  return view.canChooseLanguage && view.language === null;
}

/**
 * The first screen after a load. A recorded run is always the read-only
 * briefing, even for the judge slot, because the server rejects answers there.
 */
export function initialPhase(view: WorkerViewDTO): WorkerPhase {
  if (needsLanguageChoice(view)) return "language";
  if (view.recorded) return "brief";
  if (view.allUnderstood || view.status === "cleared") return "done";
  if (view.pendingClarification) return "questions";
  if (view.checking) return "checking";
  if (view.status === "sent" || view.status === "opened") return "brief";
  return "waiting";
}

/** The screen after the worker submits (or after a poll returns new state). */
export function phaseAfterAnswer(view: WorkerViewDTO): WorkerPhase {
  if (needsLanguageChoice(view)) return "language";
  if (view.allUnderstood || view.status === "cleared") return "done";
  if (view.pendingClarification) return "questions";
  if (view.checking) return "checking";
  if (
    answerablePoints(view).length > 0 &&
    (view.status === "sent" || view.status === "opened")
  ) {
    return "brief";
  }
  return "waiting";
}

/**
 * The screen after a background poll. A poll must never pull a worker out of
 * the question screen (or back to the briefing) just because the server still
 * says "opened": only real progress (grading, a clarification, cleared) moves
 * the screen on.
 */
export function phaseAfterPoll(current: WorkerPhase, view: WorkerViewDTO): WorkerPhase {
  const next = phaseAfterAnswer(view);
  if ((current === "questions" || current === "brief") && next === "brief") return current;
  return next;
}

/**
 * Polling is only useful while the server is still working or the supervisor
 * may still send a clarification. It stops in the read-only recorded run.
 */
export function pollsForChange(view: WorkerViewDTO): boolean {
  if (view.recorded) return false;
  if (view.pendingClarification) return false;
  return (
    view.checking ||
    view.status === "answered" ||
    view.status === "needs_followup" ||
    view.status === "sent" ||
    view.status === "opened"
  );
}

/** Points with no text yet, so the page can point at the first empty box. */
export function missingPoints(
  view: WorkerViewDTO,
  drafts: Readonly<Record<string, string>>,
): WorkerPointDTO[] {
  return answerablePoints(view).filter(
    (point) => (drafts[point.pointId] ?? "").trim().length === 0,
  );
}

/** A compact 1-based progress label for the stepper. */
export function stepLabel(index: number, total: number): string {
  return `${Math.min(index + 1, total)} / ${total}`;
}

/** Clamp a stored draft to the server's per-answer limit. */
export function clampAnswer(text: string, max: number): string {
  return text.length > max ? text.slice(0, max) : text;
}
