// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared errors and providers under test
import { DomainException } from "@vf/shared";
import type { JsonValue } from "@vf/shared/json/index";
import {
  OpenRouterChatProvider,
  OpenRouterImageProvider,
  OpenRouterSpeechProvider,
  type FetchLike,
} from "@vf/providers";

function jsonResponse(body: JsonValue, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

describe("OpenRouter resilience", () => {
  it("openrouter retries 429 then succeeds, honoring Retry-After", async () => {
    const delays: number[] = [];
    let calls = 0;

    const fakeFetch: FetchLike = async () => {
      calls += 1;
      if (calls === 1) {
        return new Response("Too Many Requests", {
          status: 429,
          headers: { "retry-after": "2" },
        });
      }
      return jsonResponse({
        choices: [{ message: { content: "ok-after-retry" } }],
        usage: { prompt_tokens: 5, completion_tokens: 3, cost: 0.001 },
      });
    };

    const provider = new OpenRouterChatProvider("test-key", fakeFetch, {
      baseDelayMs: 50,
      maxDelayMs: 8000,
      sleep: async (ms) => {
        delays.push(ms);
      },
      random: () => 0.5,
    });

    const res = await provider.complete({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "hello" }],
    });

    assert.equal(calls, 2);
    assert.equal(res.data, "ok-after-retry");
    assert.deepEqual(delays, [2000]);
  });

  it("openrouter aborts a hung request after attemptTimeoutMs", async () => {
    let calls = 0;
    const abortedSignals: boolean[] = [];

    const fakeFetch: FetchLike = async (_url, init) => {
      calls += 1;
      const signal = init?.signal;
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener("abort", () => {
          abortedSignals.push(true);
          reject(signal.reason ?? new Error("aborted"));
        });
      });
    };

    const provider = new OpenRouterChatProvider("test-key", fakeFetch, {
      maxAttempts: 2,
      attemptTimeoutMs: 25,
      baseDelayMs: 1,
      maxDelayMs: 10,
      sleep: async () => {},
    });

    let caught: Error | undefined;
    try {
      await provider.complete({
        model: "openai/gpt-4o-mini",
        messages: [{ role: "user", content: "hang" }],
      });
    } catch (err: unknown) {
      if (err instanceof Error) caught = err;
    }
    assert.ok(caught instanceof Error);
    assert.equal(caught.name, "TimeoutError");

    assert.equal(calls, 2);
    assert.equal(abortedSignals.length, 2);
  });

  it("openrouter falls back to fallbackModel after primary exhausts retries", async () => {
    const modelsCalled: string[] = [];

    const fakeFetch: FetchLike = async (_url, init) => {
      const body = JSON.parse(String(init?.body)) as { model: string };
      modelsCalled.push(body.model);
      if (body.model === "primary-model") {
        return new Response("upstream failure", { status: 503 });
      }
      return jsonResponse({
        choices: [{ message: { content: "from-fallback" } }],
        usage: { prompt_tokens: 1, completion_tokens: 2, cost: 0.002 },
      });
    };

    const provider = new OpenRouterChatProvider("test-key", fakeFetch, {
      maxAttempts: 3,
      baseDelayMs: 1,
      maxDelayMs: 10,
      sleep: async () => {},
    });

    const res = await provider.complete({
      model: "primary-model",
      fallbackModel: "fallback-model",
      messages: [{ role: "user", content: "hi" }],
    });

    assert.equal(res.data, "from-fallback");
    assert.deepEqual(modelsCalled, [
      "primary-model",
      "primary-model",
      "primary-model",
      "fallback-model",
    ]);
  });

  it("openrouter rejects oversized responses", async () => {
    const oversizedBytes = String(25 * 1024 * 1024 + 1);
    let calls = 0;

    const fakeFetch: FetchLike = async () => {
      calls += 1;
      return new Response("ok", {
        status: 200,
        headers: {
          "content-type": "audio/mpeg",
          "content-length": oversizedBytes,
        },
      });
    };

    const speech = new OpenRouterSpeechProvider("test-key", fakeFetch, {
      maxAttempts: 3,
      baseDelayMs: 1,
      sleep: async () => {},
    });

    let speechErr: Error | undefined;
    try {
      await speech.synthesize({ model: "openai/tts-1", voice: "onyx", text: "hi" });
    } catch (err: unknown) {
      if (err instanceof Error) speechErr = err;
    }
    assert.ok(speechErr instanceof DomainException);
    assert.equal(speechErr.type, "Upstream");
    assert.match(speechErr.message, /too large|exceeds|25/i);
    assert.equal(calls, 1);

    const image = new OpenRouterImageProvider("test-key", fakeFetch, {
      maxAttempts: 3,
      baseDelayMs: 1,
      sleep: async () => {},
    });

    let imageErr: Error | undefined;
    try {
      await image.generate({ model: "img-model", prompt: "planet", size: "1280x720" });
    } catch (err: unknown) {
      if (err instanceof Error) imageErr = err;
    }
    assert.ok(imageErr instanceof DomainException);
    assert.equal(imageErr.type, "Upstream");
    assert.equal(calls, 2);
  });
});
