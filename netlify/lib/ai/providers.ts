import type { Provider } from "../../../shared/constants";
import { AiError } from "./types";

export type ProviderResult = {
  text: string;
  inputTokens: number;
  outputTokens: number;
};

type ProviderEnv = {
  baseUrl: string;
  apiKey: string;
};

function envFor(provider: Provider): ProviderEnv {
  if (provider === "anthropic") {
    return {
      baseUrl: process.env.ANTHROPIC_BASE_URL ?? "",
      apiKey: process.env.ANTHROPIC_API_KEY ?? "",
    };
  }
  if (provider === "openai") {
    return {
      baseUrl: process.env.OPENAI_BASE_URL ?? "",
      apiKey: process.env.OPENAI_API_KEY ?? "",
    };
  }
  return {
    baseUrl:
      process.env.GOOGLE_GEMINI_BASE_URL ??
      process.env.GEMINI_BASE_URL ??
      process.env.GOOGLE_AI_BASE_URL ??
      "",
    apiKey: process.env.GEMINI_API_KEY ?? process.env.GOOGLE_GEMINI_API_KEY ?? "",
  };
}

function requireEnv(provider: Provider): ProviderEnv {
  const env = envFor(provider);
  if (!env.baseUrl || !env.apiKey) {
    throw new AiError(
      "missing_gateway_env",
      `Netlify AI Gateway is not configured for ${provider}. Local runs need the injected *_BASE_URL and *_API_KEY variables (use \`netlify dev\`), or the recorded run.`,
      { provider, retryable: false },
    );
  }
  return env;
}

function joinEndpoint(baseUrl: string, path: string, version: string): string {
  const base = baseUrl.replace(/\/+$/, "");
  const versioned = base.endsWith(`/${version}`);
  if (versioned) return base + path.replace(`/${version}`, "");
  return base + path;
}

export type ProviderRequest = {
  provider: Provider;
  model: string;
  system: string;
  user: string;
  temperature: number;
  maxOutputTokens: number;
};

export type ProviderCallOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export async function callProvider(
  request: ProviderRequest,
  options: ProviderCallOptions = {},
): Promise<ProviderResult> {
  const env = requireEnv(request.provider);
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 24_000;

  const { url, headers, body } = buildRequest(request, env);
  return perform(url, headers, body, {
    fetchImpl,
    timeoutMs,
    provider: request.provider,
    model: request.model,
  });
}

function buildRequest(
  request: ProviderRequest,
  env: ProviderEnv,
): { url: string; headers: Record<string, string>; body: unknown } {
  if (request.provider === "anthropic") {
    return {
      url: joinEndpoint(env.baseUrl, "/v1/messages", "v1"),
      headers: {
        "content-type": "application/json",
        "x-api-key": env.apiKey,
        "anthropic-version": "2023-06-01",
      },
      // Current Claude models (Haiku 5.5 included) reject non-default sampling
      // parameters with HTTP 400, and run adaptive thinking by default. We send
      // no temperature, ask for low effort (short, cheap thinking), and give the
      // budget headroom so thinking never starves the JSON answer.
      body: {
        model: request.model,
        max_tokens: Math.max(request.maxOutputTokens * 3, 4000),
        output_config: { effort: "low" },
        system: request.system,
        messages: [{ role: "user", content: request.user }],
      },
    };
  }

  if (request.provider === "openai") {
    return {
      url: joinEndpoint(env.baseUrl, "/v1/chat/completions", "v1"),
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${env.apiKey}`,
      },
      // GPT-5 family: `max_tokens` and non-default `temperature` are rejected
      // (HTTP 400). Reasoning tokens count against max_completion_tokens, so
      // keep effort low and leave headroom.
      body: {
        model: request.model,
        max_completion_tokens: Math.max(request.maxOutputTokens * 3, 4000),
        reasoning_effort: "low",
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: request.system },
          { role: "user", content: request.user },
        ],
      },
    };
  }

  return {
    url: joinEndpoint(
      env.baseUrl,
      `/v1beta/models/${encodeURIComponent(request.model)}:generateContent`,
      "v1beta",
    ),
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": env.apiKey,
    },
    body: {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [{ role: "user", parts: [{ text: request.user }] }],
      // Gemini 3.x thinks by default and counts thinking against
      // maxOutputTokens: keep thinking low and leave headroom for the JSON.
      generationConfig: {
        temperature: request.temperature,
        maxOutputTokens: Math.max(request.maxOutputTokens * 3, 4000),
        responseMimeType: "application/json",
        thinkingConfig: { thinkingLevel: "low" },
      },
    },
  };
}

async function perform(
  url: string,
  headers: Record<string, string>,
  body: unknown,
  options: {
    fetchImpl: typeof fetch;
    timeoutMs: number;
    provider: Provider;
    model: string;
  },
): Promise<ProviderResult> {
  let response: Response;
  try {
    response = await options.fetchImpl(url, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    const aborted =
      error instanceof Error &&
      (error.name === "TimeoutError" || error.name === "AbortError");
    throw new AiError(
      aborted ? "timeout" : "http",
      aborted
        ? `${options.provider} did not answer within ${Math.round(options.timeoutMs / 1000)} s.`
        : `${options.provider} could not be reached.`,
      {
        provider: options.provider,
        model: options.model,
        retryable: true,
        details: error instanceof Error ? error.message : String(error),
      },
    );
  }

  const raw = await response.text();
  if (!response.ok) {
    const rateLimited = response.status === 429;
    throw new AiError(
      rateLimited ? "rate_limited" : "http",
      rateLimited
        ? "The AI gateway is rate limiting requests right now."
        : `${options.provider} returned HTTP ${response.status}: ${providerErrorText(raw)}`,
      {
        provider: options.provider,
        model: options.model,
        status: response.status,
        retryable: rateLimited || response.status >= 500,
        details: raw.slice(0, 400),
      },
    );
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new AiError("invalid_json", `${options.provider} returned a non-JSON HTTP body.`, {
      provider: options.provider,
      model: options.model,
      status: response.status,
      retryable: true,
      details: raw.slice(0, 400),
    });
  }

  const result = extract(options.provider, parsed);
  if (result.text.trim().length === 0) {
    throw new AiError("empty_response", `${options.provider} returned an empty answer.`, {
      provider: options.provider,
      model: options.model,
      retryable: true,
    });
  }
  return result;
}

function extract(provider: Provider, payload: unknown): ProviderResult {
  const root = asRecord(payload);
  if (provider === "anthropic") {
    const content = Array.isArray(root.content) ? root.content : [];
    const text = content
      .map((block) => {
        const record = asRecord(block);
        return record.type === "text" && typeof record.text === "string" ? record.text : "";
      })
      .join("");
    const usage = asRecord(root.usage);
    return {
      text,
      inputTokens: numberOrZero(usage.input_tokens),
      outputTokens: numberOrZero(usage.output_tokens),
    };
  }

  if (provider === "openai") {
    const choices = Array.isArray(root.choices) ? root.choices : [];
    const message = asRecord(asRecord(choices[0]).message);
    const text =
      typeof message.content === "string"
        ? message.content
        : Array.isArray(message.content)
          ? message.content
              .map((part) => {
                const record = asRecord(part);
                return typeof record.text === "string" ? record.text : "";
              })
              .join("")
          : "";
    const usage = asRecord(root.usage);
    return {
      text,
      inputTokens: numberOrZero(usage.prompt_tokens),
      outputTokens: numberOrZero(usage.completion_tokens),
    };
  }

  const candidates = Array.isArray(root.candidates) ? root.candidates : [];
  const parts = asRecord(asRecord(candidates[0]).content).parts;
  const text = (Array.isArray(parts) ? parts : [])
    .map((part) => {
      const record = asRecord(part);
      return typeof record.text === "string" ? record.text : "";
    })
    .join("");
  const usage = asRecord(root.usageMetadata);
  return {
    text,
    inputTokens: numberOrZero(usage.promptTokenCount),
    outputTokens: numberOrZero(usage.candidatesTokenCount),
  };
}

export type AudioRequest = {
  model: string;
  system: string;
  prompt: string;
  mimeType: string;
  base64: string;
};

/** Gemini is the only provider that accepts inline audio through the gateway. */
export async function transcribeAudio(
  request: AudioRequest,
  options: ProviderCallOptions = {},
): Promise<ProviderResult> {
  const env = requireEnv("google");
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 24_000;

  const url = joinEndpoint(
    env.baseUrl,
    `/v1beta/models/${encodeURIComponent(request.model)}:generateContent`,
    "v1beta",
  );

  const result = await perform(
    url,
    {
      "content-type": "application/json",
      "x-goog-api-key": env.apiKey,
    },
    {
      systemInstruction: { parts: [{ text: request.system }] },
      contents: [
        {
          role: "user",
          parts: [
            { text: request.prompt },
            { inline_data: { mime_type: request.mimeType, data: request.base64 } },
          ],
        },
      ],
      generationConfig: {
        temperature: 0,
        maxOutputTokens: 300,
        responseMimeType: "application/json",
      },
    },
    { fetchImpl, timeoutMs, provider: "google", model: request.model },
  );
  return result;
}

/** The provider's own error sentence, so the call log says *why* a call failed. */
function providerErrorText(raw: string): string {
  try {
    const root = asRecord(JSON.parse(raw));
    const error = asRecord(root.error);
    const message = typeof error.message === "string" ? error.message : "";
    if (message) return message.slice(0, 240);
  } catch {
    // not JSON - fall through
  }
  return raw.replace(/\s+/g, " ").trim().slice(0, 240) || "no details";
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function numberOrZero(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
