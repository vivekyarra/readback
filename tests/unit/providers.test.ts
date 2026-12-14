import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { callProvider } from "../../netlify/lib/ai/providers";
import { cleanupGatewayEnv, configureGatewayEnv } from "../support/ai";

beforeEach(configureGatewayEnv);
afterEach(cleanupGatewayEnv);

function capture(response: unknown, status = 200) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({
      url: typeof input === "string" ? input : input instanceof URL ? input.href : input.url,
      init: init ?? {},
    });
    return new Response(JSON.stringify(response), {
      status,
      headers: { "content-type": "application/json" },
    });
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("AI Gateway adapters", () => {
  it("speaks the Anthropic messages shape with the injected key", async () => {
    const { calls, fetchImpl } = capture({
      content: [{ type: "text", text: "{}" }],
      usage: { input_tokens: 11, output_tokens: 7 },
    });

    const result = await callProvider(
      {
        provider: "anthropic",
        model: "claude-haiku-5-5",
        system: "system",
        user: "user",
        temperature: 0.2,
        maxOutputTokens: 100,
      },
      { fetchImpl },
    );

    expect(calls[0]?.url).toBe("https://anthropic.test/v1/messages");
    expect((calls[0]?.init.headers as Record<string, string>)["x-api-key"]).toBe(
      "test-anthropic-key",
    );
    const sent = JSON.parse(String(calls[0]?.init.body));
    expect(sent).toMatchObject({
      model: "claude-haiku-5-5",
      system: "system",
      output_config: { effort: "low" },
      messages: [{ role: "user", content: "user" }],
    });
    // Claude Haiku 5.5 rejects non-default sampling parameters (HTTP 400).
    expect(sent).not.toHaveProperty("temperature");
    expect(sent.max_tokens).toBeGreaterThanOrEqual(4000);
    expect(result).toEqual({ text: "{}", inputTokens: 11, outputTokens: 7 });
  });

  it("does not double the version segment for the OpenAI gateway base", async () => {
    const { calls, fetchImpl } = capture({
      choices: [{ message: { content: "{}" } }],
      usage: { prompt_tokens: 3, completion_tokens: 4 },
    });

    await callProvider(
      {
        provider: "openai",
        model: "gpt-5.4-nano",
        system: "system",
        user: "user",
        temperature: 0.2,
        maxOutputTokens: 100,
      },
      { fetchImpl },
    );

    expect(calls[0]?.url).toBe("https://openai.test/v1/chat/completions");
    const sent = JSON.parse(String(calls[0]?.init.body));
    expect(sent).toMatchObject({
      response_format: { type: "json_object" },
      messages: [
        { role: "system", content: "system" },
        { role: "user", content: "user" },
      ],
    });
    // GPT-5 family rejects max_tokens and non-default temperature (HTTP 400).
    expect(sent).not.toHaveProperty("max_tokens");
    expect(sent).not.toHaveProperty("temperature");
    expect(sent.max_completion_tokens).toBeGreaterThanOrEqual(4000);
  });

  it("puts the provider's own error sentence into the error message", async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: { message: "temperature is not supported" } }), {
        status: 400,
      })) as typeof fetch;
    await expect(
      callProvider(
        {
          provider: "anthropic",
          model: "claude-haiku-5-5",
          system: "system",
          user: "user",
          temperature: 0.2,
          maxOutputTokens: 100,
        },
        { fetchImpl },
      ),
    ).rejects.toMatchObject({
      code: "http",
      status: 400,
      message: "anthropic returned HTTP 400: temperature is not supported",
    });
  });

  it("uses Gemini's generateContent shape and parses usage metadata", async () => {
    const { calls, fetchImpl } = capture({
      candidates: [{ content: { parts: [{ text: "{}" }] } }],
      usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 6 },
    });

    const result = await callProvider(
      {
        provider: "google",
        model: "gemini-3.8-flash",
        system: "system",
        user: "user",
        temperature: 0.2,
        maxOutputTokens: 100,
      },
      { fetchImpl },
    );

    expect(calls[0]?.url).toBe(
      "https://google.test/v1beta/models/gemini-3.8-flash:generateContent",
    );
    expect((calls[0]?.init.headers as Record<string, string>)["x-goog-api-key"]).toBe(
      "test-google-key",
    );
    expect(JSON.parse(String(calls[0]?.init.body))).toMatchObject({
      systemInstruction: { parts: [{ text: "system" }] },
      generationConfig: { responseMimeType: "application/json" },
    });
    expect(result).toEqual({ text: "{}", inputTokens: 5, outputTokens: 6 });
  });

  it("turns an aborted fetch into a retryable timeout", async () => {
    const fetchImpl = (async () => {
      const error = new Error("The operation timed out.");
      error.name = "TimeoutError";
      throw error;
    }) as typeof fetch;

    await expect(
      callProvider(
        {
          provider: "anthropic",
          model: "claude-haiku-5-5",
          system: "system",
          user: "user",
          temperature: 0.2,
          maxOutputTokens: 100,
        },
        { fetchImpl, timeoutMs: 10 },
      ),
    ).rejects.toMatchObject({ code: "timeout", retryable: true });
  });

  it("maps a 429 to a rate-limit error the UI can explain", async () => {
    const { fetchImpl } = capture({}, 429);
    await expect(
      callProvider(
        {
          provider: "openai",
          model: "gpt-5.4-nano",
          system: "system",
          user: "user",
          temperature: 0.2,
          maxOutputTokens: 100,
        },
        { fetchImpl },
      ),
    ).rejects.toMatchObject({ code: "rate_limited", status: 429, retryable: true });
  });
});
