// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Providers, cache, factory, and prompt templates under test
import {
  createProviders,
  MockChatProvider,
  MockImageProvider,
  MockSpeechProvider,
  ModelsCache,
  OpenRouterChatProvider,
  OpenRouterImageProvider,
  OpenRouterSpeechProvider,
  buildBiblePrompt,
  buildBibleRevisionPrompt,
  buildPitchPrompt,
  buildPitchRevisionPrompt,
  buildResearchPrompt,
  buildScriptPrompt,
  buildScenesPrompt,
  buildMetadataPrompt,
  type FetchLike,
} from "@vf/providers";

// Recorded JSON fetch response helper
function jsonResponse(body: object | string | number | boolean | null, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Mock providers", () => {
  it("returns deterministic JSON/text, valid PNG header, and non-empty MP3 bytes", async () => {
    const chat = new MockChatProvider();
    const chatRes = await chat.complete({
      model: "mock",
      messages: [{ role: "user", content: "Generate bible" }],
      json: true,
    });
    assert.equal(typeof chatRes.data, "string");
    assert.doesNotThrow(() => JSON.parse(chatRes.data));
    assert.equal(chatRes.usage.usd, 0);

    const image = new MockImageProvider();
    const imgRes = await image.generate({ model: "mock", prompt: "nebula", size: "1280x720" });
    // PNG magic bytes: 89 50 4E 47
    assert.deepEqual(Array.from(imgRes.data.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
    assert.equal(imgRes.usage.images, 1);

    const speech = new MockSpeechProvider();
    const ttsRes = await speech.synthesize({ model: "mock", voice: "alloy", text: "Hello space." });
    assert.ok(ttsRes.data.length > 0);
    assert.equal(ttsRes.usage.chars, "Hello space.".length);
  });
});

describe("OpenRouter adapters", () => {
  it("sends chat completion request and extracts usage", async () => {
    let capturedUrl = "";
    let capturedAuth = "";
    const fakeFetch: FetchLike = async (url, init) => {
      capturedUrl = String(url);
      capturedAuth = new Headers(init?.headers).get("authorization") ?? "";
      return jsonResponse({
        choices: [{ message: { content: '{"title":"Lost Probe"}' } }],
        usage: { prompt_tokens: 120, completion_tokens: 45, cost: 0.0025 },
      });
    };

    const provider = new OpenRouterChatProvider("test-key", fakeFetch);
    const res = await provider.complete({
      model: "openai/gpt-4o-mini",
      messages: [{ role: "user", content: "Pitch one idea" }],
      json: true,
    });

    assert.equal(capturedUrl, "https://openrouter.ai/api/v1/chat/completions");
    assert.equal(capturedAuth, "Bearer test-key");
    assert.equal(res.data, '{"title":"Lost Probe"}');
    assert.equal(res.usage.inputTokens, 120);
    assert.equal(res.usage.outputTokens, 45);
    assert.equal(res.usage.usd, 0.0025);
  });

  it("handles image generation response with base64 data URL", async () => {
    const fakePngBase64 = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).toString("base64");
    const fakeFetch: FetchLike = async () =>
      jsonResponse({
        choices: [
          {
            message: {
              images: [{ image_url: { url: `data:image/png;base64,${fakePngBase64}` } }],
            },
          },
        ],
        usage: { cost: 0.01 },
      });

    const provider = new OpenRouterImageProvider("test-key", fakeFetch);
    const res = await provider.generate({ model: "google/gemini-2.5-flash-image", prompt: "planet", size: "1024x576" });
    assert.deepEqual(Array.from(res.data.subarray(0, 4)), [0x89, 0x50, 0x4e, 0x47]);
    assert.equal(res.usage.images, 1);
    assert.equal(res.usage.usd, 0.01);
  });

  it("handles speech synthesis binary audio response", async () => {
    const audioBytes = new Uint8Array([0xff, 0xfb, 0x90, 0x00]);
    const fakeFetch: FetchLike = async () =>
      new Response(audioBytes, {
        status: 200,
        headers: { "content-type": "audio/mpeg" },
      });

    const provider = new OpenRouterSpeechProvider("test-key", fakeFetch);
    const res = await provider.synthesize({ model: "openai/tts-1", voice: "onyx", text: "Test audio" });
    assert.deepEqual(Array.from(res.data), [0xff, 0xfb, 0x90, 0x00]);
    assert.equal(res.usage.chars, 10);
  });

  it("throws on non-2xx OpenRouter responses", async () => {
    const fakeFetch: FetchLike = async () => new Response("rate limited", { status: 429 });
    const provider = new OpenRouterChatProvider("test-key", fakeFetch);
    await assert.rejects(
      () => provider.complete({ model: "m", messages: [{ role: "user", content: "hi" }] }),
      /429/,
    );
  });
});

describe("ModelsCache and provider factory", () => {
  it("caches OpenRouter models for 1h and filters by output modality", async () => {
    let calls = 0;
    const fakeFetch: FetchLike = async () => {
      calls += 1;
      return jsonResponse({
        data: [
          { id: "m-text", name: "Text", architecture: { output_modalities: ["text"] } },
          { id: "m-image", name: "Image", architecture: { output_modalities: ["image"] } },
          { id: "m-speech", name: "Speech", architecture: { output_modalities: ["audio"] } },
        ],
      });
    };

    let now = 1_000_000;
    const cache = new ModelsCache(fakeFetch, 3_600_000, () => now);

    const textModels = await cache.list("text");
    const imgModels = await cache.list("image");
    const speechModels = await cache.list("speech");
    assert.equal(calls, 1);
    assert.equal(textModels.length, 1);
    assert.equal(textModels[0]!.id, "m-text");
    assert.equal(imgModels[0]!.id, "m-image");
    assert.equal(speechModels[0]!.id, "m-speech");

    assert.equal(await cache.isModelValid("mock", "anything"), true);
    assert.equal(await cache.isModelValid("openrouter", "m-text"), true);
    assert.equal(await cache.isModelValid("openrouter", "nope"), false);

    // Advance clock past 1 hour TTL to trigger refresh
    now += 3_600_001;
    await cache.list("text");
    assert.equal(calls, 2);
  });

  it("selects mock vs openrouter strictly by provider field", () => {
    const mocks = createProviders("mock");
    assert.ok(mocks.chat instanceof MockChatProvider);
    assert.ok(mocks.image instanceof MockImageProvider);
    assert.ok(mocks.speech instanceof MockSpeechProvider);

    const real = createProviders("openrouter", "test-key");
    assert.ok(real.chat instanceof OpenRouterChatProvider);
    assert.ok(real.image instanceof OpenRouterImageProvider);
    assert.ok(real.speech instanceof OpenRouterSpeechProvider);

    assert.throws(
      () => createProviders("openrouter"),
      /OpenRouter API key is required \(read it with resolveProviderKey\)/,
    );
  });
});

describe("prompt templates", () => {
  it("includes required domain fields in every prompt", () => {
    const bibleMsgs = buildBiblePrompt({ name: "Lost Probes", nicheSeed: "space disasters", language: "en", hint: "dramatic" });
    assert.match(bibleMsgs[1]!.content, /Lost Probes/);
    assert.match(bibleMsgs[1]!.content, /space disasters/);
    assert.match(bibleMsgs[1]!.content, /dramatic/);

    const revBibleMsgs = buildBibleRevisionPrompt({ currentBibleJson: '{"tone":"calm"}', comment: "more suspense" });
    assert.match(revBibleMsgs[1]!.content, /more suspense/);

    const pitchMsgs = buildPitchPrompt({
      bibleSummary: "Deep space tone",
      existingTopics: ["voyager 1"],
      count: 6,
      hint: "mars",
    });
    assert.match(pitchMsgs[1]!.content, /voyager 1/);
    assert.match(pitchMsgs[1]!.content, /mars/);

    const revPitchMsgs = buildPitchRevisionPrompt({ title: "Old", briefJson: "{}", comment: "shorter title" });
    assert.match(revPitchMsgs[1]!.content, /shorter title/);

    assert.match(buildResearchPrompt({ title: "Mars Polar Lander", briefJson: "{}", tone: "calm" })[1]!.content, /Mars Polar Lander/);
    assert.match(buildScriptPrompt({ title: "Mars", researchJson: "{}", minMinutes: 8, maxMinutes: 12, bannedTopics: ["aliens"] })[1]!.content, /aliens/);
    assert.match(buildScenesPrompt({ scriptJson: "{}", basePrompt: "oil painting" })[1]!.content, /oil painting/);
    assert.match(buildMetadataPrompt({ title: "Mars", scriptSummary: "summary text", chapters: ["00:00 Intro"] })[1]!.content, /00:00 Intro/);
  });
});
