import type { BriefStatus, DeliveryStatus } from "../../shared/api";
import type { FinalVerdict, GraderVerdict } from "../../shared/verdict";

/** The client runs these stages in order; each is one function call. */
export const STAGE_ORDER = ["split", "translate", "verify", "send"] as const;
export type StageKey = (typeof STAGE_ORDER)[number];

export type StageMeta = {
  key: StageKey;
  label: string;
  /** What the stage is doing, in one plain sentence. */
  blurb: string;
  provider: string;
  model: string;
  tone: "amber" | "blue" | "green" | "violet";
};

export const STAGES: readonly StageMeta[] = [
  {
    key: "split",
    label: "Split",
    blurb: "Break the instruction into independent points",
    provider: "Claude",
    model: "claude-haiku-5-5",
    tone: "amber",
  },
  {
    key: "translate",
    label: "Translate",
    blurb: "One translation per crew language",
    provider: "Claude",
    model: "claude-haiku-5-5",
    tone: "amber",
  },
  {
    key: "verify",
    label: "Verify",
    blurb: "Blind back-translation, then compare the meaning",
    provider: "Gemini · GPT",
    model: "gemini-3.8-flash + gpt-5.4-nano",
    tone: "blue",
  },
  {
    key: "send",
    label: "Send",
    blurb: "Create a worker link for every person",
    provider: "Netlify Database",
    model: "postgres",
    tone: "green",
  },
];

export type StageRun = {
  status: "running" | "done" | "failed";
  ms: number | null;
};

export const BRIEF_RANK: Record<BriefStatus, number> = {
  draft: 0,
  failed: 0,
  split_done: 1,
  translated: 2,
  verified: 3,
  needs_approval: 3,
  sent: 4,
};

/** True when the brief status means the stage has already completed. */
export function stageDone(briefStatus: BriefStatus, stage: StageKey): boolean {
  const rank = BRIEF_RANK[briefStatus];
  switch (stage) {
    case "split":
      return rank >= 1;
    case "translate":
      return rank >= 2;
    case "verify":
      return rank >= 3;
    case "send":
      return rank >= 4;
  }
}

export type VerdictTone = "green" | "red" | "amber" | "slate" | "blue";

export type VerdictMeta = {
  glyph: string;
  label: string;
  tone: VerdictTone;
  rule: string;
};

export const VERDICT_META: Record<FinalVerdict, VerdictMeta> = {
  understood: {
    glyph: "✓",
    label: "Understood",
    tone: "green",
    rule: "Both graders agree the action is correct",
  },
  misunderstood: {
    glyph: "✗",
    label: "Misunderstood",
    tone: "red",
    rule: "At least one grader says the action is wrong",
  },
  unclear: {
    glyph: "?",
    label: "Unclear",
    tone: "amber",
    rule: "Too short, off-topic, or one check is missing",
  },
};

export const WAITING_META: VerdictMeta = {
  glyph: "·",
  label: "Waiting",
  tone: "slate",
  rule: "No verdict yet. A point stays open until both graders answer.",
};

export function verdictMeta(
  verdict: GraderVerdict | FinalVerdict | null | undefined,
): VerdictMeta {
  if (!verdict) return WAITING_META;
  return VERDICT_META[verdict];
}

export const DELIVERY_META: Record<
  DeliveryStatus,
  { label: string; tone: VerdictTone; glyph: string }
> = {
  sent: { label: "Waiting", tone: "slate", glyph: "·" },
  opened: { label: "Reading", tone: "blue", glyph: "·" },
  answered: { label: "Grading", tone: "blue", glyph: "·" },
  cleared: { label: "Cleared", tone: "green", glyph: "✓" },
  needs_followup: { label: "Needs follow-up", tone: "red", glyph: "✗" },
};

export const LANGUAGE_STATUS: Record<string, { label: string; tone: VerdictTone }> = {
  pending: { label: "Pending", tone: "slate" },
  translated: { label: "Translated", tone: "blue" },
  verified: { label: "Verified", tone: "green" },
  warning: { label: "Drift fixed", tone: "amber" },
  needs_approval: { label: "Needs approval", tone: "red" },
  approved: { label: "Approved", tone: "amber" },
  failed: { label: "Failed", tone: "red" },
};export type CellBadge = { glyph: string; label: string; tone: VerdictTone };

/**
 * A translation cell's badge. A serious drift on the current attempt is only
 * "fixed" when a later attempt replaced it; otherwise it is unverified.
 */
export function driftBadge(input: {
  attempt: number;
  retried: boolean;
  driftVerdict: string | null;
  isCurrent: boolean;
}): CellBadge {
  if (!input.isCurrent) {
    return input.attempt > 1
      ? { glyph: "↻", label: "Fixed", tone: "amber" }
      : { glyph: "⚠", label: "Replaced", tone: "amber" };
  }
  if (!input.driftVerdict) return { glyph: "·", label: "Not verified", tone: "slate" };
  if (input.driftVerdict === "match") {
    return input.retried
      ? { glyph: "↻", label: "Fixed", tone: "amber" }
      : { glyph: "✓", label: "Verified", tone: "green" };
  }
  if (input.driftVerdict === "minor_drift") {
    // Wording differs but a worker would act the same way: verified (spec §13.7).
    return input.retried
      ? { glyph: "↻", label: "Fixed", tone: "amber" }
      : { glyph: "✓", label: "Verified · wording", tone: "green" };
  }
  return { glyph: "⚠", label: "Unverified", tone: "red" };
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return (parts[0] ?? "?").slice(0, 2).toUpperCase();
  const first = parts[0] ?? "";
  const last = parts[parts.length - 1] ?? "";
  return `${first[0] ?? ""}${last[0] ?? ""}`.toUpperCase();
}

/**
 * The drawer's one-line history for a worker. `completedAt` is only set when a
 * worker clears, so "answered" comes from their latest stored answer; empty
 * steps are left out instead of printing "—".
 */
export function deliveryTimeline(delivery: {
  openedAt: string | null;
  completedAt: string | null;
  isSimulated: boolean;
  answers: readonly { createdAt: string }[];
}): string {
  const lastAnswer = delivery.answers
    .map((answer) => answer.createdAt)
    .filter((value) => !Number.isNaN(new Date(value).getTime()))
    .sort()
    .at(-1);
  const parts: string[] = [];
  if (delivery.openedAt) parts.push(`Opened ${localeTime(delivery.openedAt)}`);
  if (lastAnswer) parts.push(`Last answer ${localeTime(lastAnswer)}`);
  if (delivery.completedAt) parts.push(`Cleared ${localeTime(delivery.completedAt)}`);
  if (parts.length > 0) return parts.join(" · ");
  return delivery.isSimulated ? "Simulated · waiting to answer" : "Not opened yet";
}

export function localeTime(value: string | null | undefined, withSeconds = false): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleTimeString(undefined, {
    hour: "2-digit",
    minute: "2-digit",
    ...(withSeconds ? { second: "2-digit" } : {}),
  });
}

export function dateTime(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function countdownText(ms: number | null): string | null {
  if (ms === null) return null;
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function shortHash(hash: string | null | undefined): string {
  if (!hash) return "—";
  return `${hash.slice(0, 6)}…${hash.slice(-4)}`;
}

export function eventActorLabel(actor: string): string {
  switch (actor) {
    case "supervisor":
      return "Supervisor";
    case "worker":
      return "Worker";
    case "system":
      return "System";
    default:
      return "AI";
  }
}

/** One plain sentence for an event row, built from its stored payload. */
export function eventSummary(type: string, payload: Record<string, unknown>): string {
  const labels = Array.isArray(payload.labels) ? payload.labels.join(", ") : "";
  const language = typeof payload.languageCode === "string" ? payload.languageCode : "";
  switch (type) {
    case "crew_created":
      return "Crew created with five worker links.";
    case "brief_created":
      return `Briefing written${payload.seed ? " from the sample text" : ""} (${String(
        payload.characters ?? "?",
      )} characters).`;
    case "points_split":
      return `Split into ${String(payload.points ?? "?")} points${labels ? `: ${labels}` : ""}.`;
    case "ambiguity_flagged":
      return `Unclear phrase flagged: “${String(payload.phrase ?? "")}”.`;
    case "translated":
      return `Translated ${String(payload.points ?? "?")} points into ${language.toUpperCase()}.`;
    case "drift_detected":
      return `${language.toUpperCase()} drift detected${
        Array.isArray(payload.labels) ? ` on ${payload.labels.join(", ")}` : ""
      }.`;
    case "translation_retried":
      return `${language.toUpperCase()} re-translated after drift.`;
    case "translation_verified":
      return `${language.toUpperCase()} verified by blind back-translation.`;
    case "translation_approved_unverified":
      return `${language.toUpperCase()} approved without verification by the supervisor.`;
    case "brief_sent":
      return `Briefing sent to ${String(payload.deliveries ?? "?")} workers.`;
    case "delivery_opened":
      return "Worker opened the briefing.";
    case "answer_submitted":
      return `${String(payload.answers ?? "?")} answer(s) submitted for round ${String(
        payload.round ?? 1,
      )}.`;
    case "graded":
      return `Round ${String(payload.round ?? 1)} graded: ${String(
        payload.understood ?? 0,
      )} understood, ${String(payload.misunderstood ?? 0)} misunderstood, ${String(
        payload.unclear ?? 0,
      )} unclear.`;
    case "worker_cleared":
      return "Worker cleared every point.";
    case "followup_needed":
      return "Follow-up needed on at least one point.";
    case "clarification_sent":
      return `Clarification sent for ${String(payload.label ?? "a point")} (round ${String(
        payload.round ?? 2,
      )}).`;
    case "recorded_run_shown":
      return "Recorded run loaded (synthetic, read-only).";
    case "insight_generated":
      return `Phrasing suggestion generated for ${language.toUpperCase()}.`;
    default:
      return type.replaceAll("_", " ");
  }
}

export function pluralize(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}
