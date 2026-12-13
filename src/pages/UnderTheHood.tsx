import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";

import type { AiCallDTO, CallsDTO, HealthDTO } from "../../shared/api";
import { ApiError } from "../lib/api";
import { dateTime, localeTime, pluralize } from "../lib/console";
import { fetchCalls, fetchHealth } from "../lib/console-api";
import { loadCrewToken } from "../lib/tokens";
import {
  ConsoleFooter,
  ConsoleHeader,
  MissingToken,
  PageError,
  PageHero,
  PageLoading,
} from "../components/console/Chrome";

function asMessage(cause: unknown): { message: string; hint?: string } {
  if (cause instanceof ApiError) return { message: cause.message, hint: cause.hint };
  return { message: "The call log could not be loaded." };
}

const STAGE_LABEL: Record<string, string> = {
  split: "Split",
  translate: "Translate",
  backtranslate: "Back-translate",
  compare: "Compare",
  grade_a: "Grader A",
  grade_b: "Grader B",
  clarify: "Clarify",
  simulate: "Simulated answer",
  suggest: "Phrasing suggestion",
  transcribe: "Voice",
};

function callFlags(call: AiCallDTO): string[] {
  const flags: string[] = [];
  if (call.fromCache) flags.push("cache");
  if (call.isFallback) flags.push("fallback");
  return flags;
}

const BUDGET_TONE: Record<HealthDTO["ai"]["mode"], "green" | "amber" | "red"> = {
  normal: "green",
  soft: "amber",
  hard: "red",
  off: "red",
};

const BUDGET_NOTE: Record<HealthDTO["ai"]["mode"], string> = {
  normal: "All stages run live. The guard only steps in as the cap approaches.",
  soft: "Past 60% of the monthly cap. Stages still run, and cached results are preferred.",
  hard: "Past 85%. Only cached or recorded results run until the cap resets.",
  off: "Cap reached. Live AI pauses; the recorded run is offered instead.",
};

function Architecture() {
  return (
    <svg
      className="arch"
      viewBox="0 0 980 350"
      role="img"
      aria-label="Browser calls Netlify Functions, which call the Netlify AI Gateway and the Netlify Database. The gateway reaches Anthropic, Google and OpenAI. The database stores the crew, briefing, ledger and AI call tables."
    >
      <defs>
        <marker
          id="arch-arrow"
          viewBox="0 0 10 10"
          refX="9"
          refY="5"
          markerWidth="7"
          markerHeight="7"
          orient="auto-start-reverse"
        >
          <path d="M0 0 10 5 0 10z" className="arch__arrowhead" />
        </marker>
      </defs>

      {/* Browser */}
      <rect x="8" y="118" width="168" height="112" rx="12" className="arch__box arch__box--browser" />
      <text x="92" y="150" textAnchor="middle" className="arch__title">
        Browser
      </text>
      <text x="92" y="172" textAnchor="middle" className="arch__line">
        React 19 · Vite
      </text>
      <text x="92" y="190" textAnchor="middle" className="arch__line">
        supervisor console
      </text>
      <text x="92" y="208" textAnchor="middle" className="arch__line">
        worker page at /w/:token
      </text>

      {/* Arrow browser -> functions */}
      <line
        x1="184"
        y1="174"
        x2="236"
        y2="174"
        className="arch__edge"
        markerEnd="url(#arch-arrow)"
      />
      <text x="210" y="164" textAnchor="middle" className="arch__edge-label">
        /api/*
      </text>

      {/* Functions */}
      <rect x="244" y="98" width="204" height="152" rx="12" className="arch__box arch__box--fn" />
      <text x="346" y="130" textAnchor="middle" className="arch__title">
        Netlify Functions
      </text>
      <text x="346" y="152" textAnchor="middle" className="arch__line">
        one catch-all /api/* route
      </text>
      <text x="346" y="172" textAnchor="middle" className="arch__line">
        typed contracts · Zod
      </text>
      <text x="346" y="192" textAnchor="middle" className="arch__line">
        stage claims · rate limits
      </text>
      <text x="346" y="212" textAnchor="middle" className="arch__line">
        event hash chain
      </text>
      <text x="346" y="232" textAnchor="middle" className="arch__line">
        credit guard
      </text>

      {/* Arrows to gateway and DB */}
      <path
        d="M456 150 C 494 150, 494 92, 524 92"
        className="arch__edge"
        fill="none"
        markerEnd="url(#arch-arrow)"
      />
      <text x="492" y="108" textAnchor="middle" className="arch__edge-label">
        model calls
      </text>
      <path
        d="M456 204 C 494 204, 494 258, 524 258"
        className="arch__edge"
        fill="none"
        markerEnd="url(#arch-arrow)"
      />
      <text x="492" y="252" textAnchor="middle" className="arch__edge-label">
        SQL
      </text>

      {/* AI Gateway */}
      <rect x="532" y="42" width="176" height="100" rx="12" className="arch__box arch__box--gateway" />
      <text x="620" y="72" textAnchor="middle" className="arch__title">
        Netlify AI Gateway
      </text>
      <text x="620" y="94" textAnchor="middle" className="arch__line">
        injected base URL + key
      </text>
      <text x="620" y="112" textAnchor="middle" className="arch__line">
        cache · credit accounting
      </text>
      <text x="620" y="130" textAnchor="middle" className="arch__line">
        no keys in the browser
      </text>

      {/* Database */}
      <rect x="532" y="208" width="176" height="100" rx="12" className="arch__box arch__box--db" />
      <text x="620" y="238" textAnchor="middle" className="arch__title">
        Netlify Database
      </text>
      <text x="620" y="260" textAnchor="middle" className="arch__line">
        Postgres · pg
      </text>
      <text x="620" y="278" textAnchor="middle" className="arch__line">
        crews · briefs · points
      </text>
      <text x="620" y="296" textAnchor="middle" className="arch__line">
        events · ai_calls
      </text>

      {/* Providers */}
      <line x1="716" y1="78" x2="760" y2="62" className="arch__edge" markerEnd="url(#arch-arrow)" />
      <line x1="716" y1="94" x2="760" y2="94" className="arch__edge" markerEnd="url(#arch-arrow)" />
      <line x1="716" y1="110" x2="760" y2="126" className="arch__edge" markerEnd="url(#arch-arrow)" />
      <rect x="768" y="40" width="200" height="34" rx="8" className="arch__pill arch__pill--claude" />
      <text x="868" y="62" textAnchor="middle" className="arch__pill-text">
        Anthropic · Claude
      </text>
      <rect x="768" y="80" width="200" height="34" rx="8" className="arch__pill arch__pill--google" />
      <text x="868" y="102" textAnchor="middle" className="arch__pill-text">
        Google · Gemini
      </text>
      <rect x="768" y="120" width="200" height="34" rx="8" className="arch__pill arch__pill--openai" />
      <text x="868" y="142" textAnchor="middle" className="arch__pill-text">
        OpenAI · GPT
      </text>

      {/* Tables */}
      <line x1="716" y1="250" x2="760" y2="244" className="arch__edge" markerEnd="url(#arch-arrow)" />
      <line x1="716" y1="268" x2="760" y2="268" className="arch__edge" markerEnd="url(#arch-arrow)" />
      <rect x="768" y="226" width="200" height="30" rx="8" className="arch__pill arch__pill--db" />
      <text x="868" y="246" textAnchor="middle" className="arch__pill-text">
        briefs · points · translations
      </text>
      <rect x="768" y="262" width="200" height="30" rx="8" className="arch__pill arch__pill--db" />
      <text x="868" y="282" textAnchor="middle" className="arch__pill-text">
        deliveries · answers · verdicts
      </text>
      <rect x="768" y="298" width="200" height="30" rx="8" className="arch__pill arch__pill--db" />
      <text x="868" y="318" textAnchor="middle" className="arch__pill-text">
        events · ai_calls · insight_cache
      </text>

      <text x="8" y="342" className="arch__foot">
        Two providers must agree before a point clears. The browser never sees a provider key.
      </text>
    </svg>
  );
}

export default function UnderTheHood() {
  const { crewId } = useParams<{ crewId: string }>();
  const token = crewId ? loadCrewToken(crewId) : null;
  const [calls, setCalls] = useState<CallsDTO | null>(null);
  const [health, setHealth] = useState<HealthDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);

  useEffect(() => {
    if (!crewId || !token) return;
    let alive = true;
    setLoading(true);
    void Promise.all([
      fetchCalls(crewId, token),
      fetchHealth().catch(() => null),
    ])
      .then(([nextCalls, nextHealth]) => {
        if (!alive) return;
        setCalls(nextCalls);
        setHealth(nextHealth);
        setError(null);
      })
      .catch((cause) => {
        if (alive) setError(asMessage(cause));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [crewId, token]);

  if (!crewId) return null;
  if (!token) return <MissingToken />;
  if (loading && !calls) return <PageLoading label="Collecting the call log and table counts…" />;
  if (error && !calls) return <PageError message={error.message} hint={error.hint} crewId={crewId} />;
  if (!calls) return null;

  const credits = calls.calls.reduce((total, call) => total + call.estCredits, 0);
  const failures = calls.calls.filter((call) => !call.ok).length;
  const cached = calls.calls.filter((call) => call.fromCache).length;
  const stages = new Set(calls.calls.map((call) => call.stage));
  const budget = health?.ai ?? null;
  const budgetPct =
    budget && budget.creditCap > 0
      ? Math.min(100, Math.round((budget.creditsUsed / budget.creditCap) * 100))
      : 0;

  return (
    <div className="console-shell">
      <ConsoleHeader
        crewId={crewId}
        crewName={calls.crew.name}
        subline={`${calls.crew.supervisor} · under the hood`}
        active="how"
      />

      <main className="console-main subpage">
        <PageHero
          eyebrow="Under the hood"
          title="What actually ran, and what it cost"
          lead={
            <>
              Every model call and every table this crew touches, straight from the database. No
              aggregate is hand-written for the demo: this page is a query.
            </>
          }
          meta={
            <>
              <span className="chip">{pluralize(calls.calls.length, "AI call")}</span>
              <span className="chip">{pluralize(stages.size, "stage")} used</span>
              <span className="chip">{credits.toFixed(2)} estimated credits</span>
              {health ? (
                <span className="chip chip--amber">
                  {health.demoMode ? "demo · no AI keys" : `AI mode ${health.ai.mode}`}
                </span>
              ) : null}
              <span className="mono">Read {dateTime(calls.generatedAt)}</span>
            </>
          }
        />

        <section className="console-card arch-card" aria-labelledby="arch-title">
          <div className="console-card__head">
            <div>
              <p className="mono-label">Architecture</p>
              <h2 id="arch-title" className="console-card__title">
                Browser → Netlify Functions → models and database
              </h2>
            </div>
          </div>
          <div className="arch-card__body">
            <Architecture />
            <div className="arch-card__notes">
              <p>
                <strong>Remove the AI Gateway</strong> → no split, no translation, no verification,
                no grading.
              </p>
              <p>
                <strong>Remove the Database</strong> → no crew, no worker links, no ledger, no
                insights.
              </p>
              <p className="mono">
                {health
                  ? `DB ${health.db} · migrations ${health.migrations ?? "unknown"} · ${
                      health.demoMode ? "demo mode" : "live providers"
                    }`
                  : "Health unavailable in this browser session."}
              </p>
            </div>
          </div>
        </section>

        {budget ? (
          <section className="console-card budget" aria-labelledby="budget-title">
            <div className="console-card__head">
              <div>
                <p className="mono-label">AI budget</p>
                <h2 id="budget-title" className="console-card__title">
                  What this month&apos;s credits allow
                </h2>
              </div>
              <span className={`chip chip--${BUDGET_TONE[budget.mode]}`}>{budget.mode}</span>
            </div>
            <div className="budget__body">
              <div
                className="budget__track"
                role="img"
                aria-label={`${budget.creditsUsed} of ${budget.creditCap} credits used, ${budgetPct} percent`}
              >
                <span
                  className={`budget__fill budget__fill--${BUDGET_TONE[budget.mode]}`}
                  style={{ width: `${budgetPct}%` }}
                />
              </div>
              <div className="budget__meta">
                <span className="mono">
                  {budget.creditsUsed.toFixed(2)} / {budget.creditCap} credits
                </span>
                <span className="mono">{budgetPct}%</span>
              </div>
              <p className="budget__note">
                {BUDGET_NOTE[budget.mode]} Resets on the monthly billing cycle. This crew has used{" "}
                <strong>{credits.toFixed(2)}</strong> estimated credits so far.
              </p>
            </div>
          </section>
        ) : null}

        <div className="how-grid">
          <section className="console-card calls" aria-labelledby="calls-title">
            <div className="console-card__head">
              <div>
                <p className="mono-label">AI call log</p>
                <h2 id="calls-title" className="console-card__title">
                  Every model request for this crew
                </h2>
              </div>
              <div className="cluster">
                {cached > 0 ? <span className="chip chip--blue">{cached} cached</span> : null}
                {failures > 0 ? (
                  <span className="chip chip--red">{failures} failed</span>
                ) : (
                  <span className="chip chip--green">all ok</span>
                )}
              </div>
            </div>

            <div className="calls__scroll">
              <table className="calls__table">
                <thead>
                  <tr>
                    <th scope="col">Time</th>
                    <th scope="col">Stage</th>
                    <th scope="col">Provider</th>
                    <th scope="col">Model</th>
                    <th scope="col">Latency</th>
                    <th scope="col">Tokens</th>
                    <th scope="col">Credits</th>
                    <th scope="col">Result</th>
                  </tr>
                </thead>
                <tbody>
                  {calls.calls.map((call) => (
                    <tr key={call.id} className={call.ok ? undefined : "is-failed"}>
                      <td className="mono">{localeTime(call.createdAt, true)}</td>
                      <td>{STAGE_LABEL[call.stage] ?? call.stage}</td>
                      <td>
                        <span className={`chip chip--provider-${call.provider}`}>{call.provider}</span>
                      </td>
                      <td className="mono calls__model">{call.model}</td>
                      <td className="mono">{call.latencyMs} ms</td>
                      <td className="mono">
                        {call.inputTokens ?? "—"} / {call.outputTokens ?? "—"}
                      </td>
                      <td className="mono">{call.estCredits.toFixed(2)}</td>
                      <td>
                        <span className={`calls__result${call.ok ? " is-ok" : " is-bad"}`}>
                          {call.ok ? "ok" : "error"}
                        </span>
                        {callFlags(call).map((flag) => (
                          <span key={flag} className="calls__flag mono">
                            {flag}
                          </span>
                        ))}
                        {call.error ? <span className="calls__error">{call.error}</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {calls.calls.length === 0 ? (
              <p className="insight-empty insight-empty--page">
                No model call has been made for this crew yet. Run a briefing to fill this log.
              </p>
            ) : null}
          </section>

          <aside className="console-card counts" aria-labelledby="counts-title">
            <div className="console-card__head">
              <div>
                <p className="mono-label">Database</p>
                <h2 id="counts-title" className="console-card__title">
                  Rows written for this crew
                </h2>
              </div>
            </div>
            <ul className="counts__list">
              {calls.counts.map((row) => (
                <li key={row.table}>
                  <span className="counts__table mono">{row.table}</span>
                  <span className="counts__value mono">{row.count}</span>
                </li>
              ))}
            </ul>
            <p className="counts__note">
              Counts are scoped to this crew, so they are the ledger rows this session actually
              wrote. <strong>{failures === 0 ? "No call failed." : `${failures} call(s) failed.`}</strong>
            </p>
          </aside>
        </div>

        <ConsoleFooter crewId={crewId} />
      </main>
    </div>
  );
}
