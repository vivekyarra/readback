import type { BriefStatus, StageFailureDTO } from "../../../shared/api";
import type { StageRun } from "../../lib/console";
import { STAGES, countdownText, stageDone } from "../../lib/console";

type StageRailProps = {
  briefStatus: BriefStatus;
  runs: Partial<Record<string, StageRun>>;
  failures: StageFailureDTO[];
  recorded: boolean;
};

type RowState = "idle" | "running" | "done" | "failed" | "warning";

function rowState(
  stage: string,
  briefStatus: BriefStatus,
  runs: Partial<Record<string, StageRun>>,
  failures: StageFailureDTO[],
  recorded: boolean,
): RowState {
  if (recorded) return "done";
  const run = runs[stage];
  if (run?.status === "running") return "running";
  if (run?.status === "failed") return "failed";
  if (failures.some((failure) => failure.stage === stage)) return "failed";
  if (briefStatus === "needs_approval" && stage === "verify") return "warning";
  if (stageDone(briefStatus, stage as never)) return "done";
  if (run?.status === "done") return "done";
  return "idle";
}

const GLYPH: Record<RowState, string> = {
  idle: "·",
  running: "↻",
  done: "✓",
  failed: "✗",
  warning: "⚠",
};

const STATE_LABEL: Record<RowState, string> = {
  idle: "Waiting",
  running: "Running",
  done: "Done",
  failed: "Failed",
  warning: "Needs approval",
};

export function StageRail({ briefStatus, runs, failures, recorded }: StageRailProps) {
  return (
    <section className="console-card stages" aria-labelledby="stages-title">
      <div className="console-card__head">
        <div>
          <p className="mono-label">Pipeline</p>
          <h2 id="stages-title" className="console-card__title">
            Four checks before a worker sees it
          </h2>
        </div>
        {recorded ? <span className="chip chip--amber">Recorded</span> : null}
      </div>

      <ol className="stages__list">
        {STAGES.map((stage, index) => {
          const state = rowState(stage.key, briefStatus, runs, failures, recorded);
          const run = runs[stage.key];
          const failure = failures.find((item) => item.stage === stage.key);
          return (
            <li key={stage.key} className={`stage stage--${state}`}>
              <span className="stage__index mono">{String(index + 1).padStart(2, "0")}</span>
              <span className={`stage__glyph stage__glyph--${state}`} aria-hidden>
                {GLYPH[state]}
              </span>
              <div className="stage__main">
                <div className="stage__top">
                  <span className="stage__label">{stage.label}</span>
                  <span className={`chip chip--${stage.tone}`}>{stage.provider}</span>
                  {run?.ms !== undefined ? (
                    <span className="stage__latency mono">{countdownText(run.ms)}</span>
                  ) : null}
                  <span className="sr-only">{STATE_LABEL[state]}</span>
                </div>
                <p className="stage__blurb">{failure ? failure.message : stage.blurb}</p>
                <p className="stage__model mono">{stage.model}</p>
              </div>
            </li>
          );
        })}
      </ol>

      <p className="stages__rule">
        A point is understood only when two independent providers agree. Anything else stays open.
      </p>
    </section>
  );
}
