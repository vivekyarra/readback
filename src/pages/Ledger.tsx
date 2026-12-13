import { useCallback, useEffect, useState } from "react";
import { Link, useParams } from "react-router-dom";

import type { LedgerDTO } from "../../shared/api";
import { ApiError } from "../lib/api";
import { fetchLedger } from "../lib/console-api";
import {
  dateTime,
  DELIVERY_META,
  eventActorLabel,
  eventSummary,
  localeTime,
  pluralize,
  shortHash,
  verdictMeta,
} from "../lib/console";
import { loadCrewToken } from "../lib/tokens";
import {
  ConsoleFooter,
  ConsoleHeader,
  MissingToken,
  PageError,
  PageHero,
  PageLoading,
} from "../components/console/Chrome";
import { Shield } from "../components/Icons";

function asMessage(cause: unknown): { message: string; hint?: string } {
  if (cause instanceof ApiError) {
    return { message: cause.message, hint: cause.hint };
  }
  return { message: "The ledger could not be loaded." };
}

function csvCell(value: string | number | null): string {
  if (value === null) return "";
  const text = String(value);
  if (/[",\n]/.test(text)) return `"${text.replaceAll('"', '""')}"`;
  return text;
}

function buildCsv(ledger: LedgerDTO): string {
  const header = [
    "worker",
    "role",
    "language",
    "status",
    ...ledger.points.map((point) => `${point.label} (${point.critical ? "critical" : "standard"})`),
    ...ledger.points.map((point) => `${point.label} round`),
    ...ledger.points.map((point) => `${point.label} decided at`),
  ];
  const rows = ledger.workers.map((worker) => [
    worker.name,
    worker.role,
    worker.languageName ?? "chooses on open",
    worker.status ?? "not sent",
    ...worker.cells.map((cell) => cell.finalVerdict ?? "waiting"),
    ...worker.cells.map((cell) => cell.round),
    ...worker.cells.map((cell) => cell.decidedAt),
  ]);
  return [header, ...rows].map((row) => row.map(csvCell).join(",")).join("\n");
}

function downloadCsv(ledger: LedgerDTO): void {
  const blob = new Blob([buildCsv(ledger)], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  const day = new Date(ledger.generatedAt).toISOString().slice(0, 10);
  anchor.href = url;
  anchor.download = `readback-ledger-${day}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

const INTEGRITY_REASON: Record<string, string> = {
  prev_hash_mismatch: "An event no longer points at the event before it.",
  hash_mismatch: "An event's stored content no longer matches its hash.",
  missing_hash: "An event is missing its hash entirely.",
};

export default function Ledger() {
  const { crewId } = useParams<{ crewId: string }>();
  const token = crewId ? loadCrewToken(crewId) : null;
  const [ledger, setLedger] = useState<LedgerDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);
  const [showAllEvents, setShowAllEvents] = useState(false);

  const load = useCallback(
    async (mode: "initial" | "verify" = "initial") => {
      if (!crewId || !token) return;
      if (mode === "verify") setVerifying(true);
      else setLoading(true);
      try {
        const next = await fetchLedger(crewId, token);
        setLedger(next);
        setError(null);
      } catch (cause) {
        setError(asMessage(cause));
      } finally {
        setLoading(false);
        setVerifying(false);
      }
    },
    [crewId, token],
  );

  useEffect(() => {
    void load();
  }, [load]);

  if (!crewId) return null;
  if (!token) return <MissingToken />;
  if (loading && !ledger) return <PageLoading label="Reading the proof ledger…" />;
  if (error && !ledger) return <PageError message={error.message} hint={error.hint} crewId={crewId} />;
  if (!ledger) return null;

  const events = showAllEvents ? ledger.events : ledger.events.slice(0, 80);
  const integrity = ledger.integrity;
  const understoodCells = ledger.workers
    .flatMap((worker) => worker.cells)
    .filter((cell) => cell.finalVerdict === "understood").length;
  const decidedCells = ledger.workers
    .flatMap((worker) => worker.cells)
    .filter((cell) => cell.finalVerdict !== null).length;

  return (
    <div className="console-shell">
      <ConsoleHeader
        crewId={crewId}
        crewName={ledger.crew.name}
        subline={`${ledger.crew.supervisor} · ledger`}
        active="ledger"
      />

      <main className="console-main subpage">
        <PageHero
          eyebrow="Proof ledger"
          title="Who understood which point, and when"
          lead={
            <>
              Every translation attempt, answer and verdict is appended to a hash chain. This page
              rebuilds the per-point matrix from the latest briefing and re-verifies the chain on
              every load, so the claim can be checked rather than trusted.
            </>
          }
          meta={
            <>
              <span className="chip">{ledger.points.length} points</span>
              <span className="chip">{pluralize(ledger.workers.length, "worker")}</span>
              <span className="chip">
                {understoodCells} of {decidedCells} decided points understood
              </span>
              <span className="mono">Generated {dateTime(ledger.generatedAt)}</span>
            </>
          }
          actions={
            <>
              <button
                type="button"
                className="btn btn--primary"
                onClick={() => void load("verify")}
                disabled={verifying}
              >
                {verifying ? "Checking the chain…" : "Verify integrity"}
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => downloadCsv(ledger)}>
                Export CSV
              </button>
              <button type="button" className="btn btn--ghost" onClick={() => window.print()}>
                Print view
              </button>
            </>
          }
        />

        {error ? (
          <div className="console-alert console-alert--red" role="alert">
            <Shield width="16" height="16" aria-hidden />
            <div>
              <strong>{error.message}</strong>
              {error.hint ? <p>{error.hint}</p> : null}
            </div>
          </div>
        ) : null}

        <section
          className={`integrity${integrity.ok ? " integrity--ok" : " integrity--bad"}`}
          aria-labelledby="integrity-title"
        >
          <div className="integrity__glyph" aria-hidden>
            {integrity.ok ? "✓" : "✗"}
          </div>
          <div>
            <p className="mono-label">Chain integrity</p>
            <h2 id="integrity-title">
              {integrity.ok
                ? `All ${integrity.checked} events verify`
                : `Broken at event ${integrity.brokenAt ?? "?"}`}
            </h2>
            <p>
              {integrity.ok
                ? "Each event hash matches its stored content and the hash before it. Editing a row in the database would break this check."
                : `${INTEGRITY_REASON[integrity.reason ?? ""] ?? "The chain did not verify."} ${integrity.checked} events were checked before the break.`}
            </p>
          </div>
          <dl className="integrity__stats">
            <div>
              <dt className="mono-label">Events checked</dt>
              <dd className="mono">{integrity.checked}</dd>
            </div>
            <div>
              <dt className="mono-label">Events shown</dt>
              <dd className="mono">{ledger.events.length}</dd>
            </div>
            <div>
              <dt className="mono-label">Briefing</dt>
              <dd className="mono">{ledger.brief ? shortHash(ledger.brief.id) : "none"}</dd>
            </div>
          </dl>
        </section>

        <section className="console-card ledger-matrix" aria-labelledby="ledger-matrix-title">
          <div className="console-card__head">
            <div>
              <p className="mono-label">Result matrix</p>
              <h2 id="ledger-matrix-title" className="console-card__title">
                Latest result for every worker and point
              </h2>
            </div>
            {ledger.brief ? (
              <span className="chip">{ledger.brief.source === "recorded" ? "Recorded" : "Live"}</span>
            ) : null}
          </div>

          {ledger.brief ? (
            <p className="ledger-matrix__brief">“{ledger.brief.originalText}”</p>
          ) : (
            <p className="ledger-matrix__brief">No briefing has been written for this crew yet.</p>
          )}

          <div className="ledger-matrix__scroll">
            <table className="ledger-matrix__table">
              <thead>
                <tr>
                  <th scope="col" className="ledger-matrix__corner">
                    Worker
                  </th>
                  {ledger.points.map((point) => (
                    <th key={point.id} scope="col">
                      <span className="ledger-matrix__point-label mono">{point.label}</span>
                      <span
                        className={`ledger-matrix__point-critical${
                          point.critical ? " is-critical" : ""
                        }`}
                      >
                        {point.critical ? "Critical" : "Standard"}
                      </span>
                    </th>
                  ))}
                  <th scope="col">Status</th>
                </tr>
              </thead>
              <tbody>
                {ledger.workers.map((worker) => {
                  const rowMeta = worker.status
                    ? DELIVERY_META[worker.status]
                    : { label: "Not sent", tone: "slate" as const, glyph: "·" };
                  return (
                    <tr key={worker.workerId}>
                      <th scope="row">
                        <span className="ledger-matrix__name">{worker.name}</span>
                        <span className="ledger-matrix__role">
                          {worker.role} · {worker.languageName ?? "chooses on open"}
                          {worker.isSimulated ? " · simulated" : ""}
                          {worker.isJudgeSlot ? " · you" : ""}
                        </span>
                      </th>
                      {worker.cells.map((cell) => {
                        const meta = verdictMeta(cell.finalVerdict);
                        return (
                          <td key={cell.pointId}>
                            <span className={`ledger-cell tone-${meta.tone}`}>
                              <span className="ledger-cell__glyph" aria-hidden>
                                {meta.glyph}
                              </span>
                              <span className="ledger-cell__label">
                                {cell.finalVerdict ? meta.label : "Waiting"}
                              </span>
                              <span className="ledger-cell__meta mono">
                                {cell.round ? `R${cell.round}` : "—"}
                                {cell.decidedAt ? ` · ${localeTime(cell.decidedAt)}` : ""}
                              </span>
                            </span>
                          </td>
                        );
                      })}
                      <td>
                        <span className={`chip chip--${rowMeta.tone}`}>{rowMeta.label}</span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="ledger-matrix__rule">
            A point is only “understood” when both graders agree. A missing grader leaves the point
            open, and every round is kept.
          </p>
        </section>

        <section className="console-card events" aria-labelledby="events-title">
          <div className="console-card__head">
            <div>
              <p className="mono-label">Event chain</p>
              <h2 id="events-title" className="console-card__title">
                Newest first, each hash chained to the one before
              </h2>
            </div>
            <span className="chip">{pluralize(ledger.events.length, "event")}</span>
          </div>

          <ol className="events__list">
            {events.map((event) => (
              <li key={event.id} className="event">
                <span className="event__time mono">{localeTime(event.createdAt, true)}</span>
                <span className={`event__actor event__actor--${event.actor}`}>
                  {eventActorLabel(event.actor)}
                </span>
                <span className="event__type mono">{event.type}</span>
                <span className="event__summary">{eventSummary(event.type, event.payload)}</span>
                <span className="event__hash mono" title={event.hash ?? "no hash"}>
                  {shortHash(event.hash)}
                </span>
              </li>
            ))}
          </ol>

          {ledger.events.length > 80 ? (
            <div className="events__more">
              <button
                type="button"
                className="btn btn--quiet btn--small"
                onClick={() => setShowAllEvents((value) => !value)}
              >
                {showAllEvents
                  ? "Show the newest 80"
                  : `Show all ${ledger.events.length} events`}
              </button>
            </div>
          ) : null}

          <p className="events__note">
            Integrity checks every stored event, not only the ones shown.{" "}
            <Link to={`/c/${crewId}/how`}>See the schema and call log</Link>.
          </p>
        </section>

        <ConsoleFooter crewId={crewId} />
      </main>
    </div>
  );
}
