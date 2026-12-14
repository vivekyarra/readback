# Readback

**Your crew nodded. Did they understand?**

Readback is the aviation readback loop for shift briefings. A supervisor writes one instruction; Readback translates it into every worker's language, checks the translation with a *different* AI that never sees the original, and then has each worker explain it back in their own words. A point only counts as understood when two independent AI providers agree. The supervisor finds the misunderstanding **before** the shift, not after the incident.

**Try it (no login, about 60 seconds): https://readback-crew.netlify.app**

Built for **Netlify Unwrapped 2026 · Week 2 · Work tools** on **Netlify AI Gateway** and **Netlify Database**. Judges: see the [60-second tour](JUDGES.md).

![Readback console after a live briefing](docs/screenshots/02-console.png)

---

## The problem

Every day a supervisor on a warehouse floor, building site or kitchen changes the plan with a short instruction: *"Aisle 4 is closed all shift. Use route B. Nitrile gloves and goggles for the blue drums."* Half the crew may speak another first language. They nod. Nodding is often politeness, not understanding, and nobody checks.

- In 2024, **1,229 Hispanic or Latino workers died from work injuries in the US; 68.5% were foreign-born** ([BLS](https://www.bls.gov/charts/census-of-fatal-occupational-injuries/fatal-work-injuries-to-hispanic-or-latino-workers.htm)).
- Safety guidance recommends checking understanding by having the worker explain it back (teach-back), not by asking "do you understand?" ([Coggno](https://coggno.com/blog/osha-training-spanish-limited-english-workers-documentation/)).
- Translation apps confirm a message was *delivered*. Nothing confirms it was *understood*, and machine translation silently drops safety detail ("nitrile gloves" becomes "gloves").

## How it works

```
Supervisor writes the instruction
  1 SPLIT      Claude splits it into points + scenario check questions, flags vague words
  2 TRANSLATE  Claude translates every point into each worker's language
  3 VERIFY     Gemini translates it back BLIND (never sees the original), GPT compares meaning
               drift on a point -> automatic re-translation -> re-check
  4 SEND       Netlify Database creates a private link per worker
  5 READBACK   Each worker answers scenario questions in their own words, any language
  6 HEARBACK   GPT and Gemini grade independently; understood only if BOTH agree
  7 CLARIFY    One click writes a fix for that exact confusion + a new question
  8 LEDGER     Every step is appended to a hash-chained, per-point proof ledger
```

What a judge sees in one run of the sample briefing (all live model output):

- **A translation that lost meaning**, caught by the blind back-translation and re-translated before any worker saw it.
- **A worker who nodded but didn't understand.** Ramón (Spanish) answers that he'll go into aisle 4 "because it's closer": he read *closed* as *nearby*. One click sends a Spanish clarification, he answers again, and he clears.
- **You as a worker.** Open the "You" link (QR code for your phone), pick any of 17 languages, and answer for real. Your card updates on the supervisor's board.

## How Netlify powers it

### Netlify AI Gateway: three providers, no API keys

| Stage | Model | Why this provider |
|---|---|---|
| Split, translate, clarify | `claude-haiku-5-5` | Plain-language rewriting |
| Blind back-translation | `gemini-3.8-flash` | Must be a **different provider** from the translator, so one model's blind spot can't verify itself |
| Meaning comparison, grader A | `gpt-5.4-nano` | Third opinion on drift; first grader |
| Grader B | `gemini-3.8-flash` | Second, independent grader |

Every role has a fallback that keeps the "different provider" rule. Calls go through the gateway's injected base URLs; the browser never sees a key. **Remove the gateway and there is no split, no translation, no verification and no grading.**

### Netlify Database: the proof

Postgres holds crews, worker links, every translation **attempt** (so a fix stays visible), both graders' verdicts, clarifications, a **SHA-256 hash-chained event ledger** (the Ledger page re-verifies it on every load), an AI call log, a stage cache, and SQL views that power "phrasing that fails" insights. Migrations live in `netlify/database/migrations/` and run on deploy. **Remove the database and there are no crews, no worker links, no ledger and no insights.**

### Built to run on the Free plan

Readback is deployed on a Free credit-based team, so cost is part of the design:

- **Stage cache:** identical input to the same model reuses the real stored output, labeled "Cached".
- **Credit guard:** the app counts its own AI spend and steps down before the team's credits could run out: it limits, then pauses, live custom briefings, then switches to a labeled demo mode. The site is never paused.
- **Cheapest model per provider** and low reasoning effort.
- The **Under the hood** page shows every model call, its latency, tokens and estimated credits, straight from the database.

## Honesty notes

- The four crew members besides "You" are **simulated workers**, labeled everywhere. On the sample briefing their answers are fixed scripts (written once, frozen) so the demo is repeatable. The grading of those answers, the translations, the verification and the clarifications are live model calls.
- The Insights page combines your session with **30 days of synthetic sample history**, labeled as such.
- If live models are unavailable, a **recorded run** can be shown; it is labeled "Recorded run" and never mixed with live data.

## Local development

```bash
npm install
docker compose up -d          # Postgres for tests on :54329
npm run db:migrate
npm test                      # 109 unit + integration tests
npm run build
```

`netlify dev` runs the app with Netlify's local database. Note: on the Free plan the AI Gateway refuses calls from local development, so live AI runs only on a deployed site.

## Project layout

```
src/                 React 19 + Vite: landing, console, worker page, ledger, insights, under the hood
netlify/functions/   one /api/* function (typed routes, Zod contracts, rate limits)
netlify/lib/ai/      gateway adapters, prompts, stage cache, credit guard
netlify/database/    migrations (schema, views, sample history, recorded run)
shared/              API types, languages, verdict rules, demo world
tests/               unit + integration tests (Vitest)
docs/SPEC.md         full product and build spec
```

## Disclaimer

Readback supports, and does not replace, qualified safety training and interpreters.

MIT License · Built for Netlify Unwrapped 2026 · #NetlifyUnwrapped
