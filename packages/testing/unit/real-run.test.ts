// Node built-in test runner, assertions, files and processes
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Shared contracts
import { DomainException, type Invoker, type LayerTarget, type RequestContext } from "@vf/shared";
import { BACKGROUND_ATTEMPT_TIMEOUT_MS, createLayerHandler, DEFAULT_ATTEMPT_TIMEOUT_MS } from "@vf/runtime";
import { OpenRouterChatProvider, type FetchLike } from "@vf/providers";

// Code under test
import { buildFinalize } from "@vf/videos/infrastructure/build/build.ops";
import { buildPlanScenesDraft } from "@vf/videos/infrastructure/build/scenes.ops";
import { buildScript } from "@vf/videos/infrastructure/build/script.ops";
import { DEFAULT_LAMBDA_TIMEOUT_SECONDS } from "@vf/videos/infra/workflow.infrastructure";
import { buildSegmentArgs } from "@vf/render/worker/ffmpegArgs.helper";
import { imageFileName } from "@vf/render/worker/manifest.validation";

// Build-step fakes
import { CHANNEL, VIDEO, makeBuildWorld } from "@vf/testing/unit/support/buildWorld.helper";

for (const key of ["STAGE", "APPLICATION_ARN", "INFRASTRUCTURE_ARN", "DOMAIN_ARN"]) process.env[key] ??= "dev";
const { createProductionApiHandler } = await import("@vf/videos/api/index");
const { createChannelsApiHandler } = await import("@vf/channels/api/index");
const { createPitchesApiHandler } = await import("@vf/pitches/api/index");

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };
const messages = [{ role: "user" as const, content: "hi" }];

// Invoker that records the wait passed with each call
function recordingInvoker(waits: Array<number | undefined>): Invoker {
  return {
    async call<Res>(_target: LayerTarget, _op: string, _payload: object, _ctx: RequestContext, attemptTimeoutMs?: number) {
      waits.push(attemptTimeoutMs);
      return { ok: true as const, data: {} as Res };
    },
  };
}

describe("API waits for background work", () => {
  const job = (service: string, op: string) => ({
    source: `vf.${service}`,
    "detail-type": `${service}.job.requested`,
    detail: { op, payload: {}, ctx },
  });

  it("uses the long wait for jobs and steps, and the default for HTTP", async () => {
    const waits: Array<number | undefined> = [];
    const invoker = recordingInvoker(waits);
    await createProductionApiHandler(invoker, "dev")({ op: "videos.step.script", payload: {}, ctx });
    await createProductionApiHandler(invoker, "dev")(job("videos", "videos.job.reviseMetadata") as never);
    await createChannelsApiHandler(invoker, "dev")(job("channels", "channels.job.generateBible") as never);
    await createPitchesApiHandler(invoker, "dev")(job("pitches", "pitches.job.generate") as never);
    assert.deepEqual(waits, Array(4).fill(BACKGROUND_ATTEMPT_TIMEOUT_MS));
  });

  it("keeps every wait longer than the Lambda below it", () => {
    for (const svc of ["channels", "pitches", "videos"]) {
      const src = readFileSync(`services/${svc}/infra/layers.infrastructure.ts`, "utf8");
      const timeoutOf = (label: string): number => {
        const re = new RegExp(`new sst\\.aws\\.Function\\("[^"]*${label}"[\\s\\S]*?timeout: "(\\d+) seconds"`);
        const match = re.exec(src);
        assert.ok(match, `${svc} ${label} timeout`);
        return Number(match[1]);
      };
      const infra = timeoutOf("Infrastructure");
      const app = timeoutOf("Application");
      const api = timeoutOf("Api");
      // infrastructure holds two full text calls (one re-ask)
      assert.ok(infra > 2 * 240, `${svc} infra`);
      assert.ok(DEFAULT_ATTEMPT_TIMEOUT_MS > infra * 1000, `${svc} application wait`);
      assert.ok(app * 1000 > DEFAULT_ATTEMPT_TIMEOUT_MS, `${svc} application`);
      assert.ok(BACKGROUND_ATTEMPT_TIMEOUT_MS > app * 1000, `${svc} API wait`);
      assert.ok(api * 1000 > BACKGROUND_ATTEMPT_TIMEOUT_MS && api <= 900, `${svc} API`);
      if (svc === "videos") assert.equal(DEFAULT_LAMBDA_TIMEOUT_SECONDS, api);
    }
  });
});

describe("text generation with real models", () => {
  const reply = (content: string | null, finish = "stop") =>
    new Response(JSON.stringify({ choices: [{ message: { content }, finish_reason: finish }], usage: { cost: 0.1 } }));

  it("asks for low reasoning effort and a large reply", async () => {
    let body: { max_tokens?: number; reasoning?: { effort?: string } } = {};
    const fakeFetch: FetchLike = async (_url, init) => {
      body = JSON.parse(String(init?.body)) as typeof body;
      return reply("ok");
    };
    await new OpenRouterChatProvider("k", fakeFetch).complete({ model: "m", messages });
    assert.equal(body.max_tokens, 16_000);
    assert.deepEqual(body.reasoning, { effort: "low" });
  });

  it("marks a reply cut off at the token limit and keeps its cost", async () => {
    const res = await new OpenRouterChatProvider("k", async () => reply(null, "length")).complete({ model: "m", messages });
    assert.equal(res.truncated, true);
    assert.equal(res.usage.usd, 0.1);
  });

  it("never repeats a text call that timed out, not even on the fallback model", async () => {
    let calls = 0;
    const hung: FetchLike = () => {
      calls += 1;
      return new Promise<Response>(() => {});
    };
    await assert.rejects(
      () => new OpenRouterChatProvider("k", hung, { attemptTimeoutMs: 20, sleep: async () => {} }).complete({ model: "m", fallbackModel: "f", messages }),
      (error: Error) => error instanceof DomainException && /chat.*timed out/.test(error.message),
    );
    assert.equal(calls, 1);
  });

  it("carries the provider message, without keys, across the layer boundary", async () => {
    const denied: FetchLike = async () => new Response(`Insufficient credits for sk-or-v1-abc123 ${"x".repeat(900)}`, { status: 402 });
    const handler = createLayerHandler({
      "x.y": async () => {
        await new OpenRouterChatProvider("k", denied).complete({ model: "m", messages });
        return { ok: true as const, data: {} };
      },
    });
    const res = await handler({ op: "x.y", payload: {}, ctx });
    assert.equal(res.ok, false);
    if (res.ok) return;
    assert.equal(res.error.type, "Upstream");
    assert.match(res.error.message, /402.*Insufficient credits/);
    assert.doesNotMatch(res.error.message, /abc123/);
    assert.ok(res.error.message.length <= 500);
  });
});

describe("unusable paid replies are still booked", () => {
  const research = { [`work/${CHANNEL}/${VIDEO}/research.json`]: "{}" };
  const script = { [`work/${CHANNEL}/${VIDEO}/script.json`]: '{"hook":"h","body":"b"}', [`work/${CHANNEL}/${VIDEO}/scenes.json`]: "[]" };
  const input = { channelId: CHANNEL, videoId: VIDEO };

  for (const [step, s3, run] of [
    ["script", research, buildScript],
    ["scenes", script, buildPlanScenesDraft],
    ["finalize", script, buildFinalize],
  ] as const) {
    it(`books the ${step} cost under its own key`, async () => {
      const world = makeBuildWorld({ s3, chat: () => "not json" });
      await run(world.deps, input, ctx);
      const update = world.updates.find((u) => u.names["#s"] === step);
      assert.ok(update, "no cost recorded");
      assert.match(update.names["#k"]!, new RegExp(`^${step}-failed-`));
      assert.equal((update.values[":entry"] as { usd: number }).usd, 0.01);
      assert.equal((update.values[":state"] as { status: string }).status, "failed");
    });
  }
});

describe("JPEG scene images", () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);

  it("names the file from its bytes", () => {
    assert.equal(imageFileName(3, jpeg), "3.jpg");
    assert.equal(imageFileName(3, new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), "3.png");
    assert.equal(imageFileName(3, new Uint8Array([0x52, 0x49, 0x46, 0x46])), null);
  });

  it("renders a real JPEG", (t) => {
    const dir = mkdtempSync(join(tmpdir(), "vf-jpeg-"));
    try {
      const source = join(dir, "source.jpg");
      const audio = join(dir, "1.mp3");
      try {
        execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "color=c=blue:s=320x180:d=1", "-frames:v", "1", source], { stdio: "ignore" });
      } catch {
        t.skip("ffmpeg not available on PATH");
        return;
      }
      execFileSync("ffmpeg", ["-y", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "libmp3lame", audio], { stdio: "ignore" });
      const bytes = readFileSync(source);
      const image = join(dir, imageFileName(1, bytes)!);
      writeFileSync(image, bytes);
      const output = join(dir, "out.mov");
      execFileSync("ffmpeg", buildSegmentArgs({ visual: "image", mediaPath: image, audioPath: audio, outputPath: output, durationSec: 1 }).args, {
        stdio: "ignore",
        timeout: 60_000,
      });
      assert.ok(statSync(output).size > 1_000);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
