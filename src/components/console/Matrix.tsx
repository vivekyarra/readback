import type { BriefStateDTO, TranslationDTO } from "../../../shared/api";
import { driftBadge, verdictMeta } from "../../lib/console";

export type CellSelection = { label: string; languageCode: string } | null;

type MatrixProps = {
  state: BriefStateDTO;
  selected: CellSelection;
  onSelect: (selection: CellSelection) => void;
};

type Cell = {
  current: TranslationDTO | null;
  tries: number;
};

function buildCells(state: BriefStateDTO): Map<string, Cell> {
  const cells = new Map<string, Cell>();
  for (const translation of state.translations) {
    const key = `${translation.languageCode}:${translation.label}`;
    const existing = cells.get(key) ?? { current: null, tries: 0 };
    existing.tries = Math.max(existing.tries, translation.attempt);
    if (translation.isCurrent) existing.current = translation;
    cells.set(key, existing);
  }
  return cells;
}

export function Matrix({ state, selected, onSelect }: MatrixProps) {
  const cells = buildCells(state);
  const languages = state.languages;
  const points = state.points;

  const selectedPoint = selected ? points.find((point) => point.label === selected.label) : null;
  const selectedLanguage = selected
    ? languages.find((language) => language.code === selected.languageCode)
    : null;
  const selectedCell = selected
    ? cells.get(`${selected.languageCode}:${selected.label}`)?.current ?? null
    : null;
  const selectedDrift = selectedCell?.driftVerdict ?? null;
  const isDrifted = selectedDrift !== null && selectedDrift !== "match";

  if (points.length === 0) {
    return (
      <section className="console-card matrix" aria-labelledby="matrix-title">
        <div className="console-card__head">
          <div>
            <p className="mono-label">Points × languages</p>
            <h2 id="matrix-title" className="console-card__title">
              One instruction becomes independent points
            </h2>
          </div>
        </div>
        <div className="matrix__empty">
          <p>Split the briefing to see each point and every translation here.</p>
        </div>
      </section>
    );
  }

  return (
    <section className="console-card matrix" aria-labelledby="matrix-title">
      <div className="console-card__head">
        <div>
          <p className="mono-label">Points × languages</p>
          <h2 id="matrix-title" className="console-card__title">
            Every point, in every language on this crew
          </h2>
        </div>
        <span className="chip">{points.length} points</span>
      </div>

      <div className="matrix__scroll">
        <table className="matrix__table">
          <thead>
            <tr>
              <th scope="col" className="matrix__corner">
                Point
              </th>
              {languages.map((language) => (
                <th key={language.code} scope="col" dir={language.dir}>
                  <span className="matrix__lang">{language.name}</span>
                  <span className="matrix__lang-native" lang={language.code}>
                    {language.nativeName}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {points.map((point) => (
              <tr key={point.id}>
                <th scope="row" className="matrix__point">
                  <span className="matrix__label mono">{point.label}</span>
                  <span className="matrix__text">{point.text}</span>
                  {point.critical ? <span className="matrix__critical">Critical</span> : null}
                </th>
                {languages.map((language) => {
                  const cell = cells.get(`${language.code}:${point.label}`);
                  const translation = cell?.current ?? null;
                  const badge = translation
                    ? driftBadge({
                        attempt: translation.attempt,
                        retried: (cell?.tries ?? 1) > 1,
                        driftVerdict: translation.driftVerdict,
                        isCurrent: translation.isCurrent,
                      })
                    : { glyph: "·", label: "Waiting", tone: "slate" as const };
                  const isSelected =
                    selected?.label === point.label && selected.languageCode === language.code;
                  return (
                    <td key={language.code}>
                      <button
                        type="button"
                        className={`matrix__cell${isSelected ? " is-selected" : ""}`}
                        onClick={() =>
                          onSelect(
                            isSelected ? null : { label: point.label, languageCode: language.code },
                          )
                        }
                        aria-label={`${point.label}, ${language.name}: ${
                          translation ? translation.textNative : "not translated yet"
                        } (${badge.label})`}
                      >
                        <span className="matrix__cell-text" lang={language.code} dir={language.dir}>
                          {translation ? translation.textNative : "—"}
                        </span>
                        <span className={`matrix__badge tone-${badge.tone}`}>
                          <span aria-hidden>{badge.glyph}</span>
                          {badge.label}
                        </span>
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selectedPoint && selectedLanguage ? (
        <div className="cell-detail" aria-live="polite">
          <div className="cell-detail__head">
            <span className="mono-label">
              {selectedPoint.label} · {selectedLanguage.name}
            </span>
            <button
              type="button"
              className="btn btn--quiet btn--small"
              onClick={() => onSelect(null)}
            >
              Close
            </button>
          </div>
          <div className="cell-detail__grid">
            <div>
              <p className="mono-label">Original</p>
              <p className="cell-detail__original">{selectedPoint.text}</p>
              <p className="cell-detail__question">{selectedPoint.checkQuestion}</p>
            </div>
            <div dir={selectedLanguage.dir}>
              <p className="mono-label">Translation</p>
              {selectedCell ? (
                <>
                  <p className="cell-detail__native" lang={selectedLanguage.code}>
                    {selectedCell.textNative}
                  </p>
                  <p className="cell-detail__question" lang={selectedLanguage.code}>
                    {selectedCell.questionNative}
                  </p>
                </>
              ) : (
                <p className="cell-detail__missing">Not translated yet.</p>
              )}
            </div>
            <div dir={selectedLanguage.dir}>
              <p className="mono-label">Blind back-translation</p>
              {selectedCell?.textBack ? (
                <>
                  <p className="cell-detail__native" lang="en">
                    {selectedCell.textBack}
                  </p>
                  <p className="cell-detail__question" lang="en">
                    {selectedCell.questionBack ?? ""}
                  </p>
                  <p className="cell-detail__note">
                    {selectedCell.driftNote ||
                      (selectedCell.driftVerdict === "match"
                        ? "GPT found the meaning intact."
                        : "No drift note was stored.")}
                  </p>
                </>
              ) : (
                <p className="cell-detail__missing">Verify the translation to see the blind copy.</p>
              )}
            </div>
          </div>
          {isDrifted ? (
            <p className={`cell-detail__verdict tone-${verdictMeta("unclear").tone}`}>
              Drift verdict: <strong>{selectedCell?.driftVerdict?.replaceAll("_", " ")}</strong>
              {(selectedCell?.attempt ?? 0) > 1 ? " · replaced by the retry shown above" : ""}
            </p>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
