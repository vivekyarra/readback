import type { LanguageStateDTO } from "../../../shared/api";
import { ArrowRight, Lock, Shield } from "../Icons";

type ComposerProps = {
  text: string;
  onChange: (value: string) => void;
  disabled: boolean;
  busy: boolean;
  max: number;
  languages: LanguageStateDTO[];
  recorded: boolean;
  canRun: boolean;
  onRun: () => void;
  onNewBriefing: () => void;
  error: { message: string; hint?: string } | null;
};

const SEED_LANGUAGES = ["es", "tl", "ne", "vi"] as const;

export function Composer({
  text,
  onChange,
  disabled,
  busy,
  max,
  languages,
  recorded,
  canRun,
  onRun,
  onNewBriefing,
  error,
}: ComposerProps) {
  const count = text.length;
  const over = count > max;
  const shown = languages.length > 0 ? languages : null;

  return (
    <section className="console-card composer" aria-labelledby="composer-title">
      <div className="console-card__head">
        <div>
          <p className="mono-label">Briefing composer</p>
          <h2 id="composer-title" className="console-card__title">
            {recorded ? "Recorded briefing" : "What must the shift know?"}
          </h2>
        </div>
        {recorded ? (
          <span className="chip chip--amber">
            <Lock width="10" height="10" />
            Read-only
          </span>
        ) : null}
      </div>

      <label className="sr-only" htmlFor="brief-text">
        Shift instruction
      </label>
      <textarea
        id="brief-text"
        className="composer__input"
        value={text}
        onChange={(event) => onChange(event.target.value)}
        maxLength={max + 120}
        rows={7}
        spellCheck
        disabled={disabled || recorded}
        placeholder="Write the instruction your crew must follow before the shift."
      />

      <div className="composer__meta">
        <span className={`composer__count${over ? " is-over" : ""}`}>
          {count} / {max}
        </span>
        <span className="composer__hint">Plain words. One instruction. Any shift.</span>
      </div>

      <div className="composer__langs">
        <span className="mono-label">Crew languages</span>
        <div className="cluster">
          {shown
            ? shown.map((language) => (
                <span key={language.code} className="chip">
                  {language.nativeName}
                  <span className="composer__code">{language.code.toUpperCase()}</span>
                </span>
              ))
            : SEED_LANGUAGES.map((code) => (
                <span key={code} className="chip">
                  {code.toUpperCase()}
                </span>
              ))}
          <span className="chip chip--amber">You · chooses on open</span>
        </div>
      </div>

      {error ? (
        <div className="console-alert console-alert--red" role="alert">
          <Shield width="16" height="16" aria-hidden />
          <div>
            <strong>{error.message}</strong>
            {error.hint ? <p>{error.hint}</p> : null}
          </div>
        </div>
      ) : null}

      <div className="composer__actions">
        {recorded ? (
          <button className="btn btn--primary btn--block" onClick={onNewBriefing}>
            Write a live briefing
            <ArrowRight width="16" height="16" />
          </button>
        ) : (
          <button
            className="btn btn--primary btn--block"
            onClick={onRun}
            disabled={busy || !canRun || over}
          >
            {busy ? "Running the loop…" : "Check & send"}
            {!busy ? <ArrowRight className="btn__arrow" width="16" height="16" /> : null}
          </button>
        )}
        {disabled && !recorded ? (
          <button className="btn btn--ghost btn--block" onClick={onNewBriefing}>
            New briefing
          </button>
        ) : null}
      </div>

      <p className="composer__legal">
        Readback supports, and does not replace, qualified safety training and interpreters.
      </p>
    </section>
  );
}
