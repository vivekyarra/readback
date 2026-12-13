import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";

import { Brand } from "../components/Brand";
import {
  ArrowDown,
  ArrowRight,
  Check,
  Database,
  Gateway,
  Github,
  Lock,
  Route,
  Shield,
} from "../components/Icons";
import { ApiError, createCrew } from "../lib/api";
import { saveCrewToken } from "../lib/tokens";

const BLS_LINK =
  "https://www.bls.gov/charts/census-of-fatal-occupational-injuries/fatal-work-injuries-to-hispanic-or-latino-workers.htm";
const NSC_LINK =
  "https://injuryfacts.nsc.org/work/industry-incidence-rates/work-injuries-and-illnesses-by-race-or-ethnic-origin/";

const LEDGER_ROWS = [
  { name: "Ramón", cells: ["no", "ok", "ok", "ok"] },
  { name: "Maricel", cells: ["ok", "ok", "ok", "ok"] },
  { name: "Arjun", cells: ["ok", "ok", "q", "ok"] },
  { name: "Minh", cells: ["ok", "ok", "ok", "ok"] },
  { name: "You", cells: ["wait", "wait", "wait", "wait"] },
] as const;

const CELL: Record<string, { glyph: string; label: string }> = {
  ok: { glyph: "✓", label: "understood" },
  no: { glyph: "✗", label: "misunderstood" },
  q: { glyph: "?", label: "unclear" },
  wait: { glyph: "·", label: "waiting" },
};

export default function Landing() {
  const navigate = useNavigate();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function startBriefing() {
    if (loading) return;
    setLoading(true);
    setError(null);
    try {
      const { crewId, crewToken, briefId } = await createCrew();
      saveCrewToken(crewId, crewToken);
      navigate(`/c/${crewId}?brief=${briefId}`);
    } catch (cause) {
      const message =
        cause instanceof ApiError
          ? cause.message
          : "Something went wrong while opening the demo crew.";
      setError(message);
      setLoading(false);
    }
  }

  return (
    <>
      <a className="skip-link" href="#main">
        Skip to content
      </a>

      <header className="site-header">
        <div className="container nav">
          <Brand />
          <nav className="nav__links" aria-label="Sections">
            <a href="#how">How it works</a>
            <a href="#failures">What it catches</a>
            <a href="#proof">The ledger</a>
            <a href="#built-on-netlify">Built on Netlify</a>
          </nav>
          <div className="nav__actions">
            <span className="nav__status">
              <span className="dot dot--live" aria-hidden />
              Netlify Unwrapped · W2
            </span>
            <button
              className="btn btn--primary btn--small"
              onClick={startBriefing}
              disabled={loading}
            >
              {loading ? "Opening…" : "Run a briefing"}
            </button>
          </div>
        </div>
      </header>

      <main id="main">
        <section className="hero">
          <div className="container hero__grid">
            <div className="hero__copy">
              <p className="eyebrow">Shift comprehension, proven</p>
              <h1 className="display">
                Your crew nodded.
                <br />
                Did they <em>understand?</em>
              </h1>
              <p className="hero__sub">
                Readback sends a shift briefing in every worker&apos;s language, double-checks the
                translation with a second AI, and has each worker explain it back — so you find the
                misunderstanding before the shift, not after the incident.
              </p>
              <div className="hero__actions">
                <button
                  className="btn btn--primary btn--lg"
                  onClick={startBriefing}
                  disabled={loading}
                >
                  {loading ? "Opening the console…" : "Run a shift briefing — 60 seconds"}
                  {!loading ? <ArrowRight className="btn__arrow" width="17" height="17" /> : null}
                </button>
                <a className="btn btn--ghost" href="#how">
                  See the loop
                  <ArrowDown width="15" height="15" />
                </a>
              </div>
              <p className="hero__trust">
                <span>No login</span>
                <span className="sep" aria-hidden />
                <span>5 workers</span>
                <span className="sep" aria-hidden />
                <span>4 languages</span>
                <span className="sep" aria-hidden />
                <span>About 60 seconds</span>
              </p>
              {error ? (
                <div className="hero__error" role="alert">
                  <Shield width="16" height="16" aria-hidden />
                  <span>
                    {error} You can also run the app locally with{" "}
                    <code className="mono">npm run dev</code>.
                  </span>
                </div>
              ) : null}
            </div>

            <div className="instrument-wrap">
              <div className="float-tag">2 invisible failures caught</div>
              <article className="instrument" aria-label="Example of the readback loop">
                <div className="instrument__bar">
                  <div className="instrument__bar-left">
                    <span className="dot dot--live" aria-hidden />
                    <span className="mono-label">Readback loop · Dock 3 · 06:00</span>
                  </div>
                  <span className="chip chip--amber">Live example</span>
                </div>

                <div className="instrument__body">
                  <div className="instr-block">
                    <span className="mono-label">Shift instruction</span>
                    <p>
                      Aisle 4 is closed all shift — a racking beam is damaged. Use route B along the
                      dock wall. Anyone handling the blue solvent drums wears nitrile gloves and
                      goggles.
                    </p>
                  </div>

                  <div className="strip">
                    <div className="strip__side">
                      <strong>ES</strong>
                      P1
                    </div>
                    <div className="strip__main">
                      <div className="strip__meta">
                        <span className="mono-label">Claude · translated</span>
                        <span className="chip chip--blue">Verified</span>
                      </div>
                      <p className="strip__text native" lang="es">
                        El pasillo 4 está cerrado durante todo el turno.
                      </p>
                    </div>
                  </div>

                  <div className="strip strip--drift">
                    <div className="strip__side">
                      <strong>TL</strong>
                      P3
                    </div>
                    <div className="strip__main">
                      <div className="strip__meta">
                        <span className="mono-label">Gemini · blind back-translation</span>
                        <span className="chip chip--amber">Drift caught</span>
                      </div>
                      <p className="strip__text">
                        “Wear <b>gloves</b> and goggles when handling the blue drum.”
                      </p>
                      <p className="strip__note">
                        <b>“nitrile” disappeared.</b> Re-translated and re-verified before send.
                      </p>
                    </div>
                  </div>

                  <div className="strip strip--fail">
                    <div className="strip__side">
                      <strong>ES</strong>
                      P1
                    </div>
                    <div className="strip__main">
                      <div className="strip__meta">
                        <span className="mono-label">Ramón · readback</span>
                        <span className="chip chip--red">Not understood</span>
                      </div>
                      <p className="strip__text native" lang="es">
                        Voy al pasillo 4 porque está más cerca y saco el palé rápido.
                      </p>
                      <p className="strip__note is-red">
                        <b>Thinks aisle 4 is the nearest aisle</b> — not closed. A nod would have
                        missed it.
                      </p>
                    </div>
                  </div>

                  <div className="strip strip--pass">
                    <div className="strip__side">
                      <strong>ES</strong>
                      P1
                    </div>
                    <div className="strip__main">
                      <div className="strip__meta">
                        <span className="mono-label">Ramón · readback after clarification</span>
                        <span className="chip chip--green">Understood</span>
                      </div>
                      <p className="strip__text native" lang="es">
                        No entro al pasillo 4, está cerrado toda la noche. Le aviso a Sam.
                      </p>
                      <p className="strip__note is-green">
                        <b>Correct action, in his own words.</b> Both graders agree.
                      </p>
                    </div>
                  </div>
                </div>

                <div className="instrument__foot">
                  <span className="mono-label">Clarified 06:04 · re-checked 06:06</span>
                  <span className="instrument__seal">
                    <Check width="12" height="12" />
                    Ledger sealed
                  </span>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section className="stats" aria-label="The problem in numbers">
          <div className="container stats__grid">
            <div className="stat">
              <p className="stat__value">
                1,229<span>.</span>
              </p>
              <p className="stat__label">
                Hispanic or Latino workers died from work injuries in the US in 2024. 68.5% were
                foreign-born.
              </p>
              <a className="stat__cite" href={BLS_LINK} target="_blank" rel="noreferrer">
                US Bureau of Labor Statistics ↗
              </a>
            </div>
            <div className="stat">
              <p className="stat__value">
                8<span> yrs</span>
              </p>
              <p className="stat__label">
                in a row with the highest fatal-injury rate of any group. Delivery was never the
                hard part.
              </p>
              <a className="stat__cite" href={NSC_LINK} target="_blank" rel="noreferrer">
                National Safety Council ↗
              </a>
            </div>
            <div className="stat">
              <p className="stat__value">
                2<span> checks</span>
              </p>
              <p className="stat__label">
                A point counts as understood only when GPT and Gemini independently agree. Anything
                else stays open.
              </p>
              <span className="stat__cite">Conservative by design</span>
            </div>
          </div>
        </section>

        <section className="section" id="how">
          <div className="container">
            <div className="section__head">
              <p className="eyebrow">The readback loop</p>
              <h2>Pilots read back every instruction. Workplaces never adopted the habit.</h2>
              <p className="lead">
                A readback is not “do you understand?”. It is the worker repeating the instruction
                in their own words, while someone checks the meaning. Readback runs that loop on a
                phone, in every language, in under a minute.
              </p>
            </div>

            <div className="steps">
              <article className="step">
                <div className="step__top">
                  <span className="step__num">01</span>
                  <span className="step__tag">Split · Translate · Verify</span>
                </div>
                <h3>Translate it. Then verify it blind.</h3>
                <p>
                  Claude splits the brief into independent points and translates each one. Gemini
                  back-translates the result without seeing the original. GPT compares the two. If a
                  critical term drifted, the worker never sees it.
                </p>
                <p className="step__foot">
                  <span className="dot" aria-hidden />
                  A different provider checks the translator
                </p>
              </article>

              <article className="step">
                <div className="step__top">
                  <span className="step__num">02</span>
                  <span className="step__tag">Explain it back</span>
                </div>
                <h3>Ask for a scenario, not a signature.</h3>
                <p>
                  Every point gets a realistic question. “A pallet you need is in aisle 4 — what do
                  you do?” The worker answers in their own words, in their language, on their phone.
                </p>
                <p className="step__foot">
                  <span className="dot" aria-hidden />
                  Never yes/no · never a copy of the instruction
                </p>
              </article>

              <article className="step">
                <div className="step__top">
                  <span className="step__num">03</span>
                  <span className="step__tag">Hearback · Ledger</span>
                </div>
                <h3>Two graders. One proof record.</h3>
                <p>
                  GPT and Gemini grade the answer independently. A point is cleared only when both
                  agree. The evidence quote, both verdicts, the clarification and the final result
                  go into an append-only ledger.
                </p>
                <p className="step__foot">
                  <span className="dot" aria-hidden />
                  Understood, misunderstood, or honestly unclear
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="section section--tight" id="failures">
          <div className="container">
            <div className="section__head">
              <p className="eyebrow">Two failures nobody sees</p>
              <h2>The dangerous part is what looks fine.</h2>
              <p className="lead">
                Translation apps confirm delivery. Sign-off sheets confirm a thumb touched a screen.
                Neither one tells you what a worker will actually do at 06:00.
              </p>
            </div>

            <div className="failures">
              <article className="failure">
                <div className="failure__head">
                  <p className="mono-label">Failure 01 · meaning drift</p>
                  <h3>The word that disappeared in translation.</h3>
                  <p>
                    A machine translation can drop “nitrile” and leave “gloves”. It reads perfectly.
                    It is not the same instruction.
                  </p>
                </div>
                <div className="transcript">
                  <div className="tline">
                    <span className="tline__who">Original</span>
                    <span className="tline__text">
                      Wear <em>nitrile gloves</em> and goggles when handling blue solvent drums.
                    </span>
                  </div>
                  <div className="tline tline--flag">
                    <span className="tline__who">Tagalog</span>
                    <span className="tline__text">
                      Magsuot ng <em>guwantes</em> at goggles…
                      <small>Back-translated: “wear gloves and goggles” — “nitrile” is gone.</small>
                    </span>
                  </div>
                  <div className="tline">
                    <span className="tline__who">Recovered</span>
                    <span className="tline__text">
                      Magsuot ng <em>guwantes na nitrile</em> at goggles…
                      <small>Re-translated with the missing term, then re-verified.</small>
                    </span>
                  </div>
                </div>
              </article>

              <article className="failure failure--red">
                <div className="failure__head">
                  <p className="mono-label">Failure 02 · the polite nod</p>
                  <h3>“Yes, boss” is not a comprehension check.</h3>
                  <p>
                    Nodding is often respect, not understanding. The supervisor finds out what was
                    missed when someone walks under the damaged beam.
                  </p>
                </div>
                <div className="transcript">
                  <div className="tline">
                    <span className="tline__who">Question</span>
                    <span className="tline__text">
                      A pallet you need is in aisle 4. What do you do?
                    </span>
                  </div>
                  <div className="tline tline--bad">
                    <span className="tline__who">Ramón</span>
                    <span className="tline__text">
                      Voy al pasillo 4 porque está más cerca…
                      <small>He heard “closed” as “close” — the nearest aisle.</small>
                    </span>
                  </div>
                  <div className="tline">
                    <span className="tline__who">Clarified</span>
                    <span className="tline__text">
                      No entro. Está cerrado toda la noche. Le aviso a Sam.
                      <small>One targeted clarification. Re-answered. Cleared.</small>
                    </span>
                  </div>
                </div>
              </article>
            </div>
          </div>
        </section>

        <section className="section" id="proof">
          <div className="container proof">
            <div className="proof__copy">
              <p className="eyebrow">Proof, per point</p>
              <h2>A sign-off sheet proves someone touched the screen.</h2>
              <p>
                Readback proves what each worker understood, in which language, at what time — and
                what you did about the gap. The record is append-only and hash-chained, so it can
                survive an audit, an incident review, or an insurance claim.
              </p>
              <ul className="proof__list">
                <li className="proof__item">
                  <Check width="16" height="16" />
                  <span>Every translation attempt, including the one that drifted.</span>
                </li>
                <li className="proof__item">
                  <Check width="16" height="16" />
                  <span>Both graders&apos; verdicts, evidence quotes and confidence.</span>
                </li>
                <li className="proof__item">
                  <Check width="16" height="16" />
                  <span>Targeted clarifications and the re-check that followed.</span>
                </li>
                <li className="proof__item">
                  <Lock width="16" height="16" />
                  <span>A hash-chained ledger with a one-click integrity check.</span>
                </li>
              </ul>
            </div>

            <div className="ledger-card">
              <div className="ledger-card__bar">
                <span className="mono-label">Crew board · latest verdict per point</span>
                <span className="chip chip--green">
                  <span className="dot" aria-hidden />
                  Live
                </span>
              </div>
              <div className="ledger-grid" role="table" aria-label="Worker by point verdict matrix">
                <div className="lrow lrow--head" role="row">
                  <span role="columnheader">Worker</span>
                  <span role="columnheader">P1</span>
                  <span role="columnheader">P2</span>
                  <span role="columnheader">P3</span>
                  <span role="columnheader">P4</span>
                </div>
                {LEDGER_ROWS.map((row) => (
                  <div className="lrow" role="row" key={row.name}>
                    <span className="lname" role="rowheader">
                      {row.name}
                    </span>
                    {row.cells.map((cell, index) => {
                      const meta = CELL[cell] ?? CELL.wait;
                      return (
                        <span
                          key={index}
                          role="cell"
                          className={`lcell lcell--${cell}`}
                          aria-label={`${row.name} point ${index + 1}: ${meta?.label ?? "waiting"}`}
                        >
                          {meta?.glyph}
                        </span>
                      );
                    })}
                  </div>
                ))}
              </div>
              <div className="event-line">
                <p className="ev ev--amber">
                  <time>06:02:11</time>
                  <span>
                    <b>AI · drift_detected</b> Tagalog P3 lost “nitrile” → retried
                  </span>
                </p>
                <p className="ev ev--red">
                  <time>06:04:38</time>
                  <span>
                    <b>AI · graded</b> Ramón P1 misunderstood · both graders
                  </span>
                </p>
                <p className="ev">
                  <time>06:04:51</time>
                  <span>
                    <b>SUP · clarification_sent</b> Spanish · Ramón P1
                  </span>
                </p>
                <p className="ev ev--green">
                  <time>06:06:02</time>
                  <span>
                    <b>AI · worker_cleared</b> Ramón · all 4 points understood
                  </span>
                </p>
              </div>
              <div className="ledger-card__foot">
                <span className="seal">
                  <Shield width="12" height="12" />
                  Ledger seal 9f3a…c21e · verified
                </span>
                <span className="mono-label">4 of 5 cleared · 1 waiting</span>
              </div>
            </div>
          </div>
        </section>

        <section className="section" id="built-on-netlify">
          <div className="container">
            <div className="section__head">
              <p className="eyebrow">Built on Netlify</p>
              <h2>Three providers, zero keys. One database that remembers everything.</h2>
            </div>

            <div className="netlify-grid">
              <article className="ncard">
                <div className="ncard__icon">
                  <Gateway width="20" height="20" />
                </div>
                <h3>Netlify AI Gateway runs the loop</h3>
                <p>
                  Claude splits and translates. Gemini back-translates blind. GPT compares the
                  meanings, then grades alongside Gemini. The disagreement between providers is the
                  safety feature — and there is not a single provider key in the app.
                </p>
                <div className="provider-row">
                  <span className="chip chip--amber">Claude · split + translate</span>
                  <span className="chip chip--blue">Gemini · blind back-translate</span>
                  <span className="chip chip--green">GPT · compare + grade</span>
                  <span className="chip chip--violet">Gemini · grade</span>
                </div>
                <p className="ncard__break">
                  <strong>Remove the gateway</strong> → no split, no translation, no blind
                  verification, no hearback. The loop goes silent.
                </p>
              </article>

              <article className="ncard">
                <div className="ncard__icon">
                  <Database width="20" height="20" />
                </div>
                <h3>Netlify Database is the proof</h3>
                <p>
                  Every crew, worker link, translation attempt, answer, both verdicts and
                  clarification lives in Postgres. SQL views turn the ledger into “phrasing that
                  fails,” by language and by term.
                </p>
                <div className="provider-row">
                  <span className="chip">crews · workers · briefs</span>
                  <span className="chip">translations · verdicts</span>
                  <span className="chip">events · hash chain</span>
                  <span className="chip">insight views</span>
                </div>
                <p className="ncard__break">
                  <strong>Remove the database</strong> → no worker links, no ledger, no history, no
                  proof. Nothing to show after the shift.
                </p>
              </article>
            </div>
          </div>
        </section>

        <section className="cta-band">
          <div className="container cta-band__inner">
            <div>
              <p className="eyebrow">Try the whole loop</p>
              <h2>Run a real briefing. Catch a real misunderstanding.</h2>
              <p>
                You get a fresh crew of five, a warehouse brief, and a worker link you can open on
                your phone. No account. No setup. The ledger writes itself.
              </p>
            </div>
            <div className="cta-band__actions">
              <button
                className="btn btn--primary btn--lg btn--block"
                onClick={startBriefing}
                disabled={loading}
              >
                {loading ? "Opening…" : "Run a shift briefing"}
                {!loading ? <ArrowRight className="btn__arrow" width="17" height="17" /> : null}
              </button>
              <a
                className="btn btn--ghost btn--block"
                href="https://github.com/vivekyarra/readback/blob/main/JUDGES.md"
                target="_blank"
                rel="noreferrer"
              >
                Read the 60-second tour
              </a>
              <span className="cta-band__meta">No login · About 60 seconds · Real ledger</span>
            </div>
          </div>
        </section>
      </main>

      <footer className="site-footer">
        <div className="container">
          <div className="footer__grid">
            <div className="footer__brand">
              <Brand />
              <p>
                Readback supports — does not replace — qualified safety training and interpreters.
                Simulated workers, recorded runs and synthetic history are labeled wherever they
                appear.
              </p>
            </div>
            <div className="footer__col">
              <h4>Product</h4>
              <a href="#how">How it works</a>
              <a href="#failures">What it catches</a>
              <a href="#proof">The ledger</a>
              <Link to="/">Run a briefing</Link>
            </div>
            <div className="footer__col">
              <h4>Project</h4>
              <a
                href="https://github.com/vivekyarra/readback"
                target="_blank"
                rel="noreferrer"
              >
                <Github width="12" height="12" style={{ display: "inline", marginRight: 6 }} />
                GitHub
              </a>
              <a
                href="https://github.com/vivekyarra/readback/blob/main/JUDGES.md"
                target="_blank"
                rel="noreferrer"
              >
                Judge&apos;s tour
              </a>
              <a
                href="https://github.com/vivekyarra/readback/blob/main/docs/SPEC.md"
                target="_blank"
                rel="noreferrer"
              >
                Build spec
              </a>
              <a href="#built-on-netlify">Netlify primitives</a>
            </div>
          </div>

          <div className="footer__bottom">
            <span>
              © 2026 Readback · MIT · Built for Netlify Unwrapped 2026 · Week 2 · Work tools
            </span>
            <span>
              <Route width="11" height="11" style={{ display: "inline", marginRight: 5 }} />
              Translate · verify · explain back · <span className="hash">prove</span>
            </span>
          </div>
        </div>
      </footer>
    </>
  );
}
