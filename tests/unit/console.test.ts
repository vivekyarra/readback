import { describe, expect, it } from "vitest";

import { BRIEF_RANK, DELIVERY_META, deliveryTimeline, driftBadge, eventSummary, initials, pluralize, stageDone, shortHash, verdictMeta } from "../../src/lib/console";
import type { BriefStatus } from "../../shared/api";

describe("console presentation helpers", () => {
  it("shows when a worker last answered, never a bare dash", () => {
    // Regression: "Answered —" was shown for workers who had answered but not cleared.
    const answered = deliveryTimeline({
      openedAt: "2026-12-14T16:04:00.000Z",
      completedAt: null,
      isSimulated: false,
      answers: [
        { createdAt: "2026-12-14T16:05:00.000Z" },
        { createdAt: "2026-12-14T16:06:00.000Z" },
      ],
    });
    expect(answered).toMatch(/^Opened .+ · Last answer .+$/);
    expect(answered).not.toContain("—");
    expect(answered).not.toContain("Cleared");

    const simulated = deliveryTimeline({
      openedAt: null,
      completedAt: "2026-12-14T16:07:00.000Z",
      isSimulated: true,
      answers: [{ createdAt: "2026-12-14T16:05:00.000Z" }],
    });
    expect(simulated).toMatch(/^Last answer .+ · Cleared .+$/);

    expect(
      deliveryTimeline({ openedAt: null, completedAt: null, isSimulated: false, answers: [] }),
    ).toBe("Not opened yet");
  });

  it("ranks brief statuses monotonically from draft to sent", () => {
    const order: BriefStatus[] = [
      "draft",
      "split_done",
      "translated",
      "verified",
      "sent",
    ];
    for (let index = 1; index < order.length; index += 1) {
      const previous = BRIEF_RANK[order[index - 1] ?? "draft"];
      const next = BRIEF_RANK[order[index] ?? "draft"];
      expect(next).toBeGreaterThan(previous);
    }
    expect(BRIEF_RANK.needs_approval).toBe(BRIEF_RANK.verified);
    expect(BRIEF_RANK.failed).toBe(BRIEF_RANK.draft);
  });

  it("resumes a retry from the first stage that has not completed", () => {
    expect(stageDone("draft", "split")).toBe(false);
    expect(stageDone("split_done", "split")).toBe(true);
    expect(stageDone("split_done", "translate")).toBe(false);
    expect(stageDone("translated", "translate")).toBe(true);
    expect(stageDone("translated", "verify")).toBe(false);
    expect(stageDone("needs_approval", "verify")).toBe(true);
    expect(stageDone("verified", "send")).toBe(false);
    expect(stageDone("sent", "send")).toBe(true);
    // A failed brief re-enters at split; split is idempotent on the server.
    expect(stageDone("failed", "split")).toBe(false);
  });

  it("badges a verified cell and marks a retried match as fixed", () => {
    expect(
      driftBadge({ attempt: 1, retried: false, driftVerdict: "match", isCurrent: true }),
    ).toMatchObject({ glyph: "✓", label: "Verified", tone: "green" });
    expect(
      driftBadge({ attempt: 2, retried: true, driftVerdict: "match", isCurrent: true }),
    ).toMatchObject({ glyph: "↻", label: "Fixed", tone: "amber" });
    expect(
      driftBadge({ attempt: 2, retried: true, driftVerdict: "lost_detail", isCurrent: true }),
    ).toMatchObject({ glyph: "⚠", label: "Unverified", tone: "red" });
    expect(
      driftBadge({ attempt: 1, retried: true, driftVerdict: "minor_drift", isCurrent: true }),
    ).toMatchObject({ glyph: "↻", label: "Fixed", tone: "amber" });
    expect(
      driftBadge({ attempt: 1, retried: false, driftVerdict: "minor_drift", isCurrent: true }),
    ).toMatchObject({ glyph: "✓", label: "Verified · wording", tone: "green" });
    expect(
      driftBadge({ attempt: 1, retried: true, driftVerdict: "meaning_changed", isCurrent: false }),
    ).toMatchObject({ glyph: "⚠", label: "Replaced" });
  });

  it("labels the waiting state without claiming a verdict", () => {
    expect(verdictMeta(null)).toMatchObject({ label: "Waiting", tone: "slate" });
    expect(verdictMeta(undefined)).toMatchObject({ label: "Waiting" });
    expect(DELIVERY_META.cleared.label).toBe("Cleared");
    expect(DELIVERY_META.needs_followup.tone).toBe("red");
  });

  it("turns stored payloads into one supervisor sentence", () => {
    expect(
      eventSummary("drift_detected", { languageCode: "tl", labels: ["P1", "P3"] }),
    ).toBe("TL drift detected on P1, P3.");
    expect(
      eventSummary("graded", { round: 2, understood: 3, misunderstood: 1, unclear: 0 }),
    ).toBe("Round 2 graded: 3 understood, 1 misunderstood, 0 unclear.");
    expect(eventSummary("translation_verified", { languageCode: "es" })).toBe(
      "ES verified by blind back-translation.",
    );
    expect(eventSummary("something_new", {})).toBe("something new");
  });

  it("formats names and counts without surprising plurals", () => {
    expect(initials("Ramón Ortiz")).toBe("RO");
    expect(initials("You")).toBe("YO");
    expect(initials("  ")).toBe("?");
    expect(pluralize(1, "worker")).toBe("1 worker");
    expect(pluralize(4, "worker")).toBe("4 workers");
    expect(pluralize(2, "needs", "need")).toBe("2 need");
    expect(shortHash("a".repeat(64))).toBe("aaaaaa…aaaa");
    expect(shortHash(null)).toBe("—");
  });
});
