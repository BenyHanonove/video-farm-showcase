// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// AWS SDK commands for fake client dispatch
import { InvokeCommand } from "@aws-sdk/client-lambda";
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { GetParameterCommand } from "@aws-sdk/client-ssm";

// Videos infrastructure under test
import {
  assertWithinCap,
  buildEnqueueRender,
  buildListScenes,
  buildLoadManifestInputs,
  buildSceneAssets,
  recordStepCost,
  s3ObjectExists,
  type BuildDeps,
} from "@vf/videos/infrastructure/build/build.ops";
import { sceneAssetKey } from "@vf/videos/infrastructure/build/assetKeys.helper";
import type { CostEntry, RawScene } from "@vf/videos/domain/video.domain";
import type { JsonObject, JsonValue } from "@vf/shared/json/index";
import { ok, type RequestContext } from "@vf/shared";

interface FakeStore {
  s3Objects: Map<string, Buffer | string>;
  costEntries: CostEntry[];
  steps: Record<string, JsonValue | object>;
}

function createNotFoundError(key: string): Error {
  const e = new Error(`NotFound: ${key}`);
  e.name = "NotFound";
  (e as Error & { $metadata?: { httpStatusCode: number } }).$metadata = { httpStatusCode: 404 };
  return e;
}

function makeFakeDeps(
  store: FakeStore,
  options: {
    imageGenerate?: (prompt: string) => Promise<{ data: Buffer; usage: { usd: number } }>;
    speechSynthesize?: (text: string) => Promise<{ data: Buffer; usage: { usd: number } }>;
  } = {},
): BuildDeps {
  const doc = {
    async send(cmd: object) {
      if (cmd instanceof GetCommand) {
        const table = cmd.input.TableName;
        if (table === "VF-Dev-Model") {
          return { Item: { provider: "mock", model: "mock-model", params: {} } };
        }
        if (table === "VF-Dev-Video") {
          return {
            Item: {
              owner: "owner-1",
              channelId: cmd.input.Key?.channelId,
              id: cmd.input.Key?.id,
              pitchId: cmd.input.Key?.id,
              status: "preparing",
              costs: Object.fromEntries(store.costEntries.map((e) => [e.key ?? "", e])),
              steps: { ...store.steps },
              reviewComments: [],
              createdAt: 1000,
              timestamp: 1000,
              lastEditor: "workflow",
            },
          };
        }
        return { Item: undefined };
      }
      if (cmd instanceof UpdateCommand) {
        const values = cmd.input.ExpressionAttributeValues ?? {};
        const names = cmd.input.ExpressionAttributeNames ?? {};
        const entry = values[":entry"] as CostEntry | undefined;
        if (entry && typeof names["#k"] === "string") {
          const idx = store.costEntries.findIndex((e) => e.key === names["#k"]);
          if (idx >= 0) store.costEntries[idx] = entry;
          else store.costEntries.push(entry);
        }
        const stepKey = names["#s"];
        if (typeof stepKey === "string" && values[":state"] !== undefined) {
          store.steps[stepKey] = values[":state"];
        }
        return {};
      }
      throw new Error(`Unexpected doc command: ${String(cmd)}`);
    },
  };

  const s3 = {
    async send(cmd: object) {
      if (cmd instanceof GetObjectCommand) {
        const key = cmd.input.Key ?? "";
        const val = store.s3Objects.get(key);
        if (val === undefined) throw createNotFoundError(key);
        return {
          Body: {
            async transformToString() {
              return typeof val === "string" ? val : val.toString("utf8");
            },
          },
        };
      }
      if (cmd instanceof HeadObjectCommand) {
        const key = cmd.input.Key ?? "";
        if (!store.s3Objects.has(key)) throw createNotFoundError(key);
        return {};
      }
      if (cmd instanceof PutObjectCommand) {
        const key = cmd.input.Key ?? "";
        store.s3Objects.set(key, (cmd.input.Body as Buffer | string) ?? "");
        return {};
      }
      throw new Error(`Unexpected s3 command: ${String(cmd)}`);
    },
  };

  const ssm = {
    async send(cmd: object) {
      if (cmd instanceof GetParameterCommand) {
        return { Parameter: { Value: JSON.stringify({ provider: "mock", model: "mock-model" }) } };
      }
      throw new Error(`Unexpected ssm command: ${String(cmd)}`);
    },
  };

  return {
    doc: doc as object as BuildDeps["doc"],
    s3: s3 as object as BuildDeps["s3"],
    ssm: ssm as object as BuildDeps["ssm"],
    sfn: {} as BuildDeps["sfn"],
    events: {} as BuildDeps["events"],
    stage: "dev",
    ownerId: "owner-1",
    lambda: {
      async send(cmd: object) {
        if (!(cmd instanceof InvokeCommand)) throw new Error("unexpected lambda command");
        const body = JSON.parse(Buffer.from(cmd.input.Payload as Uint8Array).toString("utf8")) as { op: string };
        const respond = (res: object) => ({ Payload: Buffer.from(JSON.stringify(res), "utf8") });
        if (body.op === "ai.resolve") return respond(ok({ model: { provider: "mock", model: "mock-model", params: {} } }));
        if (body.op === "channel.get") {
          return respond(
            ok({
              id: "ch-1",
              name: "Test",
              language: "en",
              status: "active",
              bibleStatus: "approved",
              artStyleId: "01HZX3K5N8Q2R4T6V8W0Y1Z3C7",
            }),
          );
        }
        return respond(ok({}));
      },
    },
    videoTable: "VF-Dev-Video",
    assetsBucket: "vf-dev-assets",
    busName: "vf-dev-bus",
    stateMachineArn: "arn:aws:states:eu-west-1:123456789012:stateMachine:vf-dev-build-video",
    providersFactory: () =>
      ({
        chat: {
          async complete() {
            throw new Error("chat not used in buildGenerateAssets");
          },
        },
        image: {
          async generate(req: { prompt: string }) {
            if (options.imageGenerate) return options.imageGenerate(req.prompt);
            return { data: Buffer.from(`png:${req.prompt}`), usage: { usd: 0.04 } };
          },
        },
        speech: {
          async synthesize(req: { text: string }) {
            if (options.speechSynthesize) return options.speechSynthesize(req.text);
            return { data: Buffer.from(`mp3:${req.text}`), usage: { usd: 0.02 } };
          },
        },
      }) as object as ReturnType<NonNullable<BuildDeps["providersFactory"]>>,
  };
}

// What the workflow Map state does: run every scene, report failure if any scene failed
async function buildGenerateAssets(
  deps: BuildDeps,
  input: { channelId: string; videoId: string },
): Promise<{ ok: boolean }> {
  const listed = await buildListScenes(deps, input);
  if (!listed.ok) return { ok: false };
  let allOk = true;
  for (const { no } of listed.data.scenes) {
    try {
      const res = await buildSceneAssets(deps, { ...input, no });
      if (!res.ok) allOk = false;
    } catch {
      allOk = false;
    }
  }
  return { ok: allOk };
}

// Image and narration key of scene `no` for the fixture scenes
function keyOf(channelId: string, videoId: string, no: number, kind: "image" | "tts"): string {
  return sceneAssetKey(channelId, videoId, makeScenes(no)[no - 1]!, kind);
}

function makeScenes(count: number): RawScene[] {
  return Array.from({ length: count }, (_, i) => ({
    no: i + 1,
    speech: `Narration for scene ${i + 1}`,
    overlayText: `SCENE ${i + 1}`,
    visual: "image" as const,
    visualPrompt: `Prompt for scene ${i + 1}`,
    estSeconds: 8,
  }));
}

describe("R6 idempotent asset generation and cost upsert", () => {
  it("s3ObjectExists reads 403 as absent and rethrows other errors", async () => {
    const forbidden = Object.assign(new Error("denied"), { name: "Forbidden", $metadata: { httpStatusCode: 403 } });
    const slow = Object.assign(new Error("slow"), { name: "SlowDown" });
    const mk = (e: Error) => ({ send: async () => { throw e; } }) as object as BuildDeps["s3"];
    assert.equal(await s3ObjectExists(mk(forbidden), "b", "k"), false);
    await assert.rejects(() => s3ObjectExists(mk(slow), "b", "k"), /slow/);
  });

  it("narrates with the user's selected voice over the channel voice", async () => {
    const channelId = "01HZX3K5N8Q2R4T6V8W0Y1Z3A5";
    const store: FakeStore = {
      s3Objects: new Map([[`work/${channelId}/vid-v/scenes.json`, JSON.stringify(makeScenes(1))]]),
      costEntries: [],
      steps: {},
    };
    const requests: Array<{ voice: string; params?: JsonObject }> = [];
    const base = makeFakeDeps(store);
    const bundle = base.providersFactory!("mock");
    const deps: BuildDeps = {
      ...base,
      lambda: {
        async send(cmd: object) {
          if (!(cmd instanceof InvokeCommand)) throw new Error("unexpected lambda command");
          const body = JSON.parse(Buffer.from(cmd.input.Payload as Uint8Array).toString("utf8")) as { op: string; payload: JsonObject };
          const respond = (res: object) => ({ Payload: Buffer.from(JSON.stringify(res), "utf8") });
          if (body.op === "ai.resolve" && body.payload.step === "voice") {
            return respond(ok({ model: { provider: "mock", model: "v/tts", params: { voice: "Dennis" } } }));
          }
          if (body.op === "ai.resolve") {
            return respond(ok({ model: { provider: "mock", model: "mock-model", params: {} } }));
          }
          if (body.op === "channel.get") {
            return respond(
              ok({
                id: channelId,
                name: "Test",
                language: "en",
                status: "active",
                bibleStatus: "approved",
                artStyleId: "01HZX3K5N8Q2R4T6V8W0Y1Z3C7",
                voiceId: "onyx",
              }),
            );
          }
          return respond(ok({}));
        },
      },
      providersFactory: () => ({
        ...bundle,
        speech: {
          async synthesize(req) {
            requests.push(req);
            return bundle.speech.synthesize(req);
          },
        },
      }),
    };
    const res = await buildSceneAssets(deps, { channelId, videoId: "vid-v", no: 1 }, {
      ownerId: "owner-1",
    } as RequestContext);
    assert.equal(res.ok, true);
    assert.equal(requests[0]!.voice, "Dennis");
    assert.deepEqual(requests[0]!.params, { voice: "Dennis" });
  });

  it("stores each image with the content type of its bytes", async () => {
    const types: string[] = [];
    for (const bytes of [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], [0xff, 0xd8, 0xff, 0xe0]]) {
      const store: FakeStore = {
        s3Objects: new Map([["work/ch-1/vid-c/scenes.json", JSON.stringify(makeScenes(1))]]),
        costEntries: [],
        steps: {},
      };
      const deps = makeFakeDeps(store, {
        imageGenerate: async () => ({ data: Buffer.from(bytes), usage: { usd: 0.01 } }),
      });
      const s3 = deps.s3 as object as { send(c: object): Promise<object> };
      const spy = {
        async send(cmd: object) {
          if (cmd instanceof PutObjectCommand && cmd.input.Key?.endsWith(".png")) types.push(cmd.input.ContentType!);
          return s3.send(cmd);
        },
      };
      await buildSceneAssets({ ...deps, s3: spy as object as BuildDeps["s3"] }, { channelId: "ch-1", videoId: "vid-c", no: 1 });
    }
    assert.deepEqual(types, ["image/png", "image/jpeg"]);
  });

  it("a changed visualPrompt regenerates only the image under a new key", async () => {
    const scenes = makeScenes(2);
    const oldImage = sceneAssetKey("ch-1", "vid-9", scenes[0]!, "image");
    const oldAudio = sceneAssetKey("ch-1", "vid-9", scenes[0]!, "tts");
    const changed = [{ ...scenes[0]!, visualPrompt: "A brand new prompt" }, scenes[1]!];
    const store: FakeStore = {
      s3Objects: new Map<string, Buffer | string>([
        ["work/ch-1/vid-9/scenes.json", JSON.stringify(changed)],
        [oldImage, "old"],
        [oldAudio, "old"],
        [sceneAssetKey("ch-1", "vid-9", scenes[1]!, "image"), "old"],
        [sceneAssetKey("ch-1", "vid-9", scenes[1]!, "tts"), "old"],
      ]),
      costEntries: [],
      steps: {},
    };
    const prompts: string[] = [];
    let speech = 0;
    const deps = makeFakeDeps(store, {
      async imageGenerate(prompt) {
        prompts.push(prompt);
        return { data: Buffer.from(prompt), usage: { usd: 0.01 } };
      },
      async speechSynthesize(text) {
        speech += 1;
        return { data: Buffer.from(text), usage: { usd: 0.01 } };
      },
    });
    const res = await buildGenerateAssets(deps, { channelId: "ch-1", videoId: "vid-9" });
    assert.equal(res.ok, true);
    assert.deepEqual(prompts, ["A brand new prompt"]);
    assert.equal(speech, 0);
  });

  it("second run of buildGenerateAssets makes zero provider calls when all S3 objects exist", async () => {
    const store: FakeStore = {
      s3Objects: new Map([
        ["work/ch-1/vid-1/scenes.json", JSON.stringify(makeScenes(3))],
      ]),
      costEntries: [],
      steps: {},
    };
    let imageCalls = 0;
    let speechCalls = 0;
    const deps = makeFakeDeps(store, {
      async imageGenerate(prompt) {
        imageCalls += 1;
        return { data: Buffer.from(`png:${prompt}`), usage: { usd: 0.04 } };
      },
      async speechSynthesize(text) {
        speechCalls += 1;
        return { data: Buffer.from(`mp3:${text}`), usage: { usd: 0.02 } };
      },
    });

    const first = await buildGenerateAssets(deps, { channelId: "ch-1", videoId: "vid-1" });
    assert.equal(first.ok, true);
    assert.equal(imageCalls, 3);
    assert.equal(speechCalls, 3);
    assert.equal(store.costEntries.length, 6);

    // Reset counters and run a second time: all S3 objects exist, so zero provider calls
    imageCalls = 0;
    speechCalls = 0;
    const second = await buildGenerateAssets(deps, { channelId: "ch-1", videoId: "vid-1" });
    assert.equal(second.ok, true);
    assert.equal(imageCalls, 0);
    assert.equal(speechCalls, 0);
    assert.equal(store.costEntries.length, 6);
  });

  it("assets bought again after they expired add to the total and count against the cap", async () => {
    const store: FakeStore = { s3Objects: new Map(), costEntries: [], steps: {} };
    let usd = 3;
    const deps = makeFakeDeps(store, { imageGenerate: async () => ({ data: Buffer.from("png"), usage: { usd } }) });
    const video = { channelId: "ch-1", videoId: "vid-1" };
    const file = "work/ch-1/vid-1/scenes.json";
    const scenes = JSON.stringify([{ no: 1, speech: "One.", overlayText: "", visual: "image", visualPrompt: "p", estSeconds: 8 }]);
    for (let round = 0; round < 2; round += 1) {
      store.s3Objects = new Map([[file, scenes]]);
      assert.deepEqual(await buildSceneAssets(deps, { ...video, no: 1 }), { ok: true, data: { no: 1, pending: false } });
      usd = 4.97;
    }
    const total = store.costEntries.reduce((sum, entry) => sum + entry.usd, 0);
    assert.deepEqual([store.costEntries.length, Number(total.toFixed(2))], [4, 8.01]);
    const capped = await assertWithinCap(deps, video.channelId, video.videoId);
    assert.equal(capped.ok ? "ok" : capped.error.type, "Policy");
  });

  it("a failure on scene 3 leaves scenes 1-2 costs recorded and a retry only generates scene 3+", async () => {
    const store: FakeStore = {
      s3Objects: new Map([
        ["work/ch-1/vid-2/scenes.json", JSON.stringify(makeScenes(4))],
      ]),
      costEntries: [],
      steps: {},
    };
    let failScene3 = true;
    const generatedImages: string[] = [];
    const generatedAudio: string[] = [];

    const deps = makeFakeDeps(store, {
      async imageGenerate(prompt) {
        if (failScene3 && prompt.includes("scene 3")) {
          throw new Error("Simulated image provider failure on scene 3");
        }
        generatedImages.push(prompt);
        return { data: Buffer.from(`png:${prompt}`), usage: { usd: 0.05 } };
      },
      async speechSynthesize(text) {
        generatedAudio.push(text);
        return { data: Buffer.from(`mp3:${text}`), usage: { usd: 0.01 } };
      },
    });

    const first = await buildGenerateAssets(deps, { channelId: "ch-1", videoId: "vid-2" });
    assert.equal(first.ok, false);

    // Scenes 1, 2, and 4 succeeded (scene 3 image failed, scene 3 audio skipped or succeeded? Only assert 1 & 2 costs present)
    const keysAfterFirst = store.costEntries.map((e) => e.key);
    assert.ok(keysAfterFirst.includes(keyOf("ch-1", "vid-2", 1, "image")));
    assert.ok(keysAfterFirst.includes(keyOf("ch-1", "vid-2", 1, "tts")));
    assert.ok(keysAfterFirst.includes(keyOf("ch-1", "vid-2", 2, "image")));
    assert.ok(keysAfterFirst.includes(keyOf("ch-1", "vid-2", 2, "tts")));
    assert.equal(keysAfterFirst.includes(keyOf("ch-1", "vid-2", 3, "image")), false);

    // Retry with scene 3 fixed
    failScene3 = false;
    generatedImages.length = 0;
    generatedAudio.length = 0;

    const retry = await buildGenerateAssets(deps, { channelId: "ch-1", videoId: "vid-2" });
    assert.equal(retry.ok, true);
    assert.deepEqual(generatedImages, ["Prompt for scene 3"]);
    assert.deepEqual(generatedAudio, ["Narration for scene 3"]);

    const keysAfterRetry = store.costEntries.map((e) => e.key);
    assert.equal(new Set(keysAfterRetry).size, keysAfterRetry.length);
    assert.ok(keysAfterRetry.includes(keyOf("ch-1", "vid-2", 3, "image")));
    assert.equal(store.costEntries.length, 8);
  });

  it("recordStepCost with the same key twice yields one cost entry", async () => {
    const store: FakeStore = {
      s3Objects: new Map(),
      costEntries: [],
      steps: {},
    };
    const deps = makeFakeDeps(store);
    const key = keyOf("ch-1", "vid-3", 1, "image");

    await recordStepCost(deps, {
      channelId: "ch-1",
      videoId: "vid-3",
      step: "image",
      key,
      usd: 0.04,
      provider: "mock",
      model: "img-v1",
      units: 1,
    });
    await recordStepCost(deps, {
      channelId: "ch-1",
      videoId: "vid-3",
      step: "image",
      key,
      usd: 0.06,
      provider: "mock",
      model: "img-v1",
      units: 1,
    });

    assert.equal(store.costEntries.length, 1);
    assert.equal(store.costEntries[0]?.key, key);
    assert.equal(store.costEntries[0]?.usd, 0.06);
  });
});

describe("production minors: manifest duration and stable render jobs (H5 T14)", () => {
  it("estimates narration duration from MP3 ContentLength and falls back to estSeconds when missing", async () => {
    const scenes = makeScenes(2);
    const audio1 = keyOf("ch-1", "vid-m", 1, "tts");
    const store: FakeStore = {
      s3Objects: new Map([["work/ch-1/vid-m/scenes.json", JSON.stringify(scenes)]]),
      costEntries: [],
      steps: {},
    };
    const deps = makeFakeDeps(store);
    const origSend = deps.s3.send.bind(deps.s3);
    deps.s3 = {
      async send(cmd: object) {
        if (cmd instanceof HeadObjectCommand) {
          if (cmd.input.Key === audio1) return { ContentLength: 160_000 };
          return {};
        }
        return origSend(cmd as never);
      },
    } as object as BuildDeps["s3"];

    const res = await buildLoadManifestInputs(deps, { channelId: "ch-1", videoId: "vid-m" });
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.data.scenes[0]?.durationSec, 10);
    assert.equal(res.data.scenes[1]?.durationSec, 8);
  });

  it("buildEnqueueRender uses a deterministic id, attribute_not_exists, tolerates Conflict, and sets expiresAt", async () => {
    const puts: Array<{ item: JsonObject; condition?: string }> = [];
    let call = 0;
    const fakeDoc = {
      async send(cmd: { input?: { Item?: JsonObject; ConditionExpression?: string } }) {
        call += 1;
        puts.push({ item: cmd.input?.Item ?? {}, condition: cmd.input?.ConditionExpression });
        if (call === 2) {
          const e = new Error("exists");
          e.name = "ConditionalCheckFailedException";
          throw e;
        }
        return {};
      },
    };
    const first = await buildEnqueueRender(
      { doc: fakeDoc as never, renderJobTable: "VF-Dev-RenderJob" },
      { channelId: "ch-1", videoId: "vid-1", attempt: 2 },
    );
    const second = await buildEnqueueRender(
      { doc: fakeDoc as never, renderJobTable: "VF-Dev-RenderJob" },
      { channelId: "ch-1", videoId: "vid-1", attempt: 2 },
    );
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    if (!first.ok || !second.ok) return;
    assert.equal(first.data.jobId, second.data.jobId);
    assert.equal(first.data.jobId.length, 26);
    assert.equal(puts[0]?.condition, "attribute_not_exists(id)");
    assert.equal(puts[1]?.condition, "attribute_not_exists(id)");
    assert.equal(typeof puts[0]?.item.expiresAt, "number");
    assert.ok(Number(puts[0]?.item.expiresAt) > Math.floor(Date.now() / 1000));
  });
});
