import type { Provider } from "../../shared/constants";
import type { StageName } from "../../shared/models";
import type { AiStore, CachedStage, CallTelemetry } from "../../netlify/lib/ai/types";

export class MemoryAiStore implements AiStore {
  readonly cache = new Map<string, CachedStage>();
  readonly calls: (CallTelemetry & { id: number })[] = [];
  readonly providers = new Map<string, Provider>();
  credits = 0;
  private nextId = 1;
  private latencyById = new Map<number, number>();

  async getCachedStage(key: string): Promise<CachedStage | null> {
    const entry = this.cache.get(key);
    if (!entry) return null;
    return {
      ...entry,
      latencyMs:
        entry.sourceCallId !== null ? this.latencyById.get(entry.sourceCallId) ?? null : null,
    };
  }

  async putCachedStage(entry: {
    key: string;
    stage: StageName;
    model: string;
    output: unknown;
    sourceCallId: number | null;
  }): Promise<void> {
    this.cache.set(entry.key, {
      ...entry,
      createdAt: new Date("2026-12-13T09:00:00Z"),
      latencyMs: entry.sourceCallId !== null ? this.latencyById.get(entry.sourceCallId) ?? null : null,
    });
  }

  async recordCall(call: CallTelemetry): Promise<number | null> {
    const id = this.nextId++;
    this.calls.push({ ...call, id });
    this.latencyById.set(id, call.latencyMs);
    if (call.briefId && call.languageCode) {
      this.providers.set(`${call.stage}:${call.languageCode}`, call.provider);
    }
    return id;
  }

  async creditsUsed(): Promise<number> {
    return this.credits;
  }

  async lastProviderForLanguage(
    _briefId: string,
    stage: StageName,
    languageCode: string,
  ): Promise<Provider | null> {
    return this.providers.get(`${stage}:${languageCode}`) ?? null;
  }
}

export type Reply = string | { status: number; body?: string } | Error;

export type GatewayQueues = Partial<Record<Provider, Reply[]>>;

export type GatewayMock = {
  fetchImpl: typeof fetch;
  calls: { provider: Provider; url: string; body: Record<string, unknown> }[];
  remaining: Record<Provider, number>;
};

export function gatewayMock(queues: GatewayQueues): GatewayMock {
  const calls: GatewayMock["calls"] = [];
  const remaining: Record<Provider, number> = {
    anthropic: queues.anthropic?.length ?? 0,
    google: queues.google?.length ?? 0,
    openai: queues.openai?.length ?? 0,
  };

  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const provider = detectProvider(url);
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    calls.push({ provider, url, body });
    const queue = queues[provider];
    const reply = queue?.shift();
    if (reply === undefined) {
      throw new Error(`No scripted reply for ${provider} (${url})`);
    }
    if (reply instanceof Error) throw reply;
    if (typeof reply === "string") {
      return new Response(JSON.stringify(envelope(provider, reply)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(reply.body ?? "{}", {
      status: reply.status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;

  return { fetchImpl, calls, remaining };
}

function detectProvider(url: string): Provider {
  if (url.includes("anthropic.test")) return "anthropic";
  if (url.includes("google.test")) return "google";
  if (url.includes("openai.test")) return "openai";
  throw new Error(`Unknown test gateway URL: ${url}`);
}

function envelope(provider: Provider, text: string): unknown {
  if (provider === "anthropic") {
    return {
      content: [{ type: "text", text }],
      usage: { input_tokens: 120, output_tokens: 60 },
    };
  }
  if (provider === "openai") {
    return {
      choices: [{ message: { content: text } }],
      usage: { prompt_tokens: 120, completion_tokens: 60 },
    };
  }
  return {
    candidates: [{ content: { parts: [{ text }] } }],
    usageMetadata: { promptTokenCount: 120, candidatesTokenCount: 60 },
  };
}

export function configureGatewayEnv(): void {
  process.env.ANTHROPIC_BASE_URL = "https://anthropic.test";
  process.env.ANTHROPIC_API_KEY = "test-anthropic-key";
  process.env.OPENAI_BASE_URL = "https://openai.test/v1";
  process.env.OPENAI_API_KEY = "test-openai-key";
  process.env.GOOGLE_GEMINI_BASE_URL = "https://google.test";
  process.env.GEMINI_API_KEY = "test-google-key";
}

export function cleanupGatewayEnv(): void {
  delete process.env.ANTHROPIC_BASE_URL;
  delete process.env.ANTHROPIC_API_KEY;
  delete process.env.OPENAI_BASE_URL;
  delete process.env.OPENAI_API_KEY;
  delete process.env.GOOGLE_GEMINI_BASE_URL;
  delete process.env.GEMINI_BASE_URL;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_GEMINI_API_KEY;
}

/** Alias used when a test wants the exact "gateway is absent" situation. */
export const disableGatewayEnv = cleanupGatewayEnv;
