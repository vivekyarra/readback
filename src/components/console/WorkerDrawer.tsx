import { useEffect } from "react";

import type { BriefStateDTO, GraderDetailDTO } from "../../../shared/api";
import {
  DELIVERY_META,
  initials,
  localeTime,
  verdictMeta,
} from "../../lib/console";
import { ArrowRight, XIcon } from "../Icons";

type WorkerDrawerProps = {
  state: BriefStateDTO;
  deliveryId: string;
  onClose: () => void;
  onClarify: (pointId: string) => void;
  onReanswer: (pointId: string) => void;
  onOpenWorker: (token: string) => void;
  busyPoint: string | null;
  error: { message: string; hint?: string } | null;
};

function GraderCard({ grader, label }: { grader: GraderDetailDTO | null; label: string }) {
  if (!grader) {
    return (
      <div className="grader grader--missing">
        <p className="mono-label">{label}</p>
        <p className="grader__nothing">No verdict stored. A missing grader can never clear a point.</p>
      </div>
    );
  }
  const meta = verdictMeta(grader.verdict);
  return (
    <div className="grader">
      <div className="grader__head">
        <p className="mono-label">
          {label} · {grader.provider} · {grader.model}
        </p>
        <span className={`chip chip--${meta.tone}`}>
          <span aria-hidden>{meta.glyph}</span>
          {meta.label}
        </span>
      </div>
      {grader.evidenceQuote ? (
        <blockquote className="grader__quote">“{grader.evidenceQuote}”</blockquote>
      ) : null}
      {grader.misunderstanding ? (
        <p className="grader__misread">Thinks: {grader.misunderstanding}</p>
      ) : null}
      {grader.confidence !== null ? (
        <p className="grader__confidence mono">
          confidence {Math.round(grader.confidence * 100)}%
        </p>
      ) : null}
    </div>
  );
}

export function WorkerDrawer({
  state,
  deliveryId,
  onClose,
  onClarify,
  onReanswer,
  onOpenWorker,
  busyPoint,
  error,
}: WorkerDrawerProps) {
  const delivery = state.deliveries.find((item) => item.deliveryId === deliveryId);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") onClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  if (!delivery) return null;

  const status = DELIVERY_META[delivery.status];

  return (
    <div className="drawer-layer" role="presentation">
      <button
        type="button"
        className="drawer-scrim"
        aria-label="Close worker detail"
        onClick={onClose}
      />
      <aside
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="drawer-title"
      >
        <header className="drawer__head">
          <span className="drawer__avatar" aria-hidden>
            {initials(delivery.workerName)}
          </span>
          <div className="drawer__identity">
            <h2 id="drawer-title">{delivery.workerName}</h2>
            <p>
              {delivery.role}
              {delivery.languageName ? ` · ${delivery.languageName}` : " · chooses a language when opening"}
            </p>
            <div className="cluster">
              <span className={`chip chip--${status.tone}`}>
                <span aria-hidden>{status.glyph}</span>
                {status.label}
              </span>
              {delivery.isSimulated ? <span className="chip">Simulated</span> : null}
              {delivery.isJudgeSlot ? <span className="chip chip--amber">Judge slot</span> : null}
              {delivery.latestRound ? (
                <span className="chip">Round {delivery.latestRound}</span>
              ) : null}
            </div>
          </div>
          <button
            type="button"
            className="drawer__close"
            onClick={onClose}
            aria-label="Close"
          >
            <XIcon width="18" height="18" />
          </button>
        </header>

        <div className="drawer__actions">
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => onOpenWorker(delivery.accessToken)}
          >
            Open as this worker
            <ArrowRight width="14" height="14" />
          </button>
          <span className="drawer__meta mono">
            Opened {localeTime(delivery.openedAt)} · Answered {localeTime(delivery.completedAt)}
          </span>
        </div>

        {error ? (
          <div className="console-alert console-alert--red" role="alert">
            <div>
              <strong>{error.message}</strong>
              {error.hint ? <p>{error.hint}</p> : null}
            </div>
          </div>
        ) : null}

        <div className="drawer__body">
          {state.points.map((point) => {
            const answer = delivery.answers.find((item) => item.pointId === point.id) ?? null;
            const rounds = delivery.results
              .filter((result) => result.pointId === point.id)
              .sort((a, b) => a.round - b.round);
            const clarification =
              state.clarifications
                .filter(
                  (row) => row.deliveryId === delivery.deliveryId && row.pointId === point.id,
                )
                .sort((a, b) => a.round - b.round)
                .at(-1) ?? null;
            const finalMeta = verdictMeta(answer?.finalVerdict ?? null);
            const canClarify =
              answer &&
              answer.finalVerdict !== "understood" &&
              delivery.status !== "cleared" &&
              (!clarification || (answer ? answer.round >= clarification.round : false));
            const waitingReanswer =
              clarification && answer ? clarification.round > answer.round : false;
            const busy = busyPoint === point.id;

            return (
              <article key={point.id} className="wpoint">
                <div className="wpoint__head">
                  <span className="matrix__label mono">{point.label}</span>
                  <span className="wpoint__title">{point.text}</span>
                  <span className={`chip chip--${finalMeta.tone}`}>
                    <span aria-hidden>{finalMeta.glyph}</span>
                    {finalMeta.label}
                  </span>
                </div>

                <div className="wpoint__question">
                  <p className="mono-label">Question shown to the worker</p>
                  <p className="wpoint__native" lang={delivery.languageCode ?? undefined}>
                    {answer?.questionText || point.checkQuestion}
                  </p>
                </div>

                {answer ? (
                  <>
                    <div className="wpoint__answer">
                      <p className="mono-label">Answer</p>
                      <p className="wpoint__native" lang={delivery.languageCode ?? undefined}>
                        {answer.answerText}
                      </p>
                      {answer.answerEnglish ? (
                        <p className="wpoint__english">
                          <span className="mono-label">English</span> {answer.answerEnglish}
                        </p>
                      ) : null}
                      <p className="wpoint__when mono">
                        Round {answer.round} · {localeTime(answer.createdAt)}
                        {answer.viaVoice ? " · spoken" : ""}
                      </p>
                    </div>

                    <div className="wpoint__graders">
                      <GraderCard grader={answer.graderA} label="Grader A" />
                      <GraderCard grader={answer.graderB} label="Grader B" />
                    </div>

                    <p className={`wpoint__rule tone-${finalMeta.tone}`}>
                      {finalMeta.rule}
                      {answer.summary ? ` · ${answer.summary}` : ""}
                    </p>

                    {rounds.length > 1 ? (
                      <p className="wpoint__rounds mono">
                        {rounds
                          .map(
                            (round) =>
                              `R${round.round} ${verdictMeta(round.finalVerdict).glyph} ${verdictMeta(round.finalVerdict).label}`,
                          )
                          .join(" → ")}
                      </p>
                    ) : null}

                    {clarification ? (
                      <div className="wpoint__clarification">
                        <p className="mono-label">Clarification sent</p>
                        <p className="wpoint__native" lang={delivery.languageCode ?? undefined}>
                          {clarification.clarificationNative}
                        </p>
                        <p className="wpoint__english">{clarification.clarificationEnglish}</p>
                        <p className="wpoint__when mono">
                          Round {clarification.round} · {localeTime(clarification.createdAt)}
                          {waitingReanswer ? " · waiting for the answer" : ""}
                        </p>
                      </div>
                    ) : null}

                    {canClarify ? (
                      <div className="wpoint__actions">
                        <button
                          type="button"
                          className="btn btn--primary btn--small"
                          onClick={() => onClarify(point.id)}
                          disabled={busy}
                        >
                          {busy ? "Sending…" : "Send clarification"}
                        </button>
                        {delivery.isSimulated ? (
                          <button
                            type="button"
                            className="btn btn--ghost btn--small"
                            onClick={() => onReanswer(point.id)}
                            disabled={busy}
                          >
                            Have the worker re-answer
                          </button>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : (
                  <p className="wpoint__nothing">
                    Not answered yet.{" "}
                    {delivery.isJudgeSlot
                      ? "This slot is reserved for a real person: open the link to answer."
                      : "The worker link is still waiting."}
                  </p>
                )}
              </article>
            );
          })}
        </div>
      </aside>
    </div>
  );
}
