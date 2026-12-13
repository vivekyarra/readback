import { afterEach, describe, expect, it } from "vitest";

import {
  billingPeriodStart,
  creditCap,
  creditMode,
  creditSummary,
  liveStageAllowed,
  modeExplanation,
} from "../../netlify/lib/ai/credits";

afterEach(() => {
  delete process.env.AI_CREDIT_CAP;
  delete process.env.AI_BILLING_CYCLE_DAY;
  delete process.env.NODE_ENV;
});

describe("credit modes", () => {
  it("maps spend to the documented thresholds", () => {
    expect(creditMode(0, 100)).toBe("normal");
    expect(creditMode(59.99, 100)).toBe("normal");
    expect(creditMode(60, 100)).toBe("soft");
    expect(creditMode(84.99, 100)).toBe("soft");
    expect(creditMode(85, 100)).toBe("hard");
    expect(creditMode(99.99, 100)).toBe("hard");
    expect(creditMode(100, 100)).toBe("off");
    expect(creditMode(120, 100)).toBe("off");
  });

  it("pauses expensive stages earlier than grading", () => {
    expect(liveStageAllowed("split", "normal")).toBe(true);
    expect(liveStageAllowed("split", "soft")).toBe(true);
    expect(liveStageAllowed("suggest", "soft")).toBe(false);
    expect(liveStageAllowed("split", "hard")).toBe(false);
    expect(liveStageAllowed("simulate", "hard")).toBe(false);
    expect(liveStageAllowed("grade_a", "hard")).toBe(true);
    expect(liveStageAllowed("grade_b", "hard")).toBe(true);
    expect(liveStageAllowed("clarify", "hard")).toBe(true);
    expect(liveStageAllowed("grade_a", "off")).toBe(false);
  });

  it("summarises the budget without negative remaining", () => {
    expect(creditSummary(25, 100)).toMatchObject({
      used: 25,
      cap: 100,
      remaining: 75,
      mode: "normal",
    });
    expect(creditSummary(120, 100)).toMatchObject({
      remaining: 0,
      percent: 100,
      mode: "off",
    });
  });

  it("has a human explanation for every mode", () => {
    expect(modeExplanation("normal")).toContain("available");
    expect(modeExplanation("soft")).toContain("soft");
    expect(modeExplanation("hard")).toContain("hard");
    expect(modeExplanation("off")).toContain("exhausted");
  });
});

describe("billing period", () => {
  it("anchors the period to the 13th, including the December rollover", () => {
    process.env.AI_BILLING_CYCLE_DAY = "13";
    expect(billingPeriodStart(new Date("2026-12-13T00:00:00Z")).toISOString()).toBe(
      "2026-12-13T00:00:00.000Z",
    );
    expect(billingPeriodStart(new Date("2026-12-31T23:59:59Z")).toISOString()).toBe(
      "2026-12-13T00:00:00.000Z",
    );
    expect(billingPeriodStart(new Date("2027-01-01T00:00:00Z")).toISOString()).toBe(
      "2026-12-13T00:00:00.000Z",
    );
    expect(billingPeriodStart(new Date("2027-01-12T23:59:59Z")).toISOString()).toBe(
      "2026-12-13T00:00:00.000Z",
    );
    expect(billingPeriodStart(new Date("2027-01-13T00:00:00Z")).toISOString()).toBe(
      "2027-01-13T00:00:00.000Z",
    );
  });

  it("can be re-anchored without a deploy", () => {
    process.env.AI_BILLING_CYCLE_DAY = "1";
    expect(billingPeriodStart(new Date("2026-12-13T00:00:00Z")).toISOString()).toBe(
      "2026-12-01T00:00:00.000Z",
    );
  });
});

describe("credit cap", () => {
  it("honours an explicit cap and otherwise uses the plan default", () => {
    process.env.AI_CREDIT_CAP = "42";
    expect(creditCap()).toBe(42);

    delete process.env.AI_CREDIT_CAP;
    process.env.NODE_ENV = "production";
    expect(creditCap()).toBe(100);

    process.env.NODE_ENV = "development";
    expect(creditCap()).toBe(50);
  });
});
