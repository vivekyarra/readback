import { mkdir } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { chromium, type Page } from "@playwright/test";

import type { BriefStateDTO, CreateCrewResponse } from "../shared/api";
import { loadLocalEnv } from "./lib/env";

loadLocalEnv();

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_OUT = resolve(HERE, "../docs/screenshots");

type Options = {
  baseUrl: string;
  outDir: string;
};

function parseArgs(argv: readonly string[]): Options {
  let baseUrl = process.env.SCREENSHOT_BASE_URL ?? "http://localhost:8888";
  let outDir = DEFAULT_OUT;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg) continue;
    if (arg === "--url") {
      const value = argv[index + 1];
      if (!value) throw new Error("--url needs a value.");
      baseUrl = value;
      index += 1;
    } else if (arg.startsWith("--url=")) {
      baseUrl = arg.slice("--url=".length);
    } else if (arg === "--out") {
      const value = argv[index + 1];
      if (!value) throw new Error("--out needs a value.");
      outDir = resolve(value);
      index += 1;
    } else if (arg.startsWith("--out=")) {
      outDir = resolve(arg.slice("--out=".length));
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return { baseUrl: baseUrl.replace(/\/+$/, ""), outDir };
}

async function api<T>(baseUrl: string, method: string, path: string, init: { token?: string; body?: unknown } = {}): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.token) headers["x-crew-token"] = init.token;
  if (init.body !== undefined) headers["content-type"] = "application/json";
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
    signal: AbortSignal.timeout(60_000),
  });
  if (!response.ok) {
    const text = await response.text();
    throw new Error(`${method} ${path} failed ${response.status}: ${text}`);
  }
  return (await response.json()) as T;
}

async function shot(page: Page, name: string): Promise<void> {
  await page.waitForLoadState("networkidle");
  await page.screenshot({ path: resolve(GLOBAL_OUT, `${name}.png`), fullPage: false });
  console.log(`✓ docs/screenshots/${name}.png`);
}

let GLOBAL_OUT = DEFAULT_OUT;

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  GLOBAL_OUT = options.outDir;
  await mkdir(options.outDir, { recursive: true });

  const health = await api<{ db: string; demoMode: boolean }>(options.baseUrl, "GET", "/api/health");
  if (health.db !== "ok") throw new Error("Database is not healthy; start Postgres and run migrations first.");

  const crew = await api<CreateCrewResponse>(options.baseUrl, "POST", "/api/crews", { body: {} });
  const state = await api<BriefStateDTO>(options.baseUrl, "POST", `/api/briefs/${crew.briefId}/recorded`, {
    token: crew.crewToken,
  });
  const worker = state.deliveries.find((delivery) => delivery.isJudgeSlot && delivery.accessToken)
    ?? state.deliveries.find((delivery) => delivery.accessToken);
  if (!worker?.accessToken) throw new Error("The recorded run did not create a worker link.");

  let browser;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    throw new Error(
      `Playwright could not launch Chromium. Run \`npx playwright install chromium\` once. ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  try {
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 });
    await desktop.addInitScript(
      ([crewId, token]: [string, string]) => {
        window.localStorage.setItem(`readback:crew:${crewId}`, token);
      },
      [crew.crewId, crew.crewToken] as [string, string],
    );
    const page = await desktop.newPage();

    await page.goto(`${options.baseUrl}/`, { waitUntil: "domcontentloaded" });
    await page.getByRole("heading", { name: /Your crew nodded/i }).waitFor();
    await shot(page, "01-landing");

    await page.goto(`${options.baseUrl}/c/${crew.crewId}?brief=${state.brief.id}`, { waitUntil: "domcontentloaded" });
    await page.getByText("Crew board").waitFor();
    await page.getByText("Recorded run").first().waitFor();
    await shot(page, "02-console-recorded");

    await page.goto(`${options.baseUrl}/c/${crew.crewId}/ledger`, { waitUntil: "domcontentloaded" });
    await page.getByText("ledger", { exact: false }).first().waitFor();
    await shot(page, "03-ledger");

    await page.goto(`${options.baseUrl}/c/${crew.crewId}/insights`, { waitUntil: "domcontentloaded" });
    await page.getByText("Insights", { exact: false }).first().waitFor();
    await shot(page, "04-insights");

    await page.goto(`${options.baseUrl}/c/${crew.crewId}/how`, { waitUntil: "domcontentloaded" });
    await page.getByText("Under the hood", { exact: false }).first().waitFor();
    await shot(page, "05-under-the-hood");

    await page.goto(`${options.baseUrl}/w/${worker.accessToken}`, { waitUntil: "domcontentloaded" });
    await page.locator(".wp-page").waitFor();
    await page.getByText("READBACK", { exact: true }).first().waitFor();
    await shot(page, "06-worker-desktop");
    await desktop.close();

    const mobile = await browser.newContext({
      viewport: { width: 390, height: 844 },
      deviceScaleFactor: 2,
      isMobile: true,
      hasTouch: true,
    });
    const phone = await mobile.newPage();
    await phone.goto(`${options.baseUrl}/w/${worker.accessToken}`, { waitUntil: "domcontentloaded" });
    await phone.locator(".wp-page").waitFor();
    await phone.getByText("READBACK", { exact: true }).first().waitFor();
    await shot(phone, "07-worker-phone");
    await mobile.close();
  } finally {
    await browser.close();
  }

  console.log(`Screenshots written to ${options.outDir}`);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
