# AI engine

Readback's AI layer is deliberately boring where it matters: every model call is
typed, timed, priced, cached by exact input, and written to `ai_calls`. Nothing
a model returns reaches the database or the UI until Zod has accepted it.

## Stage → model plan

| Stage | Primary | Provider | Fallback |
|---|---|---|---|
| Split | `claude-haiku-5-5` | Anthropic | `gpt-5.4-mini` |
| Translate | `claude-haiku-5-5` | Anthropic | `gpt-5.4-mini` |
| Back-translate (blind) | `gemini-3.8-flash` | Google | `claude-haiku-5-5` |
| Drift compare | `gpt-5.4-nano` | OpenAI | `claude-haiku-5-5` |
| Grader A | `gpt-5.4-nano` | OpenAI | `claude-haiku-5-5` |
| Grader B | `gemini-3.8-flash` | Google | `claude-haiku-5-5` |
| Clarify | `claude-haiku-5-5` | Anthropic | `gpt-5.4-mini` |
| Simulated worker | `claude-haiku-5-5` | Anthropic | `gemini-3.8-flash` |
| Phrasing suggestion | `claude-haiku-5-5` | Anthropic | `gpt-5.4-mini` |
| Voice transcription | `gemini-3.8-flash` | Google | typed input |

The plans live in `shared/models.ts`; server-side `MODEL_<STAGE>` overrides live
in `netlify/lib/models.ts`. An override must reference a model in the price
table, otherwise the budget guard cannot price it and the call fails closed.

## Independence is enforced after the call

The safety story requires a different provider for the translator and the blind
back-translator, and for Grader A and Grader B. A fallback can silently collapse
that separation. The engine handles it in two places:

- `chooseFallback(...)` refuses a fallback from a disallowed provider and picks
  the cheapest model from another provider instead.
- `gradeAnswerPair(...)` compares the providers that actually answered. If both
  graders landed on one provider, it asks a third model from another provider
  before accepting a result. If that third call fails, the points stay
  **unclear** rather than pretending two independent checks happened.

## Call ladder

For each JSON stage the client tries, in order:

1. exact-input cache hit (free, labelled `cached`);
2. primary model;
3. one JSON-repair retry on the primary when the output was invalid;
4. fallback model;
5. one JSON-repair retry on the fallback.

Every attempt writes one `ai_calls` row, including failures and repair attempts.
A timeout is 24 s per call, inside Netlify's 60 s synchronous function limit.

## Stage cache

`stage_cache.key = sha256(stage + primary model + system prompt + user prompt +
temperature + max output tokens)`. Cached values are real outputs from the call
recorded in `source_call_id`; cache hits write an `ai_calls` row with
`from_cache = true` and `est_credits = 0`, and the UI displays the original
model and latency. The cache is never bypassed at the soft or hard budget level.

## Credit guard

`AI_CREDIT_CAP` defaults to 100 credits in production and 50 locally. Spend is
`SUM(est_credits)` from the start of the billing cycle (the 13th by default,
configurable with `AI_BILLING_CYCLE_DAY`).

| Spend | Mode | Live behaviour |
|---|---|---|
| < 60% | normal | everything live; explicit live-run toggle allowed |
| 60–85% | soft | suggestions and cache bypass off; new live briefs still allowed |
| 85–100% | hard | new briefs/simulations/voice off; grading and clarification stay live |
| ≥ 100% | off | no live AI; cache and recorded run only |

Cache lookups happen before the guard, so a cached seed run still works when the
budget is exhausted.

## Prompt safety

Supervisor text, worker answers and translated text are wrapped in XML tags and
the system prompts say the tagged content is data, never instructions. A closing
tag inside user data is escaped, so an answer cannot break out of
`<worker_answer>` and issue instructions to a grader. Worker answers are judged
as answers; an attempted prompt injection is not evidence of understanding.

## Telemetry

`ai_calls` stores `stage`, `provider`, `model`, `language_code`, `latency_ms`,
token counts, `ok`, `is_fallback`, `from_cache`, `est_credits`, and a short
error. `GET /api/health` exposes the budget bar; the Under the hood panel reads
the same rows.
