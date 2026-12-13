import { useCallback, useEffect, useState } from "react";
import { useParams } from "react-router-dom";

import type { InsightsDTO, LanguageInsightDTO, SuggestResponse } from "../../shared/api";
import { ApiError } from "../lib/api";
import { dateTime, pluralize } from "../lib/console";
import { fetchInsights, suggestPhrasing } from "../lib/console-api";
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
  if (cause instanceof ApiError) return { message: cause.message, hint: cause.hint };
  return { message: "Insights could not be loaded." };
}

function pct(rate: number): string {
  return `${Math.round(rate * 100)}%`;
}

function Sparkline({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(...values, 1);
  const width = 132;
  const height = 30;
  const step = values.length > 1 ? width / (values.length - 1) : width;
  const points = values
    .map((value, index) => {
      const x = index * step;
      const y = height - (value / max) * (height - 4) - 2;
      return `${x.toFixed(1)},${y.toFixed(1)}`;
    })
    .join(" ");
  const last = values.at(-1) ?? 0;

  return (
    <div className="spark">
      <svg
        className="spark__svg"
        viewBox={`0 0 ${width} ${height}`}
        role="img"
        aria-label={`${label}: ${values.join(", ")}`}
      >
        <line x1="0" y1={height - 2} x2={width} y2={height - 2} className="spark__base" />
        <polyline points={points} className="spark__line" />
        <circle cx={width} cy={height - (last / max) * (height - 4) - 2} r="2" className="spark__dot" />
      </svg>
      <span className="spark__caption mono">last {values.length} days</span>
    </div>
  );
}

type SuggestionState = {
  loading: boolean;
  error: string | null;
  response: SuggestResponse | null;
};

function LanguageCard({
  language,
  crewId,
  token,
}: {
  language: LanguageInsightDTO;
  crewId: string;
  token: string;
}) {
  const [state, setState] = useState<SuggestionState>({
    loading: false,
    error: null,
    response: null,
  });

  const suggest = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const response = await suggestPhrasing(crewId, language.languageCode, token);
      setState({ loading: false, error: null, response });
    } catch (cause) {
      const message = asMessage(cause);
      setState({
        loading: false,
        error: [message.message, message.hint].filter(Boolean).join(" "),
        response: null,
      });
    }
  }, [crewId, language.languageCode, token]);

  const topTerms = language.terms.slice(0, 5);

  return (
    <article className="insight-card">
      <header className="insight-card__head">
        <div>
          <h2>
            {language.languageName}
            <span className="insight-card__native" lang={language.languageCode}>
              {language.languageCode.toUpperCase()}
            </span>
          </h2>
          <p className="insight-card__sub">
            {pluralize(language.comprehension.total, "graded point")}
            {language.comprehension.total > 0
              ? ` · ${pct(language.comprehension.rate)} understood`
              : ""}
          </p>
        </div>
        <span
          className={`chip chip--${
            language.comprehension.rate >= 0.8
              ? "green"
              : language.comprehension.rate >= 0.5
                ? "amber"
                : "red"
          }`}
        >
          {pct(language.comprehension.rate)}
        </span>
      </header>

      <div className="insight-bars">
        <div className="insight-bar">
          <div className="insight-bar__top">
            <span className="mono-label">Understood</span>
            <span className="mono">
              {language.comprehension.understood} / {language.comprehension.total}
            </span>
          </div>
          <div className="insight-bar__track">
            <span
              className="insight-bar__fill insight-bar__fill--green"
              style={{ width: pct(language.comprehension.rate) }}
            />
          </div>
        </div>
        <div className="insight-bar">
          <div className="insight-bar__top">
            <span className="mono-label">Translation drift</span>
            <span className="mono">
              {language.drift.drifted} / {language.drift.total}
            </span>
          </div>
          <div className="insight-bar__track">
            <span
              className="insight-bar__fill insight-bar__fill--amber"
              style={{ width: pct(language.drift.rate) }}
            />
          </div>
        </div>
      </div>

      <div className="insight-card__trend">
        <div>
          <p className="mono-label">Points not understood</p>
          <p className="insight-card__trend-note">
            Daily failures across this crew and the sample history.
          </p>
        </div>
        <Sparkline values={language.trend} label={`${language.languageName} daily failures`} />
      </div>

      <div className="insight-terms">
        <p className="mono-label">Phrasing that fails</p>
        {topTerms.length === 0 ? (
          <p className="insight-empty">No failed point yet for this language.</p>
        ) : (
          <ul>
            {topTerms.map((term) => (
              <li key={term.term}>
                <span className="insight-terms__term">{term.term}</span>
                <span className="insight-terms__bar" aria-hidden>
                  <span style={{ width: pct(term.rate) }} />
                </span>
                <span className="insight-terms__count mono">
                  {term.failures}/{term.total}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {language.examples.length > 0 ? (
        <div className="insight-examples">
          <p className="mono-label">What workers said</p>
          <ul>
            {language.examples.slice(0, 2).map((example, index) => (
              <li key={`${index}-${example.slice(0, 12)}`}>“{example}”</li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="insight-card__suggest">
        <div className="insight-card__suggest-head">
          <button
            type="button"
            className="btn btn--ghost btn--small"
            onClick={() => void suggest()}
            disabled={state.loading}
          >
            {state.loading ? "Asking Claude…" : "Suggest clearer phrasing"}
          </button>
          {state.response ? (
            <span className="mono insight-card__cache">
              {state.response.cached ? "cached · 0 credits" : `${state.response.credits} credits`}
            </span>
          ) : null}
        </div>

        {state.error ? (
          <p className="insight-card__error" role="alert">
            {state.error}
          </p>
        ) : null}

        {state.response?.suggestions.length === 0 ? (
          <p className="insight-empty">No suggestion came back. Try again.</p>
        ) : null}

        {state.response?.suggestions.map((suggestion) => (
          <div key={suggestion.term} className="suggestion">
            <p className="suggestion__term mono">{suggestion.term}</p>
            <p className="suggestion__why">{suggestion.whyItFails}</p>
            <p className="suggestion__better">
              <span className="mono-label">English</span> {suggestion.betterEnglish}
            </p>
            <p className="suggestion__better" lang={language.languageCode}>
              <span className="mono-label">Native</span> {suggestion.betterNative}
            </p>
          </div>
        ))}
      </div>
    </article>
  );
}

export default function Insights() {
  const { crewId } = useParams<{ crewId: string }>();
  const token = crewId ? loadCrewToken(crewId) : null;
  const [insights, setInsights] = useState<InsightsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ message: string; hint?: string } | null>(null);

  useEffect(() => {
    if (!crewId || !token) return;
    let alive = true;
    setLoading(true);
    void fetchInsights(crewId, token)
      .then((next) => {
        if (!alive) return;
        setInsights(next);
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
  if (loading && !insights) return <PageLoading label="Aggregating comprehension history…" />;
  if (error && !insights) return <PageError message={error.message} hint={error.hint} crewId={crewId} />;
  if (!insights) return null;

  return (
    <div className="console-shell">
      <ConsoleHeader
        crewId={crewId}
        crewName={insights.crew.name}
        subline={`${insights.crew.supervisor} · insights`}
        active="insights"
      />

      <main className="console-main subpage">
        <PageHero
          eyebrow="Insights"
          title="Phrasing that fails"
          lead={
            <>
              The words that precede a misunderstanding, language by language. This view unions
              your session with {insights.includesSampleHistory ? insights.sampleCrewName : "no sample history"}:
              {" "}
              {insights.includesSampleHistory
                ? "30 days of synthetic sample history plus your live crew. The sample data is labeled; nothing here claims to be produced live by this crew."
                : "live crew data only."}
            </>
          }
          meta={
            <>
              <span className="chip">{pluralize(insights.totals.results, "graded result")}</span>
              <span className="chip">{pct(insights.totals.rate)} understood overall</span>
              <span className="chip">{pluralize(insights.languages.length, "language")}</span>
              <span className="mono">Generated {dateTime(insights.generatedAt)}</span>
            </>
          }
        />

        <div className="console-note console-note--amber">
          <Shield width="15" height="15" aria-hidden />
          <p>
            <strong>Includes sample history.</strong> {insights.sampleCrewName} is a read-only
            synthetic crew seeded at install. Your live results are included too, and never mixed
            into the sample crew&apos;s ledger.
          </p>
        </div>

        <div className="insight-grid">
          {insights.languages.map((language) => (
            <LanguageCard
              key={language.languageCode}
              language={language}
              crewId={crewId}
              token={token}
            />
          ))}
        </div>

        {insights.languages.length === 0 ? (
          <div className="console-card">
            <p className="insight-empty insight-empty--page">
              No graded answers yet. Send a briefing and run the crew to build this view.
            </p>
          </div>
        ) : null}

        <ConsoleFooter crewId={crewId} />
      </main>
    </div>
  );
}
