import type { StageName } from "../../../shared/models";

export type CreditMode = "normal" | "soft" | "hard" | "off";

const DEFAULT_PRODUCTION_CAP = 100;
const DEFAULT_DEVELOPMENT_CAP = 50;

export function creditCap(): number {
  const raw = Number(process.env.AI_CREDIT_CAP);
  if (Number.isFinite(raw) && raw > 0) return raw;
  return process.env.NODE_ENV === "production" ? DEFAULT_PRODUCTION_CAP : DEFAULT_DEVELOPMENT_CAP;
}

/**
 * Netlify's credit period for this team runs from the 13th to the 12th.
 * `AI_BILLING_CYCLE_DAY` allows a different anchor without a code change.
 */
export function billingPeriodStart(now = new Date()): Date {
  const configured = Number(process.env.AI_BILLING_CYCLE_DAY ?? 13);
  const anchorDay = Number.isFinite(configured) ? Math.min(28, Math.max(1, configured)) : 13;
  const year = now.getUTCFullYear();
  const month = now.getUTCMonth();
  const day = now.getUTCDate();
  const start =
    day >= anchorDay
      ? new Date(Date.UTC(year, month, anchorDay))
      : new Date(Date.UTC(year, month - 1, anchorDay));
  return start;
}

export function creditMode(used: number, cap = creditCap()): CreditMode {
  if (!Number.isFinite(cap) || cap <= 0) return "off";
  const ratio = used / cap;
  if (ratio >= 1) return "off";
  if (ratio >= 0.85) return "hard";
  if (ratio >= 0.6) return "soft";
  return "normal";
}

/**
 * Cache hits are free and are checked before this policy runs. The policy only
 * governs a call that would spend credits.
 */
export function liveStageAllowed(stage: StageName, mode: CreditMode): boolean {
  if (mode === "off") return false;
  if (mode === "normal") return true;
  if (mode === "soft") return stage !== "suggest";
  // Hard: keep the cheap, high-value grading and clarification path available
  // for judges; pause new briefings, simulations and suggestions.
  return stage === "grade_a" || stage === "grade_b" || stage === "clarify";
}

export function modeExplanation(mode: CreditMode): string {
  switch (mode) {
    case "normal":
      return "Live AI is available.";
    case "soft":
      return "AI budget is in the soft range: suggestions and forced live runs are paused.";
    case "hard":
      return "AI budget is in the hard range: new live briefings are paused, but judge answers are still graded.";
    default:
      return "AI budget is exhausted: Readback is showing cached and recorded runs only.";
  }
}

export function creditSummary(used: number, cap = creditCap()): {
  used: number;
  cap: number;
  remaining: number;
  percent: number;
  mode: CreditMode;
} {
  const safeUsed = Math.max(0, used);
  return {
    used: Math.round(safeUsed * 1000) / 1000,
    cap,
    remaining: Math.max(0, Math.round((cap - safeUsed) * 1000) / 1000),
    percent: cap > 0 ? Math.min(100, (safeUsed / cap) * 100) : 100,
    mode: creditMode(safeUsed, cap),
  };
}
