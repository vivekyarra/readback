import { expect, test, type Page } from "@playwright/test";

import type { BriefStateDTO, CreateCrewResponse } from "../shared/api";
import { api, createCrew, health } from "./helpers";

const BASE_URL = process.env.E2E_BASE_URL ?? "http://localhost:5173";

let recordedCrew: CreateCrewResponse;
let recordedState: BriefStateDTO;
let draftCrew: CreateCrewResponse;

async function openConsole(page: Page, crew: CreateCrewResponse, briefId?: string): Promise<void> {
  await page.addInitScript(
    ([crewId, token]: [string, string]) => {
      window.localStorage.setItem(`readback:crew:${crewId}`, token);
    },
    [crew.crewId, crew.crewToken] as [string, string],
  );
  await page.goto(`/c/${crew.crewId}${briefId ? `?brief=${briefId}` : ""}`);
}

test.beforeAll(async () => {
  recordedCrew = await createCrew(BASE_URL);
  recordedState = await api<BriefStateDTO>(BASE_URL, "POST", `/api/briefs/${recordedCrew.briefId}/recorded`, {
    token: recordedCrew.crewToken,
  });
  draftCrew = await createCrew(BASE_URL);
});

test("landing creates a console and shows the empty board before send", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Run a shift briefing — 60 seconds" }).click();
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]+/);
  await expect(page.getByRole("heading", { name: "What must the shift know?" })).toBeVisible();
  await expect(page.getByText("Worker cards appear when the briefing is sent.")).toBeVisible();
});

test("composer keeps Check & send disabled until the instruction is long enough", async ({ page }) => {
  await openConsole(page, draftCrew);
  const run = page.getByRole("button", { name: "Check & send" });
  await page.locator("#brief-text").fill("too short");
  await expect(run).toBeDisabled();
  await page.locator("#brief-text").fill(
    "Aisle 4 is closed all shift — a racking beam is damaged. Use route B along the dock wall.",
  );
  await expect(run).toBeEnabled();
});

test("demo mode stage failure offers the recorded run", async ({ page }) => {
  const status = await health(BASE_URL);
  test.skip(!status.demoMode, "Only runs when the AI Gateway is not configured.");
  await openConsole(page, draftCrew);
  await page.getByRole("button", { name: "Check & send" }).click();
  await expect(page.getByText("Stage problem")).toBeVisible();
  await page.getByRole("button", { name: "Show the recorded run" }).click();
  await expect(page.getByText("Recorded run", { exact: false }).first()).toBeVisible();
  await expect(page.locator(".worker-card")).toHaveCount(recordedState.deliveries.length);
});

test("recorded run renders the board, worker links and proof links", async ({ page }) => {
  await openConsole(page, recordedCrew, recordedState.brief.id);
  await expect(page.getByText("Recorded run", { exact: false }).first()).toBeVisible();
  await expect(page.locator(".worker-card")).toHaveCount(recordedState.deliveries.length);
  const main = page.locator("main");
  await expect(main.getByRole("link", { name: "Ledger" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Insights" })).toBeVisible();
  await expect(main.getByRole("link", { name: "Under the hood" })).toBeVisible();
});
