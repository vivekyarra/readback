import { useCallback, useEffect, useState } from "react";
import { Link, NavLink, useNavigate, useParams } from "react-router-dom";

import type { ApiError } from "../lib/api";
import type { BriefStateDTO, CrewStateDTO, HealthDTO, StageFailureDTO } from "../../shared/api";
import { SEED_BRIEF_TEXT, LIMITS } from "../../shared/constants";
import { ArrowRight, LedgerIcon, Shield } from "../components/Icons";
import { Brand } from "../components/Brand";
import { Composer } from "../components/console/Composer";
import { StageRail } from "../components/console/StageRail";
import { Matrix } from "../components/console/Matrix";
import { Board } from "../components/console/Board";
import { WorkerDrawer } from "../components/console/WorkerDrawer";
import type { CellSelection } from "../components/console/Matrix";
import type { StageKey, StageRun } from "../lib/console";
import { localeTime, pluralize, stageDone } from "../lib/console";
import {
  approveLanguage,
  clarifyPoint,
  createBrief,
  fetchBriefState,
  fetchCrewState,
  fetchHealth,
  runStage,
  showRecordedRun,
  simulateReanswer,
  simulateWorker,
} from "../lib/console-api";
import { loadCrewToken } from "../lib/tokens";

function asApiError(cause: unknown): ApiError {
  if (cause && typeof cause === "object" && "message" in cause && "code" in cause) {
    return cause as ApiError;
  }
  return {
    name: "ApiError",
    message: "Something went wrong while talking to Readback.",
    code: "unknown",
    status: 0,
  } as ApiError;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

type PausePanel =
  | { kind: "ambiguity"; state: BriefStateDTO }
  | { kind: "approval"; state: BriefStateDTO }
  | null;

export default function Console() {
  const { crewId } = useParams<{ crewId: string }>();
  const navigate = useNavigate();
  const [initialBriefId] = useState(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("brief");
  });

  const [token] = useState(() => (crewId ? loadCrewToken(crewId) : null));
  const [crew, setCrew] = useState<CrewStateDTO | null>(null);
  const [state, setState] = useState<BriefStateDTO | null>(null);
  const [health, setHealth] = useState<HealthDTO | null>(null);
  const [text, setText] = useState(SEED_BRIEF_TEXT);
  const [loadError, setLoadError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [runs, setRuns] = useState<Partial<Record<StageKey, StageRun>>>({});
  const [pipelineError, setPipelineError] = useState<ApiError | null>(null);
  const [failures, setFailures] = useState<StageFailureDTO[]>([]);
  const [pause, setPause] = useState<PausePanel>(null);
  const [drawerId, setDrawerId] = useState<string | null>(null);
  const [busyPoint, setBusyPoint] = useState<string | null>(null);
  const [drawerError, setDrawerError] = useState<ApiError | null>(null);
  const [selectedCell, setSelectedCell] = useState<CellSelection>(null);
  const [simulating, setSimulating] = useState(false);
  const [botError, setBotError] = useState<string | null>(null);
  const [recordedNote, setRecordedNote] = useState(false);

  const refresh = useCallback(
    async (briefId: string) => {
      if (!token) return null;
      const next = await fetchBriefState(briefId, token);
      setState(next);
      return next;
    },
    [token],
  );

  useEffect(() => {
    if (!crewId) return;
    if (!token) {
      setLoading(false);
      setLoadError({
        name: "ApiError",
        status: 401,
        code: "missing_token",
        message: "This console link needs the owner key kept in the browser that created it.",
        hint: "Run a new briefing from the home page. Worker links do not need the console key.",
      } as ApiError);
      return;
    }
    let alive = true;
    setLoading(true);
    void (async () => {
      try {
        const [crewState, healthState] = await Promise.all([
          fetchCrewState(crewId, token),
          fetchHealth().catch(() => null),
        ]);
        if (!alive) return;
        setCrew(crewState);
        setHealth(healthState);
        const chosen =
          (initialBriefId && crewState.briefs.find((brief) => brief.id === initialBriefId)) ||
          crewState.briefs[0] ||
          null;
        if (chosen) {
          const briefState = await fetchBriefState(chosen.id, token);
          if (!alive) return;
          setState(briefState);
          setText(briefState.brief.originalText);
          setRecordedNote(briefState.recorded);
        } else {
          setText(SEED_BRIEF_TEXT);
        }
        setLoading(false);
      } catch (cause) {
        if (!alive) return;
        setLoadError(asApiError(cause));
        setLoading(false);
      }
    })();

    return () => {
      alive = false;
    };
  }, [crewId, token]);

  // Poll while a briefing is out with the crew, so a worker answering on a phone
  // updates the board without a manual refresh.
  useEffect(() => {
    if (!token || !state || state.recorded || simulating) return;
    if (state.brief.status !== "sent") return;
    let alive = true;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "hidden") return;
      void fetchBriefState(state.brief.id, token)
        .then((next) => {
          if (alive) setState(next);
        })
        .catch(() => {
          /* a transient poll failure is not worth interrupting the supervisor */
        });
    }, 4000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [token, state?.brief.id, state?.brief.status, state?.recorded, simulating]);

  const callStage = useCallback(
    async (stage: StageKey, briefId: string): Promise<BriefStateDTO> => {
      if (!token) throw new Error("Missing crew token.");
      setRuns((prev) => ({ ...prev, [stage]: { status: "running", ms: null } }));
      const started = performance.now();
      try {
        const next = await runStage(briefId, stage, token);
        setRuns((prev) => ({
          ...prev,
          [stage]: { status: "done", ms: Math.round(performance.now() - started) },
        }));
        setState(next);
        return next;
      } catch (cause) {
        setRuns((prev) => ({
          ...prev,
          [stage]: { status: "failed", ms: Math.round(performance.now() - started) },
        }));
        throw cause;
      }
    },
    [token],
  );

  const runSimulation = useCallback(
    async (base: BriefStateDTO) => {
      if (!token) return;
      const bots = base.deliveries.filter(
        (delivery) =>
          delivery.isSimulated &&
          (delivery.status === "sent" || delivery.status === "opened"),
      );
      if (bots.length === 0) return;
      setSimulating(true);
      setBotError(null);
      let last = base;
      let hadError = false;
      for (const [index, bot] of bots.entries()) {
        if (index > 0) await sleep(1400);
        try {
          last = await simulateWorker(base.brief.id, bot.workerId, token);
          setState(last);
        } catch (cause) {
          hadError = true;
          const error = asApiError(cause);
          setBotError(
            `${bot.workerName} could not answer: ${error.message}${
              error.hint ? ` ${error.hint}` : ""
            }`,
          );
        }
      }
      setSimulating(false);
      const refreshed = await refresh(base.brief.id).catch(() => last);
      if (refreshed && !hadError) {
        const stillPending = refreshed.deliveries.some(
          (delivery) =>
            delivery.isSimulated &&
            (delivery.status === "sent" || delivery.status === "opened"),
        );
        if (stillPending) {
          setBotError("Some simulated workers are still waiting on the models. Run the crew again.");
        }
      }
    },
    [token, refresh],
  );

  const completeAfterVerify = useCallback(
    async (verified: BriefStateDTO) => {
      if (!token) return;
      if (verified.brief.status === "needs_approval") {
        setPause({ kind: "approval", state: verified });
        return;
      }
      if (verified.failures.length > 0) {
        setFailures(verified.failures);
        setPipelineError({
          name: "ApiError",
          status: 503,
          code: "stage_partial",
          message: verified.failures.map((failure) => failure.message).join(" "),
          hint: "The briefing is saved. Retry the stage, or show the recorded run.",
        } as ApiError);
        return;
      }
      if (verified.brief.status !== "sent") {
        const sent = await callStage("send", verified.brief.id);
        if (sent.failures.length > 0) {
          setFailures(sent.failures);
          return;
        }
        void runSimulation(sent);
      }
    },
    [token, callStage, runSimulation],
  );

  const runPipeline = useCallback(
    async (options: { ackAmbiguity?: boolean } = {}) => {
      if (!token || !crewId || busy) return;
      const trimmed = text.trim();
      if (trimmed.length < LIMITS.instructionMin) {
        setPipelineError({
          name: "ApiError",
          status: 400,
          code: "too_short",
          message: `Write at least ${LIMITS.instructionMin} characters so the crew has an instruction to follow.`,
        } as ApiError);
        return;
      }
      if (trimmed.length > LIMITS.instructionMax) {
        setPipelineError({
          name: "ApiError",
          status: 400,
          code: "too_long",
          message: `Keep the instruction under ${LIMITS.instructionMax} characters.`,
        } as ApiError);
        return;
      }

      setBusy(true);
      setPipelineError(null);
      setFailures([]);
      setPause(null);
      setBotError(null);
      setSelectedCell(null);

      try {
        let current = state;
        const reusable =
          current &&
          !current.recorded &&
          current.brief.status !== "sent" &&
          current.brief.originalText === trimmed;
        if (!reusable) {
          current = await createBrief(crewId, trimmed, token);
          setState(current);
        }
        if (!current) throw new Error("The briefing was not created.");
        let brief = current;
        setRuns({});

        if (brief.brief.status === "failed") {
          const refreshed = await refresh(brief.brief.id);
          if (refreshed) brief = refreshed;
          setRuns({});
        }

        if (!stageDone(brief.brief.status, "split")) {
          brief = await callStage("split", brief.brief.id);
          if (brief.failures.length > 0) {
            setFailures(brief.failures);
            return;
          }
          if (brief.brief.ambiguities.length > 0 && !options.ackAmbiguity) {
            setPause({ kind: "ambiguity", state: brief });
            return;
          }
        }

        if (!stageDone(brief.brief.status, "translate")) {
          brief = await callStage("translate", brief.brief.id);
          if (brief.failures.length > 0) {
            setFailures(brief.failures);
            return;
          }
        }

        if (!stageDone(brief.brief.status, "verify")) {
          brief = await callStage("verify", brief.brief.id);
          if (brief.failures.length > 0) {
            setFailures(brief.failures);
            return;
          }
        }

        await completeAfterVerify(brief);
      } catch (cause) {
        setPipelineError(asApiError(cause));
      } finally {
        setBusy(false);
      }
    },
    [token, crewId, busy, text, state, callStage, refresh, completeAfterVerify],
  );

  const approve = useCallback(
    async (languageCode: string) => {
      if (!token || !state || busy) return;
      setBusy(true);
      setPipelineError(null);
      try {
        const next = await approveLanguage(state.brief.id, languageCode, token);
        setState(next);
        setPause(next.brief.status === "needs_approval" ? { kind: "approval", state: next } : null);
        if (next.brief.status === "verified") {
          const sent = await callStage("send", next.brief.id);
          if (sent.brief.status === "sent") void runSimulation(sent);
        }
      } catch (cause) {
        setPipelineError(asApiError(cause));
      } finally {
        setBusy(false);
      }
    },
    [token, state, busy, callStage, runSimulation],
  );

  const openRecorded = useCallback(async () => {
    if (!token || !state || busy) return;
    setBusy(true);
    setPipelineError(null);
    try {
      const next = await showRecordedRun(state.brief.id, token);
      setState(next);
      setText(next.brief.originalText);
      setRuns({});
      setRecordedNote(true);
      setFailures([]);
    } catch (cause) {
      setPipelineError(asApiError(cause));
    } finally {
      setBusy(false);
    }
  }, [token, state, busy]);

  const handleClarify = useCallback(
    async (pointId: string) => {
      if (!token || !drawerId) return;
      setBusyPoint(pointId);
      setDrawerError(null);
      try {
        const next = await clarifyPoint(drawerId, pointId, token);
        setState(next);
        const delivery = next.deliveries.find((item) => item.deliveryId === drawerId);
        if (delivery?.isSimulated) {
          await sleep(700);
          const reanswered = await simulateReanswer(drawerId, pointId, token);
          setState(reanswered);
        }
      } catch (cause) {
        setDrawerError(asApiError(cause));
      } finally {
        setBusyPoint(null);
      }
    },
    [token, drawerId],
  );

  const handleReanswer = useCallback(
    async (pointId: string) => {
      if (!token || !drawerId) return;
      setBusyPoint(pointId);
      setDrawerError(null);
      try {
        const next = await simulateReanswer(drawerId, pointId, token);
        setState(next);
      } catch (cause) {
        setDrawerError(asApiError(cause));
      } finally {
        setBusyPoint(null);
      }
    },
    [token, drawerId],
  );

  function startNewBriefing() {
    setState(null);
    setText(SEED_BRIEF_TEXT);
    setRuns({});
    setFailures([]);
    setPipelineError(null);
    setPause(null);
    setSelectedCell(null);
    setRecordedNote(false);
    if (crewId) navigate(`/c/${crewId}`, { replace: true });
  }

  const crewName = crew?.crew.name ?? "Dock 3 · Night shift";
  const supervisor = crew?.crew.supervisor ?? "Sam Patel";
  const hasJudge = state?.deliveries.some((delivery) => delivery.isJudgeSlot) ?? false;

  const cleared = state?.deliveries.filter((d) => d.status === "cleared").length ?? 0;
  const needs = state?.deliveries.filter((d) => d.status === "needs_followup").length ?? 0;
  const waiting =
    state?.deliveries.filter((d) => d.status === "sent" || d.status === "opened" || d.status === "answered")
      .length ?? 0;
  const total = state?.deliveries.length ?? 0;

  const pipelineFailure = failures.length > 0 ? failures : state?.failures ?? [];
  // A failed briefing loaded after a refresh has no in-memory error, but it is
  // still failed in the database: keep the Retry / recorded-run panel visible.
  const showFailurePanel =
    pipelineFailure.length > 0 ||
    Boolean(pipelineError && pipelineError.status >= 500) ||
    (state?.brief.status === "failed" && !busy);

  if (!crewId) return null;

  if (loading) {
    return (
      <div className="console-shell console-shell--loading" aria-busy="true">
        <p className="mono-label">Opening the console</p>
        <p>Loading the crew, the briefing and the board…</p>
      </div>
    );
  }

  if (loadError) {
    return (
      <div className="console-shell console-shell--error">
        <Brand />
        <div className="console-lock card">
          <Shield width="26" height="26" />
          <h1>{loadError.message}</h1>
          {loadError.hint ? <p>{loadError.hint}</p> : null}
          <Link className="btn btn--primary" to="/">
            Run a new briefing
            <ArrowRight width="16" height="16" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="console-shell">
      <header className="console-header">
        <div className="console-header__inner">
          <Brand />
          <div className="console-header__crew">
            <p className="console-header__name">{crewName}</p>
            <p className="console-header__meta mono">
              {supervisor} ·{" "}
              {health?.demoMode
                ? "no AI keys locally"
                : health?.ai
                  ? `AI ${health.ai.mode}`
                  : "live"}{" "}
              · {state?.brief.source === "recorded" ? "recorded" : "live"}
            </p>
          </div>
          <nav className="console-nav" aria-label="Console sections">
            <NavLink to={`/c/${crewId}/ledger`}>Ledger</NavLink>
            <NavLink to={`/c/${crewId}/insights`}>Insights</NavLink>
            <NavLink to={`/c/${crewId}/how`}>Under the hood</NavLink>
            <button type="button" className="console-nav__new" onClick={startNewBriefing}>
              New briefing
            </button>
          </nav>
        </div>
      </header>

      <main className="console-main">
        {state ? (
          <div className="console-banner">
            <div className="console-banner__counts">
              <span className="chip chip--green">
                <span aria-hidden>✓</span>
                {cleared} of {total} cleared
              </span>
              {needs > 0 ? (
                <span className="chip chip--red">
                  <span aria-hidden>✗</span>
                  {pluralize(needs, "needs", "need")} follow-up
                </span>
              ) : null}
              {waiting > 0 ? (
                <span className="chip">
                  <span aria-hidden>·</span>
                  {waiting} waiting
                </span>
              ) : null}
              {state.brief.source === "recorded" ? (
                <span className="chip chip--amber">Recorded run · synthetic</span>
              ) : state.brief.isSeed ? (
                <span className="chip">Seed briefing</span>
              ) : (
                <span className="chip">Custom instruction</span>
              )}
            </div>
            <p className="console-banner__state">
              {state.brief.status === "sent"
                ? `Sent ${localeTime(state.brief.sentAt)} · the board updates every few seconds`
                : state.brief.status === "needs_approval"
                  ? "A critical translation needs your decision"
                  : state.brief.status === "failed"
                    ? "A stage failed — the briefing is saved"
                    : "Draft · nothing has reached the crew yet"}
            </p>
          </div>
        ) : null}

        {recordedNote || state?.brief.source === "recorded" ? (
          <div className="console-note console-note--amber">
            <Shield width="15" height="15" aria-hidden />
            <p>
              <strong>Recorded run.</strong> This is a synthetic replay used to show the loop when
              live models are unavailable. Every label below is real application data; nothing here
              was produced live in this session.
            </p>
          </div>
        ) : null}

        {health?.demoMode && !state?.recorded ? (
          <div className="console-note console-note--amber">
            <Shield width="15" height="15" aria-hidden />
            <p>
              <strong>Live AI is not configured here.</strong> You can still explore the recorded
              run. On Netlify, the AI Gateway key is injected automatically.
            </p>
          </div>
        ) : null}

        {pause?.kind === "ambiguity" ? (
          <section className="console-pause" aria-labelledby="ambiguity-title">
            <p className="mono-label">Before you send</p>
            <h2 id="ambiguity-title">
              {pause.state.brief.ambiguities.length === 1
                ? "One phrase may not be clear"
                : `${pause.state.brief.ambiguities.length} phrases may not be clear`}
            </h2>
            <ul className="pause-list">
              {pause.state.brief.ambiguities.map((ambiguity) => (
                <li key={ambiguity.phrase}>
                  <strong>“{ambiguity.phrase}”</strong>
                  <span>{ambiguity.questionToSupervisor}</span>
                </li>
              ))}
            </ul>
            <div className="console-pause__actions">
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy}
                onClick={() => void runPipeline({ ackAmbiguity: true })}
              >
                Send anyway
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setPause(null);
                  setState(null);
                  setRuns({});
                }}
              >
                Edit the instruction
              </button>
            </div>
          </section>
        ) : null}

        {pause?.kind === "approval" ? (
          <section className="console-pause console-pause--red" aria-labelledby="approval-title">
            <p className="mono-label">Critical translation</p>
            <h2 id="approval-title">
              A critical point still carries drift after the retry
            </h2>
            <p>
              Readback will not send a critical instruction it could not verify. Approve the
              language anyway (recorded in the ledger), or edit the instruction.
            </p>
            <ul className="pause-list">
              {pause.state.languages
                .filter((language) => language.status === "needs_approval")
                .map((language) => (
                  <li key={language.code}>
                    <strong>{language.name}</strong>
                    <span>
                      {language.driftedLabels.join(", ") || "Unverified point"} still drifted after a
                      retry.
                    </span>
                    <button
                      type="button"
                      className="btn btn--danger btn--small"
                      disabled={busy}
                      onClick={() => void approve(language.code)}
                    >
                      Approve anyway
                    </button>
                  </li>
                ))}
            </ul>
            <div className="console-pause__actions">
              <button
                type="button"
                className="btn btn--ghost"
                onClick={() => {
                  setPause(null);
                  setState(null);
                  setRuns({});
                }}
              >
                Edit the instruction
              </button>
            </div>
          </section>
        ) : null}

        {showFailurePanel ? (
          <section className="console-pause console-pause--red" aria-labelledby="failure-title">
            <p className="mono-label">Stage problem</p>
            <h2 id="failure-title">
              {state?.brief.status === "failed" ? "A stage did not finish" : "The last stage erred"}
            </h2>
            {pipelineError ? <p>{pipelineError.message}</p> : null}
            {pipelineError?.hint ? <p className="console-pause__hint">{pipelineError.hint}</p> : null}
            {failures.length > 0 ? (
              <ul className="pause-list">
                {failures.map((failure) => (
                  <li key={`${failure.stage}:${failure.languageCode ?? "all"}`}>
                    <strong>
                      {failure.stage}
                      {failure.languageCode ? ` · ${failure.languageCode.toUpperCase()}` : ""}
                    </strong>
                    <span>{failure.message}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            <div className="console-pause__actions">
              <button
                type="button"
                className="btn btn--primary"
                disabled={busy}
                onClick={() => void runPipeline({ ackAmbiguity: true })}
              >
                Retry
              </button>
              <button
                type="button"
                className="btn btn--ghost"
                disabled={busy}
                onClick={() => void openRecorded()}
              >
                Show the recorded run
              </button>
            </div>
          </section>
        ) : null}

        <div className="console-grid">
          <div className="console-col console-col--left">
            <Composer
              text={text}
              onChange={(value) => {
                setText(value);
                setPipelineError(null);
              }}
              disabled={Boolean(
                state &&
                  !state.recorded &&
                  (state.brief.status === "sent" || state.brief.status === "translated" || state.brief.status === "verified"),
              )}
              busy={busy}
              max={LIMITS.instructionMax}
              languages={state?.languages ?? []}
              recorded={Boolean(state?.recorded)}
              canRun={text.trim().length >= LIMITS.instructionMin}
              onRun={() => void runPipeline()}
              onNewBriefing={startNewBriefing}
              error={pipelineError && !showFailurePanel ? pipelineError : null}
            />
          </div>

          <div className="console-col console-col--center">
            <StageRail
              briefStatus={state?.brief.status ?? "draft"}
              runs={runs}
              failures={failures}
              recorded={Boolean(state?.recorded)}
            />
            {state ? (
              <Matrix
                state={state}
                selected={selectedCell}
                onSelect={(selection) => setSelectedCell(selection)}
              />
            ) : (
              <section className="console-card matrix" aria-labelledby="matrix-title-empty">
                <div className="console-card__head">
                  <div>
                    <p className="mono-label">Points × languages</p>
                    <h2 id="matrix-title-empty" className="console-card__title">
                      The points appear after the split
                    </h2>
                  </div>
                </div>
                <p className="matrix__empty">
                  Check &amp; send runs the split, translation, blind verification and delivery. You
                  will see every attempt here.
                </p>
              </section>
            )}
          </div>

          <div className="console-col console-col--right">
            {state ? (
              <Board
                state={state}
                onOpen={(deliveryId) => {
                  setDrawerError(null);
                  setDrawerId(deliveryId);
                }}
                simulating={simulating}
                onRunCrew={() => void runSimulation(state)}
                botError={botError}
              />
            ) : (
              <section className="console-card board" aria-labelledby="board-empty-title">
                <div className="console-card__head">
                  <div>
                    <p className="mono-label">Crew board</p>
                    <h2 id="board-empty-title" className="console-card__title">
                      Five people, five private links
                    </h2>
                  </div>
                </div>
                <p className="board__empty">
                  Each worker answers in their own language on their own phone. The &quot;You&quot;
                  slot is reserved for a real person.
                </p>
              </section>
            )}
          </div>
        </div>

        <footer className="console-footer">
          <div className="console-footer__links">
            <Link to={`/c/${crewId}/ledger`}>
              <LedgerIcon width="14" height="14" />
              Ledger
            </Link>
            <Link to={`/c/${crewId}/insights`}>Insights</Link>
            <Link to={`/c/${crewId}/how`}>Under the hood</Link>
            <button type="button" onClick={startNewBriefing}>
              New briefing
            </button>
          </div>
          <p className="console-footer__note">
            {hasJudge
              ? "A worker counts as ready only when both graders agree. Everything is written to the ledger."
              : "Every translation attempt and every verdict is written to the ledger."}
          </p>
        </footer>
      </main>

      {drawerId && state ? (
        <WorkerDrawer
          state={state}
          deliveryId={drawerId}
          onClose={() => {
            setDrawerId(null);
            setDrawerError(null);
          }}
          onClarify={(pointId) => void handleClarify(pointId)}
          onReanswer={(pointId) => void handleReanswer(pointId)}
          onOpenWorker={(workerToken) => window.open(`/w/${workerToken}`, "_blank", "noreferrer")}
          busyPoint={busyPoint}
          error={drawerError}
        />
      ) : null}

      <span className="sr-only" aria-live="polite">
        {state
          ? `${cleared} of ${total} workers cleared. ${needs} need follow-up, ${waiting} waiting.`
          : "Console loaded."}
      </span>
    </div>
  );
}
