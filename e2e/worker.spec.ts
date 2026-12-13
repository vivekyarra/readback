import { expect, test } from "@playwright/test";

import type { BriefStateDTO, CreateCrewResponse } from "../shared/api";
import { api, createCrew } from "./helpers";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:5173";
const INVALID_TOKEN = "definitely-not-a-worker-token";

let crew: CreateCrewResponse;
let state: BriefStateDTO;
let workerToken: string;

test.beforeAll(async () => {
  crew = await createCrew(BASE_URL);
  state = await api<BriefStateDTO>(BASE_URL, "POST", `/api/briefs/${crew.briefId}/recorded`, {
    token: crew.crewToken,
  });
  const delivery =
    state.deliveries.find((item) => item.isJudgeSlot && item.accessToken) ??
    state.deliveries.find((item) => item.accessToken);
  if (!delivery?.accessToken) throw new Error("Recorded run did not create a worker link.");
  workerToken = delivery.accessToken;
});

test("bad worker token shows the error state", async ({ page }) => {
  await page.goto(`/w/${INVALID_TOKEN}`);
  await expect(page.getByRole("heading", { name: "This link did not load." })).toBeVisible();
  await expect(page.getByText("bad_worker_token")).toBeVisible();
  await expect(page.getByRole("button", { name: "Try again" })).toBeVisible();
});

test("recorded worker link is read-only and shows the briefing", async ({ page }) => {
  await page.goto(`/w/${workerToken}`);
  await expect(page.locator(".wp-page")).toBeVisible();
  await expect(page.locator(".wp-recorded")).toContainText("recorded demo run");
  await expect(page.locator(".wp-point")).toHaveCount(state.points.length);
  await expect(page.getByRole("button", { name: /I've read it/i })).toHaveCount(0);
});

test.describe("phone layout", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });

  test("worker page fits a phone without horizontal scroll", async ({ page }) => {
    await page.goto(`/w/${workerToken}`);
    await expect(page.locator(".wp-page")).toBeVisible();
    await expect(page.locator(".wp-recorded")).toContainText("recorded demo run");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(1);
    await expect(page.locator(".wp-foot")).toContainText("Readback supports");
  });
});
