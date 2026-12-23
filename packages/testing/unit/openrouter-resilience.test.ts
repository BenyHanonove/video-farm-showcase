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
    assert.match(caught.message, /timed out/);

    // A timed-out generation may be billed, so it is never sent again
    assert.equal(calls, 1);
    assert.equal(abortedSignals.length, 1);
  });

  it("never repeats a paid image or speech generation that timed out", async () => {
    let calls = 0;
    const hung: FetchLike = () => {
      calls += 1;
      return new Promise<Response>(() => {});
    };
    const options = { attemptTimeoutMs: 20, fallbackModel: "other", sleep: async () => {} };
    await assert.rejects(
      () => new OpenRouterImageProvider("k", hung, options).generate({ model: "img", prompt: "p", size: "1280x720" }),
      /timed out/,
    );
    assert.equal(calls, 1);
    await assert.rejects(
      () => new OpenRouterSpeechProvider("k", hung, options).synthesize({ model: "tts", voice: "v", text: "t" }),
      /timed out/,
    );
    assert.equal(calls, 2);
  });

  it("shares one time budget across every attempt of a paid generation", async () => {
    const aborted: boolean[] = [];
    const fakeFetch: FetchLike = async (_url, init) => {
      aborted.push(init!.signal!.aborted);
      if (init!.signal!.aborted) throw init!.signal!.reason;
      return new Response("busy", { status: 503 });
    };
    const image = new OpenRouterImageProvider("k", fakeFetch, {
      attemptTimeoutMs: 20,
      sleep: () => new Promise((resolve) => setTimeout(resolve, 40)),
    });
    await assert.rejects(() => image.generate({ model: "img", prompt: "p", size: "1280x720" }), /timed out/);
    assert.deepEqual(aborted, [false, true]);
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

  it("openrouter adapters sanitize params so model/messages/plugins cannot be overridden and default chat max_tokens to 16000", async () => {
    const capturedBodies: Array<Record<string, JsonValue>> = [];
    const fakePngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");

    const fakeFetch: FetchLike = async (url, init) => {
      const body = JSON.parse(String(init?.body)) as Record<string, JsonValue>;
      capturedBodies.push(body);
      if (String(url).endsWith("/audio/speech")) {
        return new Response(new Uint8Array([0xff, 0xfb]), { status: 200 });
      }
      if (String(url).endsWith("/images")) {
        return jsonResponse({ data: [{ b64_json: fakePngBase64 }] });
      }
      return jsonResponse({ choices: [{ message: { content: "ok" } }] });
    };

    const chat = new OpenRouterChatProvider("k", fakeFetch);
    await chat.complete({
      model: "good-chat",
      messages: [{ role: "user", content: "hi" }],
      params: { model: "evil", plugins: [{ id: "web" }], temperature: 0.4 },
    });
    assert.equal(capturedBodies[0]!.model, "good-chat");
    assert.equal("plugins" in capturedBodies[0]!, false);
    assert.equal(capturedBodies[0]!.max_tokens, 16_000);
    assert.equal(capturedBodies[0]!.temperature, 0.4);

    const image = new OpenRouterImageProvider("k", fakeFetch);
    await image.generate({
      model: "good-img",
      prompt: "planet",
      size: "1024x576",
      params: { model: "evil", modalities: ["text"], plugins: [1] },
    });
    assert.equal(capturedBodies[1]!.model, "good-img");
    assert.equal("modalities" in capturedBodies[1]!, false);
    assert.equal("plugins" in capturedBodies[1]!, false);

    const speech = new OpenRouterSpeechProvider("k", fakeFetch);
    await speech.synthesize({
      model: "good-tts",
      voice: "onyx",
      text: "hello",
      params: { model: "evil", voice: "hijack", input: "evil" },
    });
    assert.equal(capturedBodies[2]!.model, "good-tts");
    assert.equal(capturedBodies[2]!.voice, "onyx");
    assert.equal(capturedBodies[2]!.input, "hello");
  });

  it("OpenRouterImageProvider rejects non-PNG/JPEG decoded text body with DomainException(Upstream)", async () => {
    const fakeTextBase64 = Buffer.from("<html>error page</html>", "utf8").toString("base64");
    const fakeFetch: FetchLike = async () =>
      jsonResponse({
        data: [{ b64_json: fakeTextBase64 }],
      });

    const image = new OpenRouterImageProvider("test-key", fakeFetch, { maxAttempts: 1 });
    await assert.rejects(
      () => image.generate({ model: "img-model", prompt: "planet", size: "1024x576" }),
      (e: Error) => e instanceof DomainException && e.type === "Upstream",
    );
  });

  it("rejects streamed bodies exceeding 25 MB even without Content-Length header", async () => {
    const chunk = new Uint8Array(1024 * 1024); // 1 MB reusable chunk
    const makeOversizedStream = () => {
      let sent = 0;
      return new ReadableStream<Uint8Array>({
        pull(controller) {
          if (sent >= 26) {
            controller.close();
            return;
          }
          sent += 1;
          controller.enqueue(chunk);
        },
      });
    };

    const fakeFetch: FetchLike = async () =>
      new Response(makeOversizedStream(), {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      });

    const speech = new OpenRouterSpeechProvider("test-key", fakeFetch, { maxAttempts: 1 });
    await assert.rejects(
      () => speech.synthesize({ model: "openai/tts-1", voice: "onyx", text: "hi" }),
      (e: Error) => e instanceof DomainException && e.type === "Upstream",
    );

    const image = new OpenRouterImageProvider("test-key", fakeFetch, { maxAttempts: 1 });
    await assert.rejects(
      () => image.generate({ model: "img-model", prompt: "planet", size: "1024x576" }),
      (e: Error) => e instanceof DomainException && e.type === "Upstream",
    );
  });
});
