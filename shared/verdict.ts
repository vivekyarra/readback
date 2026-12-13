export type GraderVerdict = "understood" | "misunderstood" | "unclear";

export type FinalVerdict = GraderVerdict;

export type DriftVerdictName = "match" | "minor_drift" | "lost_detail" | "meaning_changed";

export type DriftAction = "verified" | "retry" | "needs_approval" | "warn";

/**
 * The agreement rule is deliberately conservative:
 * - a point is understood only when BOTH graders say understood;
 * - a single "misunderstood" is enough to keep it open;
 * - a missing grader can never produce "understood".
 */
export function finalVerdict(
  a: GraderVerdict | null | undefined,
  b: GraderVerdict | null | undefined,
): { verdict: FinalVerdict; note: string | null } {
  if (!a || !b) {
    return { verdict: "unclear", note: "Only one check completed" };
  }
  if (a === "understood" && b === "understood") {
    return { verdict: "understood", note: null };
  }
  if (a === "misunderstood" || b === "misunderstood") {
    return { verdict: "misunderstood", note: null };
  }
  return { verdict: "unclear", note: null };
}

export function isSeriousDrift(verdict: DriftVerdictName): boolean {
  return verdict === "lost_detail" || verdict === "meaning_changed";
}

/**
 * Code, not AI, decides what happens after a compare.
 * attempt is 1-based: a serious drift on attempt 1 gets one automatic retry.
 */
export function classifyDrift(
  verdict: DriftVerdictName,
  critical: boolean,
  attempt: number,
): DriftAction {
  if (!isSeriousDrift(verdict)) return "verified";
  if (attempt < 2) return "retry";
  return critical ? "needs_approval" : "warn";
}

export function isCleared(verdicts: readonly FinalVerdict[]): boolean {
  return verdicts.length > 0 && verdicts.every((verdict) => verdict === "understood");
}

export function summarizeResults(
  results: readonly { finalVerdict: FinalVerdict }[],
): "cleared" | "needs_followup" | "answered" {
  if (results.length === 0) return "answered";
  if (results.every((result) => result.finalVerdict === "understood")) return "cleared";
  if (results.some((result) => result.finalVerdict !== "understood")) return "needs_followup";
  return "answered";
}

export function verdictLabel(verdict: FinalVerdict | "pending"): string {
  switch (verdict) {
    case "understood":
      return "Understood";
    case "misunderstood":
      return "Misunderstood";
    case "unclear":
      return "Unclear";
    default:
      return "Waiting";
  }
}

export function verdictGlyph(verdict: FinalVerdict | "pending" | "running"): string {
  switch (verdict) {
    case "understood":
      return "✓";
    case "misunderstood":
      return "✗";
    case "unclear":
      return "?";
    case "running":
      return "…";
    default:
      return "·";
  }
}
