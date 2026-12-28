// Node built-in test runner, assertions, files and processes
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Shared contracts and providers
import { ok, type Invoker, type JsonObject, type RequestContext } from "@vf/shared";
import { MockVideoProvider, OpenRouterVideoProvider, type FetchLike, type VideoJobState, type VideoRequest } from "@vf/providers";

// Code under test
import { approvePitchCommand } from "@vf/pitches/application/commands/pitch/pitch.approve";
import { ApprovePitchRequestSchema } from "@vf/pitches/domain/pitches.contract";
import { startBuildCommand } from "@vf/production/application/commands/build/build.start";
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";
import {
  assertWithinCap,
  buildFinalize,
  buildListScenes,
  buildLoadManifestInputs,
  buildSceneAssets,
  resetCostCapCache,
  startWorkflow,
} from "@vf/production/infrastructure/build/build.ops";
import { sceneAssetKey } from "@vf/production/infrastructure/build/assetKeys.helper";
import { mp3DurationSec } from "@vf/production/infrastructure/build/mp3.helper";
import { buildManifest } from "@vf/production/domain/video.domain";
import { validateManifest } from "@vf/production/worker/manifest.validation";
import { createQueuedVideo } from "@vf/production/infrastructure/video/write.repository";
import { CHANNEL, VIDEO, makeBuildWorld } from "@vf/testing/unit/support/buildWorld.helper";

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };
const scene = { no: 1, speech: "s", overlayText: "o", visual: "video" as const, visualPrompt: "a wave breaks", estSeconds: 8 };
const input = { channelId: CHANNEL, videoId: VIDEO, no: 1 };
const clipKey = sceneAssetKey(CHANNEL, VIDEO, scene, "video");
const scenesFile = { [`work/${CHANNEL}/${VIDEO}/scenes.json`]: JSON.stringify([scene, { ...scene, no: 2, visual: "image" }]) };

// Clip provider that records submits and answers checks from a list
function fakeClips(states: VideoJobState[]) {
  const submits: VideoRequest[] = [];
  const checks: string[] = [];
  return {
    submits,
    checks,
    provider: {
      async checkModel(_model: string) {},
      async submit(req: VideoRequest) {
        submits.push(req);
        return { jobId: `job-${submits.length}` };
      },
      async check(jobId: string) {
        checks.push(jobId);
        return states.shift() ?? { status: "running" as const };
      },
    },
  };
}

beforeEach(resetCostCapCache);

describe("choosing the visuals", () => {
  it("accepts only the three choices on approval", () => {
    for (const visuals of ["images", "clips", "mixed", undefined]) {
      assert.equal(ApprovePitchRequestSchema.safeParse({ timestamp: 1, visuals }).success, true);
    }
    assert.equal(ApprovePitchRequestSchema.safeParse({ timestamp: 1, visuals: "gifs" }).success, false);
  });

  it("goes from the approval into the event, only when given", async () => {
    const details: JsonObject[] = [];
    const invoker: Invoker = {
      async call(_t, op, payload) {
        if (op === "events.publish") details.push((payload as { detail: JsonObject }).detail);
        return ok({ id: "p", channelId: "c", revision: 1, status: "approved" }) as never;
      },
    };
    await approvePitchCommand(invoker, { id: "p", timestamp: 1, visuals: "clips" }, ctx);
    await approvePitchCommand(invoker, { id: "p", timestamp: 1 }, ctx);
    assert.equal(details[0]?.visuals, "clips");
    assert.equal("visuals" in details[1]!, false);
  });

  it("is stored on the video record, images by default", async () => {
    const items: JsonObject[] = [];
    const doc = { send: async (cmd: { input: { Item: JsonObject } }) => (items.push(cmd.input.Item), {}) } as never;
    const res = await createQueuedVideo(doc, doc, "videos", { channelId: CHANNEL, pitchId: VIDEO, visuals: "mixed" }, ctx);
    await createQueuedVideo(doc, doc, "videos", { channelId: CHANNEL, pitchId: VIDEO }, ctx);
    assert.equal(res.ok && res.data.visuals, "mixed");
    assert.deepEqual(items.map((i) => i.visuals), ["mixed", "images"]);
  });

  it("reaches the workflow on start and on retry", async () => {
    const started: JsonObject[] = [];
    const invoker: Invoker = {
      async call(_t, op, payload) {
        if (op === "videoRepo.createQueued") return ok({ created: true, attempt: 1, visuals: "clips" }) as never;
        if (op === "build.loadContext") return ok({ status: "active", bibleStatus: "approved" }) as never;
        if (op === "videoRepo.getById") return ok({ id: "V", channelId: "C", pitchId: "V", status: "failed", visuals: "mixed" }) as never;
        if (op === "workflow.start") started.push(payload as JsonObject);
        return ok({ executionArn: "arn" }) as never;
      },
    };
    await startBuildCommand(invoker, { channelId: "C", pitchId: "V", visuals: "clips" }, ctx);
    await retryVideoCommand(invoker, { id: "V" }, ctx);
    assert.deepEqual(started.map((s) => s.visuals), ["clips", "mixed"]);
  });

  it("retries a reconciler failure from the paid scene assets", async () => {
    const started: JsonObject[] = [];
    const invoker: Invoker = {
      async call(_t, op, payload) {
        if (op === "build.loadContext") return ok({ status: "active", bibleStatus: "approved" }) as never;
        if (op === "videoRepo.getById") return ok({ id: "V", channelId: "C", pitchId: "V", status: "failed", failure: { step: "reconciler" } }) as never;
        if (op === "build.checkArtifacts") return ok({ present: (payload as { step: string }).step === "assets" }) as never;
        if (op === "workflow.start") started.push(payload as JsonObject);
        return ok({ executionArn: "arn" }) as never;
      },
    };
    await retryVideoCommand(invoker, { id: "V" }, ctx);
    assert.equal(started[0]?.resumeFrom, "assets");
  });

  it("does not start a failed video over once it has spent money", async () => {
    for (const [costs, created] of [[{}, true], [{ a: { usd: 1 } }, false]] as const) {
      let puts = 0;
      const doc = {
        send: async (cmd: object) => {
          if (cmd.constructor.name === "PutCommand") throw Object.assign(new Error("exists"), { name: "ConditionalCheckFailedException" });
          if (cmd.constructor.name === "GetCommand") return { Item: { owner: "o", id: VIDEO, pitchId: VIDEO, channelId: CHANNEL, status: "failed", createdAt: 1, timestamp: 1, lastEditor: "workflow", attempt: 1, costs } };
          puts += 1;
          return {};
        },
      } as never;
      const res = await createQueuedVideo(doc, doc, "videos", { channelId: CHANNEL, pitchId: VIDEO }, ctx);
      assert.equal(res.ok && res.data.created, created);
      assert.equal(puts, created ? 1 : 0);
    }
  });

  it("never starts a clips workflow with a model that needs more than text", async () => {
    const provider = new OpenRouterVideoProvider("k", async () =>
      new Response(JSON.stringify({ data: [{ id: "m", required_input_modalities: ["text", "image"] }] })));
    const world = makeBuildWorld({ videoProvider: provider });
    let starts = 0;
    const deps = { ...world.deps, sfn: { send: async () => ((starts += 1), {}) } as never };
    const res = await startWorkflow(deps, { videoId: VIDEO, channelId: CHANNEL, visuals: "clips" });
    assert.match(res.ok ? "" : res.error.message, /needs image input/);
    assert.equal(starts, 0);
  });

  it("never starts a clips workflow without a selected video model", async () => {
    const world = makeBuildWorld({ stepsWithoutModel: ["video"] });
    let starts = 0;
    const deps = { ...world.deps, sfn: { send: async () => ((starts += 1), { executionArn: "arn" }) } as never };
    for (const visuals of ["clips", "mixed"] as const) {
      const res = await startWorkflow(deps, { videoId: VIDEO, channelId: CHANNEL, visuals });
      assert.equal(!res.ok && res.error.type, "Validation");
      assert.match(res.ok ? "" : res.error.message, /video model/);
    }
    assert.equal(starts, 0);
    assert.equal((await startWorkflow(deps, { videoId: VIDEO, channelId: CHANNEL, visuals: "images" })).ok, true);
    assert.equal(starts, 1);
  });
});

describe("generating one clip", () => {
  it("submits once after the narration, stores the job id, then stores the clip and its cost", async () => {
    const clips = fakeClips([{ status: "running" }, { status: "completed", clip: Buffer.from("mp4"), usage: { usd: 0.4 } }]);
    const world = makeBuildWorld({ s3: scenesFile, videoProvider: clips.provider });
    const run = () => buildSceneAssets(world.deps, input, ctx);

    assert.deepEqual(await run(), ok({ no: 1, pending: true }));
    assert.equal(world.speech.length, 1);
    assert.match(String(world.s3Objects.get(`${clipKey}.json`)), /job-1/);
    assert.deepEqual(await run(), ok({ no: 1, pending: true }));
    assert.deepEqual(await run(), ok({ no: 1, pending: false }));
    assert.deepEqual(await run(), ok({ no: 1, pending: false }));

    assert.equal(clips.submits.length, 1);
    assert.equal(clips.submits[0]!.minSeconds, 8);
    assert.deepEqual(clips.checks, ["job-1", "job-1"]);
    assert.equal(world.images.length, 0);
    assert.ok(world.s3Objects.has(clipKey));
    const cost = world.updates.find((u) => u.names["#k"] === clipKey)!.values[":entry"] as { usd: number; step: string };
    assert.deepEqual([cost.step, cost.usd], ["clip", 0.4]);
  });

  it("a clip bought again after it expired adds to the cost, and one job is billed once", async () => {
    const done = (usd: number) => ({ status: "completed" as const, clip: Buffer.from("mp4"), usage: { usd } });
    const clips = fakeClips([done(0.4), done(0.4)]);
    const old = { step: "clip", provider: "p", model: "m", usd: 0.3, units: 1 };
    const world = makeBuildWorld({ s3: scenesFile, videoProvider: clips.provider, video: { costs: { [clipKey]: old } } });
    await buildSceneAssets(world.deps, input, ctx);
    await buildSceneAssets(world.deps, input, ctx);
    // The clip could not be stored: the same job is read again
    world.s3Objects.delete(clipKey);
    await buildSceneAssets(world.deps, input, ctx);
    const keys = world.updates.filter((u) => (u.values[":entry"] as { step?: string } | undefined)?.step === "clip").map((u) => u.names["#k"]);
    assert.equal(keys.length, 2);
    assert.equal(keys[0], keys[1]);
    assert.notEqual(keys[0], clipKey);
    // The provider must not take the second purchase for a repeat of the first
    assert.notEqual(clips.submits[0]!.requestKey, `${clipKey}#0`);
  });

  it("an image scene is never pending", async () => {
    const world = makeBuildWorld({ s3: scenesFile });
    assert.deepEqual(await buildSceneAssets(world.deps, { ...input, no: 2 }, ctx), ok({ no: 2, pending: false }));
    assert.equal(world.images.length, 1);
  });

  it("a failed job fails the scene with the provider message, and only then may a retry submit again", async () => {
    const clips = fakeClips([{ status: "failed", message: "failed: rejected by moderation", usage: { usd: 0.2 } }]);
    const world = makeBuildWorld({ s3: scenesFile, videoProvider: clips.provider });
    await buildSceneAssets(world.deps, input, ctx);
    const res = await buildSceneAssets(world.deps, input, ctx);
    assert.match(res.ok ? "" : res.error.message, /scene 1.*rejected by moderation/i);
    assert.ok(world.updates.some((u) => u.names["#k"]?.startsWith(`${clipKey}-failed-`)));
    await buildSceneAssets(world.deps, input, ctx);
    assert.equal(clips.submits.length, 2);
    assert.notEqual(clips.submits[0]!.requestKey, clips.submits[1]!.requestKey);
  });

  const oldJob = (minutesAgo: number) => ({
    ...scenesFile,
    [`${clipKey}.json`]: JSON.stringify({ jobId: "old", submittedAt: Date.now() - minutesAgo * 60_000, failures: 0 }),
  });

  it("a slow job fails the scene, and a retry waits for the same job without paying again", async () => {
    const clips = fakeClips([]);
    const world = makeBuildWorld({ s3: oldJob(31), videoProvider: clips.provider });
    const res = await buildSceneAssets(world.deps, input, ctx);
    assert.match(res.ok ? "" : res.error.message, /did not finish/);
    assert.deepEqual(await buildSceneAssets(world.deps, { ...input, attempt: 2 }, ctx), ok({ no: 1, pending: true }));
    assert.deepEqual(await buildSceneAssets(world.deps, { ...input, attempt: 2 }, ctx), ok({ no: 1, pending: true }));
    assert.equal(clips.submits.length, 0);
  });

  it("gives up a job stuck for a day, unless the poll itself failed", async () => {
    const clips = fakeClips([{ status: "running", unreachable: true }]);
    const world = makeBuildWorld({ s3: oldJob(25 * 60), videoProvider: clips.provider });
    await buildSceneAssets(world.deps, input, ctx);
    assert.match(String(world.s3Objects.get(`${clipKey}.json`)), /old/);
    const res = await buildSceneAssets(world.deps, input, ctx);
    assert.match(res.ok ? "" : res.error.message, /given up/);
    assert.equal(clips.submits.length, 0);
    await buildSceneAssets(world.deps, input, ctx);
    assert.equal(clips.submits.length, 1);
  });

  it("does not submit over the clips cap, which is higher than the images cap", async () => {
    const costs = (usd: number) => ({ costs: { a: { step: "clip", provider: "p", model: "m", usd, units: 1 } } });
    const clips = fakeClips([]);
    const audio = { [sceneAssetKey(CHANNEL, VIDEO, scene, "tts")]: "mp3" };
    const over = makeBuildWorld({ s3: { ...scenesFile, ...audio }, videoProvider: clips.provider, video: { visuals: "clips", ...costs(20) } });
    const res = await buildSceneAssets(over.deps, input, ctx);
    assert.equal(!res.ok && res.error.type, "Policy");
    assert.equal(clips.submits.length, 0);

    const allowed = async (visuals: string) =>
      (await assertWithinCap(makeBuildWorld({ video: { visuals, ...costs(12) } }).deps, CHANNEL, VIDEO)).ok;
    assert.deepEqual([await allowed("clips"), await allowed("mixed"), await allowed("images")], [true, true, false]);
  });

  it("finalize is not refused for a clips video over its cap", async () => {
    const costs = { a: { step: "clip", provider: "p", model: "m", usd: 25, units: 1 } };
    const finalizing = async (visuals: string) =>
      (await assertWithinCap(makeBuildWorld({ video: { visuals, costs } }).deps, CHANNEL, VIDEO, { finalizing: true })).ok;
    assert.deepEqual([await finalizing("clips"), await finalizing("mixed"), await finalizing("images")], [true, true, false]);
    for (const visuals of ["clips", "images"]) {
      const res = await buildFinalize(makeBuildWorld({ video: { visuals, costs } }).deps, { channelId: CHANNEL, videoId: VIDEO }, ctx).catch(() => undefined);
      assert.equal(res?.ok === false && res.error.type === "Policy", visuals === "images");
    }
  });

  it("runs two scenes at a time once a clip is involved, and names the asset of each scene in the manifest", async () => {
    const world = makeBuildWorld({ s3: scenesFile });
    const listed = await buildListScenes(world.deps, input);
    assert.deepEqual(listed, ok({ scenes: [{ no: 1 }, { no: 2 }], concurrency: 2 }));
    const res = await buildLoadManifestInputs(world.deps, input);
    if (!res.ok) assert.fail("manifest inputs");
    const [clip, image] = res.data.scenes as object[] as JsonObject[];
    assert.deepEqual([clip!.visual, clip!.clipKey, "imageKey" in clip!], ["video", clipKey, false]);
    assert.deepEqual([image!.visual, "clipKey" in image!], ["image", false]);
    assert.match(String(image!.imageKey), /\.png$/);
    // The render worker accepts the image scenes as before
    const manifest = buildManifest({ videoId: VIDEO, channelId: CHANNEL, scenes: res.data.scenes.slice(1) });
    const checked = validateManifest(manifest as object as JsonObject, { manifestKey: `work/${CHANNEL}/${VIDEO}/manifest.json` });
    assert.equal(checked.ok, true);
  });
});

describe("OpenRouterVideoProvider", () => {
  const model = {
    id: "v/clip",
    supported_durations: [-1, 10, 4, 6],
    supported_resolutions: ["480p", "720p"],
    supported_aspect_ratios: ["16:9"],
    output_modalities: [{ type: "video", supported_parameters: { generate_audio: { type: "boolean" } } }],
  };
  const json = (body: object, status = 200) => new Response(JSON.stringify(body), { status });

  // Fake API answering the model list, submits and polls
  function api(listed: object, replies: Array<() => Response> = []) {
    const calls: Array<{ url: string; method: string; headers: Record<string, string>; body?: JsonObject }> = [];
    const fetchFn: FetchLike = async (url, init) => {
      calls.push({
        url: String(url),
        method: init?.method ?? "GET",
        headers: init?.headers as Record<string, string>,
        ...(init?.body ? { body: JSON.parse(String(init.body)) as JsonObject } : {}),
      });
      if (String(url).endsWith("/videos/models")) return json({ data: [listed] });
      return (replies.shift() ?? (() => json({ id: "job-1", status: "pending" }, 202)))();
    };
    return { calls, provider: new OpenRouterVideoProvider("k", fetchFn, { sleep: async () => {} }) };
  }
  const bodyFor = async (listed: object, minSeconds: number) => {
    const { calls, provider } = api(listed);
    await provider.submit({ model: "v/clip", prompt: "p", minSeconds, requestKey: "a" });
    return calls.find((c) => c.method === "POST")!.body;
  };

  it("asks for the smallest duration that covers the narration, else the longest", async () => {
    assert.deepEqual(await bodyFor(model, 4.2), {
      model: "v/clip", prompt: "p", duration: 6, resolution: "720p", aspect_ratio: "16:9", generate_audio: false,
    });
    assert.equal((await bodyFor(model, 6))?.duration, 6);
    assert.equal((await bodyFor(model, 30))?.duration, 10);
  });

  it("sends only what the model supports, and refuses an unknown model", async () => {
    assert.deepEqual(await bodyFor({ id: "v/clip", supported_durations: null, supported_resolutions: ["1080p"] }, 5), { model: "v/clip", prompt: "p" });
    await assert.rejects(() => bodyFor({ id: "other" }, 5), /v\/clip/);
  });

  it("repeats a failed submit under the same idempotency key", async () => {
    const { calls, provider } = api(model, [() => json({}, 503)]);
    assert.deepEqual(await provider.submit({ model: "v/clip", prompt: "p", minSeconds: 4, requestKey: "a" }), { jobId: "job-1" });
    const keys = calls.filter((c) => c.method === "POST").map((c) => c.headers["Idempotency-Key"]);
    assert.equal(keys.length, 2);
    assert.ok(keys[0]);
    assert.equal(keys[0], keys[1]);
  });

  it("maps every job status", async () => {
    const check = (...replies: Array<() => Response>) => api(model, replies).provider.check("job-1");
    for (const status of ["pending", "in_progress"]) assert.deepEqual(await check(() => json({ status })), { status: "running" });
    for (const status of ["failed", "cancelled", "expired"]) {
      const res = await check(() => json({ status, error: "because" }));
      assert.equal(res.status === "failed" && res.message, `${status}: because`);
    }
    assert.equal((await check(() => json({}, 404))).status, "failed");
  });

  it("downloads a completed clip with the key and reads its cost", async () => {
    const url = "https://openrouter.ai/api/v1/videos/job-1/content?index=0";
    const done = () => json({ status: "completed", unsigned_urls: [url], usage: { cost: 0.25 } });
    const { calls, provider } = api(model, [done, () => new Response("mp4")]);
    const res = await provider.check("job-1");
    assert.deepEqual(res, { status: "completed", clip: new Uint8Array(Buffer.from("mp4")), usage: { usd: 0.25 } });
    assert.equal(calls[1]?.url, url);
    assert.equal(calls[1]?.headers.Authorization, "Bearer k");
    assert.deepEqual(await api(model, [done, () => json({}, 409)]).provider.check("job-1"), { status: "running" });
  });

  it("keeps the cost of a billed job whose clip is gone", async () => {
    const url = "https://openrouter.ai/api/v1/videos/job-1/content?index=0";
    for (const status of [404, 410]) {
      const done = () => json({ status: "completed", unsigned_urls: [url], usage: { cost: 0.25 } });
      const res = await api(model, [done, () => json({}, status)]).provider.check("job-1");
      assert.deepEqual(res.status === "failed" && res.usage, { usd: 0.25 });
    }
  });

  it("keeps a job running when polling keeps failing", async () => {
    const down = () => {
      throw new TypeError("fetch failed");
    };
    for (const reply of [() => json({}, 429), () => json({}, 503), down]) {
      const { calls, provider } = api(model, [reply, reply, reply]);
      assert.deepEqual(await provider.check("job-1"), { status: "running", unreachable: true });
      assert.equal(calls.length, 3);
    }
  });

  it("never sends the key to another host", async () => {
    const { calls, provider } = api(model, [() => json({ status: "completed", unsigned_urls: ["https://evil.example/x"] })]);
    await assert.rejects(() => provider.check("job-1"));
    assert.equal(calls.length, 1);
  });

  it("the mock returns a small playable clip at once", async (t) => {
    const mock = new MockVideoProvider();
    const { jobId } = await mock.submit();
    const res = await mock.check(jobId);
    if (res.status !== "completed") return assert.fail("not completed");
    try {
      execFileSync("ffmpeg", ["-v", "error", "-i", "pipe:0", "-f", "null", "-"], { input: res.clip });
    } catch (error) {
      if ((error as { code?: string }).code === "ENOENT") return t.skip("ffmpeg not available on PATH");
      throw error;
    }
  });
});

describe("mp3DurationSec", () => {
  it("reads the real length whatever the bitrate, and nothing from other bytes", (t) => {
    assert.equal(mp3DurationSec(Buffer.from("not an mp3")), undefined);
    const dir = mkdtempSync(join(tmpdir(), "vf-mp3-"));
    try {
      for (const args of [["-ar", "24000", "-b:a", "64k"], ["-ar", "44100", "-q:a", "4"], ["-ar", "44100", "-b:a", "192k"]]) {
        const file = join(dir, "a.mp3");
        execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "sine=duration=7", ...args, file]);
        const seconds = mp3DurationSec(readFileSync(file)) ?? 0;
        assert.ok(Math.abs(seconds - 7) < 0.15, `${args.join(" ")}: ${seconds}`);
      }
    } catch (error) {
      if ((error as { code?: string }).code !== "ENOENT") throw error;
      t.skip("ffmpeg not available on PATH");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

