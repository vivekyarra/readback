import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "react-router-dom";

import type { WorkerPointDTO, WorkerViewDTO } from "../../shared/api";
import { LIMITS } from "../../shared/constants";
import { LANGUAGES, type LanguageInfo } from "../../shared/languages";

const FALLBACK_LANGUAGE: LanguageInfo = {
  code: "en",
  name: "English",
  nativeName: "English",
  dir: "ltr",
  speech: "en-US",
  demo: true,
};
import { ApiError } from "../lib/api";
import { fmt, workerStrings } from "../i18n/worker";
import {
  answerablePoints,
  answerRound,
  initialPhase,
  missingPoints,
  phaseAfterAnswer,
  phaseAfterPoll,
  pollsForChange,
  stepLabel,
  type WorkerPhase,
} from "../lib/worker";
import { chooseWorkerLanguage, fetchWorkerView, submitWorkerAnswers } from "../lib/worker-api";
import { ListenButton } from "../components/worker/ListenButton";
import { Check } from "../components/Icons";

type Failure = { code: string; status: number };

function asFailure(cause: unknown): Failure {
  if (cause instanceof ApiError) return { code: cause.code, status: cause.status };
  return { code: "unknown", status: 0 };
}

function scrollTop(): void {
  if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "auto" });
}

export default function Worker() {
  const { token } = useParams<{ token: string }>();
  const [view, setView] = useState<WorkerViewDTO | null>(null);
  const [phase, setPhase] = useState<WorkerPhase>("brief");
  const [loading, setLoading] = useState(true);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [step, setStep] = useState(0);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [missing, setMissing] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(false);
  const [languageBusy, setLanguageBusy] = useState<string | null>(null);

  const strings = useMemo(() => workerStrings(view?.language?.code), [view?.language?.code]);
  const language = view?.language ?? null;
  const displayLanguage = language ?? FALLBACK_LANGUAGE;

  const load = useCallback(async () => {
    if (!token) {
      setFailure({ code: "missing_token", status: 0 });
      setLoading(false);
      return;
    }
    setLoading(true);
    setFailure(null);
    try {
      const next = await fetchWorkerView(token);
      setView(next);
      setPhase(initialPhase(next));
    } catch (cause) {
      setFailure(asFailure(cause));
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!view) return;
    document.title = `Readback · ${view.crew.name}`;
    return () => {
      document.title = "Readback — Your crew nodded. Did they understand?";
    };
  }, [view]);

  // Poll only while the server is still grading or a clarification may arrive.
  useEffect(() => {
    if (!token || !view || !pollsForChange(view)) return;
    let alive = true;
    const id = window.setInterval(() => {
      void fetchWorkerView(token)
        .then((next) => {
          if (!alive) return;
          setView(next);
          setPhase((current) => phaseAfterPoll(current, next));
        })
        .catch(() => {
          // Keep the current screen; the next tick retries.
        });
    }, 3000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [token, view]);

  // A new clarification round starts with a fresh stepper and empty boxes.
  const clarificationKey = view?.pendingClarification
    ? `${view.deliveryId}:${view.round}`
    : null;
  useEffect(() => {
    if (!clarificationKey) return;
    setStep(0);
    setDrafts({});
    setMissing(null);
    setSubmitError(false);
  }, [clarificationKey]);

  const pickLanguage = async (code: string) => {
    if (!token || languageBusy) return;
    setLanguageBusy(code);
    setFailure(null);
    try {
      const next = await chooseWorkerLanguage(token, code);
      setView(next);
      setPhase(initialPhase(next));
      scrollTop();
    } catch (cause) {
      setFailure(asFailure(cause));
    } finally {
      setLanguageBusy(null);
    }
  };

  const openQuestions = () => {
    setStep(0);
    setMissing(null);
    setSubmitError(false);
    setPhase("questions");
    scrollTop();
  };

  const submit = async () => {
    if (!token || !view || submitting) return;
    const points = answerablePoints(view);
    const empty = missingPoints(view, drafts);
    if (empty.length > 0) {
      const index = points.findIndex((point) => point.pointId === empty[0]?.pointId);
      setStep(Math.max(0, index));
      setMissing(empty[0]?.pointId ?? null);
      return;
    }
    setSubmitting(true);
    setSubmitError(false);
    try {
      const next = await submitWorkerAnswers(token, {
        round: answerRound(view),
        answers: points.map((point) => ({
          pointId: point.pointId,
          text: (drafts[point.pointId] ?? "").trim(),
        })),
      });
      setView(next);
      setDrafts({});
      setStep(0);
      setPhase(phaseAfterAnswer(next));
      scrollTop();
    } catch {
      setSubmitError(true);
      // The server stores answers before grading, so a refetch usually reveals
      // a "checking" state that can be retried without retyping anything.
      try {
        const next = await fetchWorkerView(token);
        setView(next);
        setPhase(phaseAfterAnswer(next));
      } catch {
        // Leave the question screen and its drafts in place.
      }
    } finally {
      setSubmitting(false);
    }
  };

  const retryGrading = async () => {
    if (!token || !view || submitting) return;
    const answers = view.points
      .filter((point) => (point.answerText ?? "").trim().length > 0)
      .map((point) => ({ pointId: point.pointId, text: (point.answerText ?? "").trim() }));
    if (answers.length === 0) {
      await load();
      return;
    }
    setSubmitting(true);
    setSubmitError(false);
    try {
      const next = await submitWorkerAnswers(token, { round: view.round, answers });
      setView(next);
      setPhase(phaseAfterAnswer(next));
    } catch {
      setSubmitError(true);
    } finally {
      setSubmitting(false);
    }
  };

  const body = () => {
    if (loading && !view) {
      return (
        <div className="wp-loading" aria-busy="true">
          <span className="wp-spin wp-spin--lg" aria-hidden />
          <p className="wp-kicker">READBACK</p>
        </div>
      );
    }

    if (!view) {
      return (
        <section className="wp-card wp-result">
          <span className="wp-result__glyph wp-result__glyph--err" aria-hidden>
            !
          </span>
          <h1>{strings.errorTitle}</h1>
          <p>{strings.errorBody}</p>
          {failure?.status === 404 ? (
            <p className="wp-mono-note">bad_worker_token</p>
          ) : null}
          <button type="button" className="wp-btn wp-btn--primary" onClick={() => void load()}>
            {strings.retry}
          </button>
        </section>
      );
    }

    if (!language && view.canChooseLanguage) {
      return (
        <section className="wp-card wp-pick">
          <h1>{strings.languageTitle}</h1>
          <p className="wp-pick__lead">{strings.languageBody}</p>
          {languageBusy ? (
            <p className="wp-pick__busy">
              <span className="wp-spin" aria-hidden />
              {strings.languagePreparing}
            </p>
          ) : null}
          {failure ? (
            <p className="wp-error" role="alert">
              {strings.errorBody}
            </p>
          ) : null}
          <div className="wp-langs">
            {LANGUAGES.map((item) => (
              <button
                key={item.code}
                type="button"
                className="wp-lang"
                onClick={() => void pickLanguage(item.code)}
                disabled={languageBusy !== null}
                lang={item.code}
                dir={item.dir}
              >
                <span className="wp-lang__native">{item.nativeName}</span>
                <span className="wp-lang__name" dir="ltr">
                  {item.name}
                </span>
                {languageBusy === item.code ? <span className="wp-spin" aria-hidden /> : null}
              </button>
            ))}
          </div>
        </section>
      );
    }

    if (phase === "done") {
      return (
        <section className="wp-result" aria-live="polite">
          <span className="wp-result__glyph wp-result__glyph--ok" aria-hidden>
            <Check width="38" height="38" />
          </span>
          <h1>{strings.allSet}</h1>
          <p>{strings.allSetBody}</p>
        </section>
      );
    }

    if (phase === "checking") {
      return (
        <section className="wp-result" aria-live="polite">
          <span className="wp-result__glyph wp-result__glyph--wait" aria-hidden>
            <span className="wp-spin wp-spin--lg" />
          </span>
          <h1>{strings.checking}</h1>
          <p>{strings.waitBody}</p>
          {submitError ? (
            <p className="wp-error" role="alert">
              {strings.errorBody}
            </p>
          ) : null}
          <button
            type="button"
            className="wp-btn wp-btn--quiet"
            onClick={() => void retryGrading()}
            disabled={submitting}
          >
            {strings.retry}
          </button>
        </section>
      );
    }

    if (phase === "waiting") {
      return (
        <section className="wp-result" aria-live="polite">
          <span className="wp-result__glyph wp-result__glyph--wait" aria-hidden>
            <span className="wp-dot" />
          </span>
          <h1>{strings.waitTitle}</h1>
          <p>{strings.waitBody}</p>
        </section>
      );
    }

    if (phase === "questions") {
      return renderQuestions();
    }

    return renderBrief();
  };

  const renderBrief = () => {
    if (!view) return null;
    return (
      <>
        <section className="wp-intro">
          <p className="wp-kicker">{fmt(strings.pointsCount, { n: view.points.length })}</p>
          <h1 className="wp-h1">
            {fmt(strings.briefingFrom, { name: view.crew.supervisor })}
          </h1>
          {view.recorded ? <p className="wp-recorded">{strings.recordedNote}</p> : null}
          {submitError ? (
            <p className="wp-error" role="alert">
              {strings.errorBody}
            </p>
          ) : null}
        </section>

        <ol className="wp-points">
          {view.points.map((point) => (
            <li key={point.pointId} className="wp-card wp-point">
              <div className="wp-point__head">
                <span className="wp-label mono">{point.label}</span>
                <ListenButton
                  text={point.textNative}
                  speech={displayLanguage.speech}
                  listenLabel={strings.listen}
                  stopLabel={strings.stop}
                />
              </div>
              <p className="wp-point__text" lang={displayLanguage.code} dir={displayLanguage.dir}>
                {point.textNative}
              </p>
            </li>
          ))}
        </ol>

        {!view.recorded ? (
          <button
            type="button"
            className="wp-btn wp-btn--primary wp-btn--block"
            onClick={openQuestions}
          >
            {strings.readCta}
          </button>
        ) : null}
      </>
    );
  };

  const renderQuestions = () => {
    if (!view) return null;
    const points = answerablePoints(view);
    if (points.length === 0) {
      return (
        <section className="wp-result">
          <span className="wp-result__glyph wp-result__glyph--wait" aria-hidden>
            <span className="wp-spin wp-spin--lg" />
          </span>
          <h1>{strings.checking}</h1>
          <p>{strings.waitBody}</p>
        </section>
      );
    }
    const index = Math.min(step, points.length - 1);
    const point = points[index] as WorkerPointDTO;
    const clarification =
      view.clarifications.find((item) => item.id === point.clarificationId) ?? null;
    const progress = ((index + 1) / points.length) * 100;

    const update = (value: string) => {
      setDrafts((current) => ({
        ...current,
        [point.pointId]: value.slice(0, LIMITS.answerMax),
      }));
      if (missing === point.pointId && value.trim().length > 0) setMissing(null);
    };

    return (
      <section className="wp-card wp-questioncard">
        <div className="wp-progress">
          <span className="wp-progress__count mono">{stepLabel(index, points.length)}</span>
          <span
            className="wp-progress__track"
            role="progressbar"
            aria-valuemin={1}
            aria-valuemax={points.length}
            aria-valuenow={index + 1}
          >
            <span style={{ width: `${progress}%` }} />
          </span>
        </div>

        <div className="wp-point__head">
          <span className="wp-label mono">{point.label}</span>
        </div>
        <p className="wp-instruction" lang={displayLanguage.code} dir={displayLanguage.dir}>
          {point.textNative}
        </p>

        {clarification ? (
          <div className="wp-note">
            <p className="wp-note__from">
              {fmt(strings.noteFrom, { name: view.crew.supervisor })}
            </p>
            <p className="wp-note__text" lang={displayLanguage.code} dir={displayLanguage.dir}>
              {clarification.clarificationNative}
            </p>
          </div>
        ) : null}

        <p className="wp-question" lang={displayLanguage.code} dir={displayLanguage.dir}>
          {point.questionNative}
        </p>
        <div className="wp-listenrow">
          <ListenButton
            text={`${point.textNative}. ${point.questionNative}`}
            speech={displayLanguage.speech}
            listenLabel={strings.listen}
            stopLabel={strings.stop}
          />
        </div>

        <label className="wp-field">
          <span className="wp-sr">{strings.answerPlaceholder}</span>
          <textarea
            className="wp-textarea"
            value={drafts[point.pointId] ?? ""}
            onChange={(event) => update(event.target.value)}
            placeholder={strings.answerPlaceholder}
            maxLength={LIMITS.answerMax}
            rows={5}
            dir="auto"
            autoComplete="off"
          />
        </label>
        <p className="wp-hint">{strings.answerHint}</p>
        {missing === point.pointId ? (
          <p className="wp-error" role="alert">
            {strings.answerRequired}
          </p>
        ) : null}
        {submitError ? (
          <p className="wp-error" role="alert">
            {strings.errorBody}
          </p>
        ) : null}

        <div className="wp-actions">
          {index > 0 ? (
            <button
              type="button"
              className="wp-btn wp-btn--quiet"
              onClick={() => {
                setStep(index - 1);
                setMissing(null);
                scrollTop();
              }}
            >
              {strings.back}
            </button>
          ) : (
            <span aria-hidden />
          )}
          {index < points.length - 1 ? (
            <button
              type="button"
              className="wp-btn wp-btn--primary"
              onClick={() => {
                if ((drafts[point.pointId] ?? "").trim().length === 0) {
                  setMissing(point.pointId);
                  return;
                }
                setStep(index + 1);
                setMissing(null);
                scrollTop();
              }}
            >
              {strings.next}
            </button>
          ) : (
            <button
              type="button"
              className="wp-btn wp-btn--primary"
              onClick={() => void submit()}
              disabled={submitting}
            >
              {strings.send}
            </button>
          )}
        </div>
      </section>
    );
  };

  return (
    <div className="wp-page" lang={displayLanguage.code} dir={displayLanguage.dir}>
      <span className="wp-stripe" aria-hidden />
      <div className="wp-wrap">
        <header className="wp-head" dir="ltr">
          <span className="wp-brand mono">
            READBACK <span className="wp-brand__tag">SHIFT READBACK</span>
          </span>
          {language ? (
            <span className="wp-langchip" lang={language.code}>
              {language.nativeName}
            </span>
          ) : (
            <span className="wp-langchip">Choose language</span>
          )}
        </header>

        {submitting && phase === "questions" ? (
          <section className="wp-result" aria-live="polite">
            <span className="wp-result__glyph wp-result__glyph--wait" aria-hidden>
              <span className="wp-spin wp-spin--lg" />
            </span>
            <h1>{strings.checking}</h1>
            <p>{strings.waitBody}</p>
          </section>
        ) : (
          body()
        )}

        <footer className="wp-foot">
          <span className="wp-brand mono">READBACK</span>
          <p>{strings.disclaimer}</p>
        </footer>

        <span className="wp-sr" aria-live="polite">
          {phase === "done"
            ? strings.allSet
            : phase === "checking"
              ? strings.checking
              : phase === "waiting"
                ? strings.waitTitle
                : ""}
        </span>
      </div>
    </div>
  );
}
