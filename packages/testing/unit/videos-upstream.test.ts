// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// AWS SDK commands matched by in-memory fakes
import { InvokeCommand } from "@aws-sdk/client-lambda";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

// Shared types and helpers
import { err, ok, type JsonObject, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime client type
import type { LambdaSendClient } from "@vf/runtime";

// Videos build and archive operations under test
import {
  buildFinalize,
  buildLoadContext,
  buildSceneAssets,
  loadChannelAndPitch,
  resolveArtStyle,
  verifyPitchApproved,
  type BuildDeps,
} from "@vf/videos/infrastructure/build/build.ops";
import { sceneAssetKey } from "@vf/videos/infrastructure/build/assetKeys.helper";
import { archiveVideo, type DriveDeps } from "@vf/videos/infrastructure/drive/drive.ops";
import { workKey } from "@vf/videos/domain/keys.domain";
import type { RawScene } from "@vf/videos/domain/video.domain";

const CHANNEL_ID = "01HZX3K5N8Q2R4T6V8W0Y1Z3A5";
const VIDEO_ID = "01HZX3K5N8Q2R4T6V8W0Y1Z3B6";
const STYLE_ID = "01HZX3K5N8Q2R4T6V8W0Y1Z3C7";
const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-1", stage: "dev" };

const BASE_CHANNEL = {
  id: CHANNEL_ID,
  name: "Deep Space",
  language: "en",
  status: "active",
  bibleStatus: "approved",
  artStyleId: STYLE_ID,
  bible: {
    tone: "calm",
    titleRules: [],
    thumbnailRules: [],
    length: { minMinutes: 8, maxMinutes: 12 },
    artStyle: { basePrompt: "fallback ink style", negativePrompt: "watermark" },
  },
};

const BASE_PITCH = {
  title: "Why Apollo Went Silent",
  status: "approved",
  brief: { angle: "mystery" },
  source: "ai",
  thumbText: "SILENT",
};

const BASE_STYLE = {
  id: STYLE_ID,
  name: "Ink",
  basePrompt: "editorial ink",
  negativePrompt: "blur",
  palette: ["#112233"],
  aspectRatio: "16:9",
};

interface CalleeCall {
  fn: string;
  op: string;
  payload: JsonObject;
}

// Create a fake LambdaSendClient that logs every cross-service invocation and answers from a map
function makeLambda(
  respond: (op: string, payload: JsonObject, fn: string) => LayerResponse<object | string | number | boolean | null>,
): { client: LambdaSendClient; calls: CalleeCall[] } {
  const calls: CalleeCall[] = [];
  const client: LambdaSendClient = {
    async send(cmd: object) {
      assert.ok(cmd instanceof InvokeCommand);
      const fn = String(cmd.input.FunctionName ?? "");
      const body = JSON.parse(Buffer.from(cmd.input.Payload as Uint8Array).toString("utf8")) as {
        op: string;
        payload: JsonObject;
      };
      calls.push({ fn, op: body.op, payload: body.payload });
      const res = respond(body.op, body.payload, fn);
      return { Payload: Buffer.from(JSON.stringify(res), "utf8") };
    },
  };
  return { client, calls };
}

function makeDeps(options: {
  lambda: LambdaSendClient;
  s3Objects?: Map<string, Buffer | string>;
  fetchImpl?: typeof fetch;
  video?: JsonObject;
  speechCalls?: Array<{ voice: string; text: string }>;
  imageCalls?: string[];
}): BuildDeps {
  const s3Objects = options.s3Objects ?? new Map<string, Buffer | string>();
  const missing = (key: string) => Object.assign(new Error(`missing ${key}`), { name: "NotFound", $metadata: { httpStatusCode: 404 } });
  const doc = {
    async send(cmd: object) {
      if (cmd instanceof GetCommand) {
        if (cmd.input.TableName === "videos") {
          return {
            Item: {
              owner: "owner-1",
              channelId: CHANNEL_ID,
              id: VIDEO_ID,
              pitchId: VIDEO_ID,
              status: "preparing",
              steps: {},
              costs: {},
              reviewComments: [],
              createdAt: 1,
              timestamp: 1,
              lastEditor: "workflow",
              ...options.video,
            },
          };
        }
        throw new Error(`unexpected table read: ${cmd.input.TableName}`);
      }
      if (cmd instanceof UpdateCommand) return { Attributes: { ...(options.video ?? {}) } };
      throw new Error("unexpected doc command");
    },
  };
  const s3 = {
    async send(cmd: object) {
      if (cmd instanceof GetObjectCommand) {
        const val = s3Objects.get(cmd.input.Key ?? "");
        if (val === undefined) throw missing(cmd.input.Key ?? "");
        return {
          Body: {
            transformToString: async () => (typeof val === "string" ? val : val.toString("utf8")),
            transformToByteArray: async () => new Uint8Array(Buffer.from(val)),
          },
        };
      }
      if (cmd instanceof HeadObjectCommand) {
        const val = s3Objects.get(cmd.input.Key ?? "");
        if (val === undefined) throw missing(cmd.input.Key ?? "");
        return { ETag: '"e1"', ContentLength: Buffer.byteLength(val), ContentType: "application/octet-stream" };
      }
      if (cmd instanceof PutObjectCommand) {
        s3Objects.set(cmd.input.Key ?? "", (cmd.input.Body as Buffer | Uint8Array | string) ? Buffer.from(cmd.input.Body as Uint8Array) : "");
        return {};
      }
      throw new Error("unexpected s3 command");
    },
  };
  return {
    doc: doc as object as BuildDeps["doc"],
    s3: s3 as object as BuildDeps["s3"],
    ssm: { send: async () => ({}) } as object as BuildDeps["ssm"],
    sfn: {} as BuildDeps["sfn"],
    events: {} as BuildDeps["events"],
    stage: "dev",
    ownerId: "owner-1",
    lambda: options.lambda,
    videoTable: "videos",
    assetsBucket: "videos-bucket",
    busName: "bus",
    stateMachineArn: "arn:aws:states:eu-west-1:123456789012:stateMachine:vf-dev-build-video",
    fetch: options.fetchImpl ?? globalThis.fetch,
    providersFactory: (() => ({
      chat: {
        async complete() {
          return {
            data: JSON.stringify({ title: "T", description: "D", tags: ["a"], thumbText: "SILENT" }),
            usage: { usd: 0.01, inputTokens: 1, outputTokens: 1 },
          };
        },
      },
      image: {
        async generate(req: { prompt: string }) {
          options.imageCalls?.push(req.prompt);
          return { data: Buffer.from("generated-png"), usage: { usd: 0.02 } };
        },
      },
      speech: {
        async synthesize(req: { voice: string; text: string }) {
          options.speechCalls?.push({ voice: req.voice, text: req.text });
          return { data: Buffer.from("generated-mp3"), usage: { usd: 0.01 } };
        },
      },
    })) as object as BuildDeps["providersFactory"],
  };
}

describe("videos upstream service isolation", () => {
  it("buildLoadContext reads status and bibleStatus through channel.get", async () => {
    const { client, calls } = makeLambda((op) => {
      if (op === "channel.get") return ok(BASE_CHANNEL);
      return err("Upstream", `unexpected op ${op}`);
    });
    const res = await buildLoadContext(makeDeps({ lambda: client }), { channelId: CHANNEL_ID }, ctx);
    assert.deepEqual(res, ok({ status: "active", bibleStatus: "approved" }));
    assert.equal(calls.length, 1);
    assert.equal(calls[0]?.op, "channel.get");
    assert.deepEqual(calls[0]?.payload, { id: CHANNEL_ID });
    assert.ok(calls[0]?.fn.includes("channels-internal"));
  });

  it("verifyPitchApproved reads status through pitch.get", async () => {
    const { client, calls } = makeLambda((op) => {
      if (op === "pitch.get") return ok({ ...BASE_PITCH, status: "pending_review" });
      return err("Upstream", `unexpected op ${op}`);
    });
    const res = await verifyPitchApproved(makeDeps({ lambda: client }), { channelId: CHANNEL_ID, pitchId: VIDEO_ID }, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Conflict");
    assert.equal(calls[0]?.op, "pitch.get");
    assert.deepEqual(calls[0]?.payload, { channelId: CHANNEL_ID, id: VIDEO_ID });
    assert.ok(calls[0]?.fn.includes("pitches-internal"));
  });

  it("loadChannelAndPitch and resolveArtStyle go through channel.get, pitch.get, and style.get", async () => {
    const { client, calls } = makeLambda((op) => {
      if (op === "channel.get") return ok(BASE_CHANNEL);
      if (op === "pitch.get") return ok(BASE_PITCH);
      if (op === "style.get") return ok(BASE_STYLE);
      return err("Upstream", `unexpected op ${op}`);
    });
    const deps = makeDeps({ lambda: client });
    const loaded = await loadChannelAndPitch(deps, { channelId: CHANNEL_ID, videoId: VIDEO_ID }, ctx);
    assert.equal(loaded.ok, true);
    if (!loaded.ok) return;
    const style = await resolveArtStyle(deps, loaded.data.channel, ctx);
    assert.deepEqual(style, ok({ basePrompt: "editorial ink", negativePrompt: "blur" }));
    assert.deepEqual(
      calls.map((c) => c.op),
      ["channel.get", "pitch.get", "style.get"],
    );
  });

  it("downloads the approved pitch thumbnail from thumbnailUrl into the videos bucket", async () => {
    const s3Objects = new Map<string, Buffer | string>();
    s3Objects.set(workKey(CHANNEL_ID, VIDEO_ID, "script.json"), JSON.stringify({ hook: "Hook.", body: "Body." }));
    s3Objects.set(workKey(CHANNEL_ID, VIDEO_ID, "scenes.json"), "[]");
    const pngBytes = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
    const fetchedUrls: string[] = [];
    const imageCalls: string[] = [];
    const { client } = makeLambda((op) => {
      if (op === "ai.resolve") return ok({ model: { provider: "mock", model: "m", params: {} } });
      if (op === "channel.get") return ok(BASE_CHANNEL);
      if (op === "pitch.get") {
        return ok({ ...BASE_PITCH, thumbnailUrl: "https://pitches-bucket.s3.amazonaws.com/pitches/c/p/thumb.png?sig=abc" });
      }
      return err("Upstream", `unexpected op ${op}`);
    });
    const deps = makeDeps({
      lambda: client,
      s3Objects,
      imageCalls,
      fetchImpl: (async (url: string | URL | Request) => {
        fetchedUrls.push(String(url));
        return new Response(pngBytes, { status: 200, headers: { "content-type": "image/png" } });
      }) as typeof fetch,
    });
    const res = await buildFinalize(deps, { channelId: CHANNEL_ID, videoId: VIDEO_ID }, ctx);
    assert.equal(res.ok, true);
    assert.equal(fetchedUrls.length, 1);
    assert.equal(imageCalls.length, 0);
    assert.deepEqual(Buffer.from(s3Objects.get(`videos/${CHANNEL_ID}/${VIDEO_ID}/thumb.png`) as Buffer), pngBytes);
  });

  it("uses channel.voiceId and falls back to onyx when missing", async () => {
    const scene: RawScene = {
      no: 1,
      chapter: 1,
      revision: 0,
      speech: "Hello world.",
      overlayText: "",
      visual: "image",
      visualPrompt: "Stars",
      estSeconds: 2,
    };
    const voices: string[] = [];
    for (const voiceId of ["nova", undefined]) {
      const s3Objects = new Map<string, Buffer | string>();
      s3Objects.set(workKey(CHANNEL_ID, VIDEO_ID, "scenes.json"), JSON.stringify([scene]));
      const { client } = makeLambda((op) => {
        if (op === "ai.resolve") return ok({ model: { provider: "mock", model: "m", params: {} } });
        if (op === "channel.get") return ok({ ...BASE_CHANNEL, ...(voiceId ? { voiceId } : {}) });
        return err("Upstream", `unexpected op ${op}`);
      });
      const speechCalls: Array<{ voice: string; text: string }> = [];
      const deps = makeDeps({ lambda: client, s3Objects, speechCalls });
      const res = await buildSceneAssets(deps, { channelId: CHANNEL_ID, videoId: VIDEO_ID, no: 1 }, ctx);
      assert.equal(res.ok, true);
      voices.push(speechCalls[0]?.voice ?? "");
    }
    assert.deepEqual(voices, ["nova", "onyx"]);
  });

  it("Upstream error fails the step as retryable and rerun skips assets already in S3", async () => {
    const scene: RawScene = {
      no: 1,
      chapter: 1,
      revision: 0,
      speech: "Hello world.",
      overlayText: "",
      visual: "image",
      visualPrompt: "Stars",
      estSeconds: 2,
    };
    const s3Objects = new Map<string, Buffer | string>();
    s3Objects.set(workKey(CHANNEL_ID, VIDEO_ID, "scenes.json"), JSON.stringify([scene]));
    // First attempt: ai.resolve returns Upstream
    const failLambda = makeLambda(() => err("Upstream", "ai unavailable"));
    const failed = await buildSceneAssets(makeDeps({ lambda: failLambda.client, s3Objects }), { channelId: CHANNEL_ID, videoId: VIDEO_ID, no: 1 }, ctx);
    assert.equal(failed.ok, false);
    if (!failed.ok) assert.equal(failed.error.type, "Upstream");

    // Pre-populate both image and audio in S3 and rerun
    s3Objects.set(sceneAssetKey(CHANNEL_ID, VIDEO_ID, scene, "image"), Buffer.from("img"));
    s3Objects.set(sceneAssetKey(CHANNEL_ID, VIDEO_ID, scene, "tts"), Buffer.from("mp3"));
    const imageCalls: string[] = [];
    const speechCalls: Array<{ voice: string; text: string }> = [];
    const okLambda = makeLambda((op) => {
      if (op === "ai.resolve") return ok({ model: { provider: "mock", model: "m", params: {} } });
      if (op === "channel.get") return ok(BASE_CHANNEL);
      return err("Upstream", `unexpected op ${op}`);
    });
    const rerun = await buildSceneAssets(
      makeDeps({ lambda: okLambda.client, s3Objects, imageCalls, speechCalls }),
      { channelId: CHANNEL_ID, videoId: VIDEO_ID, no: 1 },
      ctx,
    );
    assert.deepEqual(rerun, ok({ no: 1, pending: false }));
    assert.equal(imageCalls.length, 0);
    assert.equal(speechCalls.length, 0);
  });

  it("archiveVideo skips with a reason when Drive is not connected or token fails", async () => {
    const cases: Array<{ label: string; token: LayerResponse<object> }> = [
      { label: "not connected", token: ok({ connected: false }) },
      { label: "invalid_grant", token: err("Upstream", "Google Drive link expired (invalid_grant)") },
      { label: "upstream outage", token: err("Upstream", "account temporarily unavailable") },
    ];
    for (const c of cases) {
      const { client } = makeLambda((op) => {
        if (op === "secret.driveAccessToken") return c.token;
        return err("Upstream", `unexpected op ${op}`);
      });
      const baseDeps = makeDeps({ lambda: client });
      const driveDeps: DriveDeps = {
        doc: baseDeps.doc,
        s3: baseDeps.s3,
        videoTable: "videos",
        assetsBucket: "videos-bucket",
        fetch: globalThis.fetch,
        stage: "dev",
        lambda: client,
      };
      const res = await archiveVideo(driveDeps, { channelId: CHANNEL_ID, videoId: VIDEO_ID });
      assert.equal(res.ok, true, c.label);
      if (res.ok) {
        assert.equal(res.data.pending, false, c.label);
        assert.equal(res.data.skipped, true, c.label);
        assert.ok(typeof res.data.reason === "string" && res.data.reason.length > 0, c.label);
      }
    }
  });
});
