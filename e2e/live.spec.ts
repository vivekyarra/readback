import { expect, test } from "@playwright/test";

import type { HealthDTO } from "../shared/api";
import { health, runPipeline } from "./helpers";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:5173";
const LIVE = process.env.E2E_LIVE === "1";

let liveHealth: HealthDTO;

test.beforeAll(async () => {
  liveHealth = await health(BASE_URL);
});

test.describe("live AI loop", () => {
  test.skip(!LIVE, "Set E2E_LIVE=1 to run the credit-spending browser loop.");

  test("a judge worker answers in the browser and is graded", async ({ page }) => {
    test.skip(liveHealth.demoMode, "AI Gateway is not configured on this target.");
    const { state } = await runPipeline(BASE_URL, { simulate: false });
    const judge = state.deliveries.find((delivery) => delivery.isJudgeSlot && delivery.accessToken);
    if (!judge?.accessToken) throw new Error("Judge worker link is missing.");

    await page.goto(`/w/${judge.accessToken}`);
    await page.getByRole("button", { name: /Español/ }).click();
    await expect(page.locator(".wp-answer")).toHaveCount(state.points.length);

    for (const point of state.points) {
      const expected = point.expectedAnswer;
      await page
        .locator(".wp-answer", { hasText: point.label })
        .locator("textarea")
        .fill(expected);
    }
    await page.getByRole("button", { name: /I've read it — answer questions/ }).click();
    await expect(page.locator(".wp-cleared")).toBeVisible({ timeout: 120_000 });
    await expect(page.getByText("You're ready")).toBeVisible();
  });

  test("a custom instruction reaches the sent board", async ({ page }) => {
    test.skip(liveHealth.demoMode, "AI Gateway is not configured on this target.");
    const text =
      "The walk-in freezer door latch is broken, so prop it with the red wedge and never go in alone. Fryer 2 oil was changed at 5, so do not top it up.";
    const { crew, state } = await runPipeline(BASE_URL, { text, simulate: false });
    expect(state.brief.originalText).toBe(text);
    expect(state.brief.status).toBe("sent");
    expect(state.points.length).toBeGreaterThan(0);
    expect(state.deliveries).toHaveLength(5);

    await page.addInitScript(
      ([crewId, token]: [string, string]) => {
        window.localStorage.setItem(`readback:crew:${crewId}`, token);
      },
      [crew.crewId, crew.crewToken] as [string, string],
    );
    await page.goto(`/c/${crew.crewId}?brief=${state.brief.id}`);
    await expect(page.getByText("Custom instruction")).toBeVisible();
    await expect(page.locator(".worker-card")).toHaveCount(state.deliveries.length);
  });
});
