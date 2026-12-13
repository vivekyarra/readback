import type {
  BriefStateDTO,
  CallsDTO,
  CreateCrewResponse,
  DeliveryBoardDTO,
  HealthDTO,
  LedgerDTO,
  WorkerViewDTO,
} from "../shared/api";
import { SEED_BRIEF_TEXT } from "../shared/constants";
import { loadLocalEnv } from "./lib/env";

loadLocalEnv();

type Mode = "seed" | "recorded" | "custom";

type Options = {
  baseUrl: string;
  mode: Mode;
  timeoutMs: number;
  judge: boolean;
};

class SmokeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SmokeError";
  }
}

function usage(): never {
  console.error(`Usage: tsx scripts/smoke.ts [--url http://localhost:8888] [--mode seed|recorded|custom] [--timeout ms] [--no-judge]

Default mode is seed. Recorded mode proves the no-AI fallback. Custom mode runs the
live pipeline on a non-seed instruction.`);
  process.exit(2);
}

function parseArgs(argv: readonly string[]): Options {
  let baseUrl = process.env.SMOKE_BASE_URL ?? "http://localhost:8888";
  let mode: Mode = "seed";
  let timeoutMs = 90_000;
  let judge = true;

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg) continue;
    if (arg === "--help" || arg === "-h") usage();
    if (arg === "--url") {
      const value = argv[index + 1];
      if (!value) usage();
      baseUrl = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--url=")) {
      baseUrl = arg.slice("--url=".length);
      continue;
    }
    if (arg === "--mode") {
      const value = argv[index + 1];
      if (value !== "seed" && value !== "recorded" && value !== "custom") usage();
      mode = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--mode=")) {
      const value = arg.slice("--mode=".length);
      if (value !== "seed" && value !== "recorded" && value !== "custom") usage();
      mode = value as Mode;
      continue;
    }
    if (arg === "--timeout") {
      const value = Number(argv[index + 1]);
      if (!Number.isFinite(value) || value < 5_000) usage();
      timeoutMs = value;
      index += 1;
      continue;
    }
    if (arg.startsWith("--timeout=")) {
      const value = Number(arg.slice("--timeout=".length));
      if (!Number.isFinite(value) || value < 5_000) usage();
      timeoutMs = value;
      continue;
    }
    if (arg === "--no-judge") {
      judge = false;
      continue;
    }
    if (!arg.startsWith("-")) {
      baseUrl = arg;
      continue;
    }
    usage();
  }

  return { baseUrl: baseUrl.replace(/\/+$/, ""), mode, timeoutMs, judge };
}

async function api<T>(
  options: Options,
  method: string,
  path: string,
  init: { token?: string; body?: unknown } = {},
): Promise<T> {
  const headers: Record<string, string> = { accept: "application/json" };
  if (init.token) headers["x-crew-token"] = init.token;
  if (init.body !== undefined) headers["content-type"] = "application/json";

  let response: Response;
  try {
    response = await fetch(`${options.baseUrl}${path}`, {
      method,
      headers,
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    throw new SmokeError(
      `${method} ${path} could not reach ${options.baseUrl}: ${
        error instanceof Error ? error.message : String(error)
      }`,
    );
  }

  const text = await response.text();
  let body: unknown = null;
  if (text) {
    try {
      body = JSON.parse(text) as unknown;
    } catch {
      body = text;
    }
  }
  if (!response.ok) {
    const payload = body as { error?: { code?: string; message?: string; hint?: string } } | null;
    const detail = payload?.error?.message ?? (typeof body === "string" ? body : response.statusText);
    const hint = payload?.error?.hint ? ` ${payload.error.hint}` : "";
    throw new SmokeError(`${method} ${path} failed ${response.status}: ${detail}${hint}`);
  }
  return body as T;
}

function stage(state: BriefStateDTO, name: string): void {
  if (state.failures.length > 0) {
    throw new SmokeError(`${name} returned failures: ${state.failures.map((f) => f.message).join(" | ")}`);
  }
}

async function runStage(options: Options, briefId: string, token: string, name: "split" | "translate" | "verify" | "send"): Promise<BriefStateDTO> {
  console.log(`→ ${name}`);
  const state = await api<BriefStateDTO>(options, "POST", `/api/briefs/${briefId}/stage/${name}`, { token });
  stage(state, name);
  return state;
}

async function approveDrift(options: Options, state: BriefStateDTO, token: string): Promise<BriefStateDTO> {
  let current = state;
  for (let attempt = 0; attempt < 8 && current.brief.status === "needs_approval"; attempt += 1) {
    const candidate = current.languages.find(
      (language) =>
        language.status === "needs_approval" &&
        language.driftedLabels.length > 0 &&
        !current.approvals.some((approval) => approval.languageCode === language.code),
    );
    if (!candidate) break;
    console.log(`→ approve ${candidate.code} drift`);
    current = await api<BriefStateDTO>(options, "POST", `/api/briefs/${current.brief.id}/approve`, {
      token,
      body: { languageCode: candidate.code },
    });
    stage(current, "approve");
  }
  return current;
}

async function simulatePending(options: Options, state: BriefStateDTO, token: string): Promise<BriefStateDTO> {
  let current = state;
  for (const delivery of current.deliveries) {
    if (!delivery.isSimulated || (delivery.status !== "sent" && delivery.status !== "opened")) continue;
    console.log(`→ simulate ${delivery.workerName}`);
    current = await api<BriefStateDTO>(options, "POST", `/api/briefs/${current.brief.id}/simulate`, {
      token,
      body: { workerId: delivery.workerId },
    });
    stage(current, "simulate");
  }
  return current;
}

async function answerJudgeAsWorker(options: Options, state: BriefStateDTO): Promise<void> {
  const judge = state.deliveries.find((delivery) => delivery.isJudgeSlot);
  if (!judge?.accessToken) throw new SmokeError("The judge worker link is missing after send.");

  console.log("→ judge worker opens /w link");
  let worker = await api<WorkerViewDTO>(options, "GET", `/api/w/${encodeURIComponent(judge.accessToken)}`);
  if (!worker.canChooseLanguage && worker.language === null) {
    throw new SmokeError("Judge slot did not ask for a language.");
  }
  if (worker.canChooseLanguage) {
    console.log("→ judge chooses Spanish");
    const response = await api<{ worker: WorkerViewDTO }>(
      options,
      "POST",
      `/api/w/${encodeURIComponent(judge.accessToken)}/language`,
      { body: { languageCode: "es" } },
    );
    worker = response.worker;
  }
  if (!worker.language) throw new SmokeError("Judge worker has no language after choosing one.");

  const expectedByLabel = new Map(state.points.map((point) => [point.label, point.expectedAnswer]));
  const answerable = worker.points.filter((point) => !point.answered);
  if (answerable.length === 0) throw new SmokeError("Judge worker had no answerable points.");
  const answers = answerable.map((point) => {
    const expected = expectedByLabel.get(point.label);
    if (!expected) throw new SmokeError(`No expected answer for ${point.label}.`);
    return { pointId: point.pointId, text: expected };
  });

  console.log(`→ judge answers ${answers.length} points`);
  worker = await api<WorkerViewDTO>(options, "POST", `/api/w/${encodeURIComponent(judge.accessToken)}/answers`, {
    body: { round: worker.round, answers },
  });
  if (worker.checking) throw new SmokeError("Judge answers are still checking after submit.");
  if (!worker.points.every((point) => point.answered)) {
    throw new SmokeError("Judge worker view did not mark every point answered.");
  }
  const understood = worker.points.filter((point) => point.understood).length;
  console.log(`✓ judge worker answered; ${understood}/${worker.points.length} points understood`);
}

function findRamón(state: BriefStateDTO): DeliveryBoardDTO {
  const delivery = state.deliveries.find((item) => item.workerName === "Ramón Ortiz");
  if (!delivery) throw new SmokeError("Ramón Ortiz is missing from the sent board.");
  return delivery;
}

function pointId(state: BriefStateDTO, label: string): string {
  const point = state.points.find((item) => item.label === label);
  if (!point) throw new SmokeError(`Point ${label} is missing.`);
  return point.id;
}

async function assertProof(options: Options, crew: CreateCrewResponse): Promise<void> {
  const [ledger, calls, health] = await Promise.all([
    api<LedgerDTO>(options, "GET", `/api/crews/${crew.crewId}/ledger`, { token: crew.crewToken }),
    api<CallsDTO>(options, "GET", `/api/crews/${crew.crewId}/calls`, { token: crew.crewToken }),
    api<HealthDTO>(options, "GET", "/api/health"),
  ]);

  if (!ledger.integrity.ok) throw new SmokeError("Ledger integrity check failed.");
  if (ledger.events.length === 0) throw new SmokeError("Ledger has no events.");
  const requiredEvents = ["points_split", "translated", "translation_verified", "brief_sent", "answer_submitted", "graded"];
  const types = new Set(ledger.events.map((event) => event.type));
  const missingEvents = requiredEvents.filter((type) => !types.has(type));
  if (missingEvents.length > 0) throw new SmokeError(`Ledger is missing events: ${missingEvents.join(", ")}`);

  const verifyAndGradeProviders = new Set(
    calls.calls
      .filter((call) => ["backtranslate", "compare", "grade_a", "grade_b", "clarify"].includes(call.stage))
      .map((call) => call.provider),
  );
  if (verifyAndGradeProviders.size < 2) {
    throw new SmokeError(`Expected at least two AI providers in verify/grade calls; saw ${[...verifyAndGradeProviders].join(", ") || "none"}.`);
  }
  if (health.db !== "ok") throw new SmokeError("Health endpoint reports the database is down.");
  console.log(`✓ proof ledger, AI calls and health ok · credits used ${health.ai.creditsUsed}/${health.ai.creditCap} (${health.ai.mode})`);
}

async function runRecorded(options: Options): Promise<void> {
  const crew = await api<CreateCrewResponse>(options, "POST", "/api/crews", { body: {} });
  console.log(`✓ crew ${crew.crewId}`);
  const state = await api<BriefStateDTO>(options, "POST", `/api/briefs/${crew.briefId}/recorded`, {
    token: crew.crewToken,
  });
  if (!state.recorded) throw new SmokeError("Recorded run was not marked as recorded.");
  const delivery = state.deliveries.find((item) => item.accessToken && item.isJudgeSlot) ?? state.deliveries[0];
  if (!delivery?.accessToken) throw new SmokeError("Recorded run has no worker link.");
  const worker = await api<WorkerViewDTO>(options, "GET", `/api/w/${encodeURIComponent(delivery.accessToken)}`);
  if (!worker.recorded || worker.points.length === 0) {
    throw new SmokeError("Worker view did not return the recorded briefing.");
  }
  try {
    await api<unknown>(options, "POST", `/api/w/${encodeURIComponent(delivery.accessToken)}/answers`, {
      body: { round: worker.round, answers: worker.points.map((point) => ({ pointId: point.pointId, text: "test" })) },
    });
    throw new SmokeError("Recorded worker answers should be locked.");
  } catch (error) {
    if (error instanceof SmokeError && error.message === "Recorded worker answers should be locked.") throw error;
    if (!(error instanceof SmokeError) || !error.message.includes("409")) throw error;
  }
  console.log(`✓ recorded worker link is readable and locked · ${worker.points.length} points`);
}

async function runLive(options: Options): Promise<void> {
  const health = await api<HealthDTO>(options, "GET", "/api/health");
  if (health.db !== "ok") throw new SmokeError("Database is not healthy before the smoke run.");
  if (health.demoMode) {
    throw new SmokeError("AI Gateway is not configured on this target. Use --mode recorded for the no-AI fallback.");
  }

  const crew = await api<CreateCrewResponse>(options, "POST", "/api/crews", { body: {} });
  console.log(`✓ crew ${crew.crewId}`);

  let state: BriefStateDTO;
  if (options.mode === "custom") {
    const text =
      "The walk-in freezer door latch is broken, so prop it with the red wedge and never go in alone. Fryer 2 oil was changed at 5, so do not top it up.";
    console.log("→ create custom instruction");
    state = await api<BriefStateDTO>(options, "POST", "/api/briefs", {
      token: crew.crewToken,
      body: { crewId: crew.crewId, text },
    });
  } else {
    state = await api<BriefStateDTO>(options, "GET", `/api/briefs/${crew.briefId}`, { token: crew.crewToken });
    if (state.brief.originalText !== SEED_BRIEF_TEXT) {
      throw new SmokeError("The seed brief was not created with the expected text.");
    }
  }

  const briefId = state.brief.id;
  state = await runStage(options, briefId, crew.crewToken, "split");
  state = await runStage(options, briefId, crew.crewToken, "translate");
  state = await runStage(options, briefId, crew.crewToken, "verify");
  state = await approveDrift(options, state, crew.crewToken);
  state = await runStage(options, briefId, crew.crewToken, "send");

  if (state.deliveries.length !== 5) throw new SmokeError(`Expected 5 deliveries, saw ${state.deliveries.length}.`);
  if (state.points.length === 0) throw new SmokeError("No points were split.");
  const languageCodes = new Set(state.languages.map((language) => language.code));
  for (const language of state.languages) {
    if (language.total !== state.points.length) {
      throw new SmokeError(`${language.name} has ${language.total} points; expected ${state.points.length}.`);
    }
    if (["pending", "translated", "failed", "needs_approval"].includes(language.status)) {
      throw new SmokeError(`${language.name} is not verified/approved (${language.status}).`);
    }
  }
  console.log(`✓ sent with ${state.points.length} points and ${languageCodes.size} languages`);

  state = await simulatePending(options, state, crew.crewToken);
  if (options.judge) await answerJudgeAsWorker(options, state);

  if (options.mode === "seed") {
    const ramon = findRamón(state);
    const p1 = pointId(state, "P1");
    const missed = ramon.results.find((result) => result.pointId === p1 && result.round === 1);
    if (!missed || missed.finalVerdict === "understood") {
      throw new SmokeError("Seed run did not produce Ramón's scripted P1 misunderstanding.");
    }
    console.log("→ clarify Ramón P1");
    state = await api<BriefStateDTO>(options, "POST", `/api/deliveries/${ramon.deliveryId}/clarify`, {
      token: crew.crewToken,
      body: { pointId: p1 },
    });
    stage(state, "clarify");
    console.log("→ Ramón reanswers P1");
    state = await api<BriefStateDTO>(options, "POST", `/api/deliveries/${ramon.deliveryId}/simulate-reanswer`, {
      token: crew.crewToken,
      body: { pointId: p1 },
    });
    stage(state, "reanswer");

    const refreshedRamon = findRamón(state);
    const cleared = refreshedRamon.results.find((result) => result.pointId === p1 && result.round === 2);
    if (cleared?.finalVerdict !== "understood") {
      throw new SmokeError(`Ramón P1 round 2 is ${cleared?.finalVerdict ?? "missing"}, expected understood.`);
    }
    for (const delivery of state.deliveries.filter((item) => item.isSimulated)) {
      if (delivery.counts.checked !== state.points.length) {
        throw new SmokeError(`${delivery.workerName} has ${delivery.counts.checked}/${state.points.length} checked points.`);
      }
    }
    console.log("✓ Ramón cleared P1 in round 2; every simulated worker is graded");
  } else {
    const simulated = state.deliveries.filter((delivery) => delivery.isSimulated);
    const graded = simulated.filter((delivery) => delivery.counts.checked > 0);
    if (graded.length === 0) throw new SmokeError("No simulated worker was graded on the custom run.");
    console.log(`✓ custom instruction graded ${graded.length}/${simulated.length} simulated workers`);
  }

  await assertProof(options, crew);
  console.log(`SMOKE PASS (${options.mode}) ${options.baseUrl}`);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.mode === "recorded") await runRecorded(options);
  else await runLive(options);
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
