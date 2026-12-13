import { describe, expect, it } from "vitest";

import {
  classifyDrift,
  finalVerdict,
  isCleared,
  isSeriousDrift,
  summarizeResults,
  verdictGlyph,
  verdictLabel,
} from "../../shared/verdict";

describe("agreement rule", () => {
  it("clears a point only when both graders say understood", () => {
    expect(finalVerdict("understood", "understood")).toEqual({
      verdict: "understood",
      note: null,
    });
  });

  it("keeps a point open when either grader says misunderstood", () => {
    expect(finalVerdict("understood", "misunderstood").verdict).toBe("misunderstood");
    expect(finalVerdict("misunderstood", "understood").verdict).toBe("misunderstood");
    expect(finalVerdict("misunderstood", "misunderstood").verdict).toBe("misunderstood");
    expect(finalVerdict("unclear", "misunderstood").verdict).toBe("misunderstood");
  });

  it("never invents clarity from one grader", () => {
    expect(finalVerdict("understood", null)).toEqual({
      verdict: "unclear",
      note: "Only one check completed",
    });
    expect(finalVerdict(undefined, "understood").verdict).toBe("unclear");
    expect(finalVerdict("understood", "unclear").verdict).toBe("unclear");
    expect(finalVerdict("unclear", "unclear").verdict).toBe("unclear");
  });
});

describe("drift policy", () => {
  it("treats lost detail and changed meaning as serious", () => {
    expect(isSeriousDrift("match")).toBe(false);
    expect(isSeriousDrift("minor_drift")).toBe(false);
    expect(isSeriousDrift("lost_detail")).toBe(true);
    expect(isSeriousDrift("meaning_changed")).toBe(true);
  });

  it("retries serious drift once, then escalates critical points", () => {
    expect(classifyDrift("lost_detail", true, 1)).toBe("retry");
    expect(classifyDrift("lost_detail", true, 2)).toBe("needs_approval");
    expect(classifyDrift("meaning_changed", false, 2)).toBe("warn");
    expect(classifyDrift("minor_drift", true, 1)).toBe("verified");
    expect(classifyDrift("match", true, 2)).toBe("verified");
  });
});

describe("summaries", () => {
  it("requires every point to be understood before clearing", () => {
    expect(isCleared([])).toBe(false);
    expect(isCleared(["understood"])).toBe(true);
    expect(isCleared(["understood", "unclear"])).toBe(false);
  });

  it("summarises a delivery from its results", () => {
    expect(summarizeResults([])).toBe("answered");
    expect(summarizeResults([{ finalVerdict: "understood" }])).toBe("cleared");
    expect(summarizeResults([{ finalVerdict: "understood" }, { finalVerdict: "unclear" }])).toBe(
      "needs_followup",
    );
    expect(summarizeResults([{ finalVerdict: "misunderstood" }])).toBe("needs_followup");
  });

  it("has labels and glyphs for every state", () => {
    expect(verdictLabel("understood")).toBe("Understood");
    expect(verdictLabel("misunderstood")).toBe("Misunderstood");
    expect(verdictLabel("unclear")).toBe("Unclear");
    expect(verdictLabel("pending")).toBe("Waiting");
    expect(verdictGlyph("understood")).toBe("✓");
    expect(verdictGlyph("misunderstood")).toBe("✗");
    expect(verdictGlyph("unclear")).toBe("?");
    expect(verdictGlyph("running")).toBe("…");
    expect(verdictGlyph("pending")).toBe("·");
  });
});
