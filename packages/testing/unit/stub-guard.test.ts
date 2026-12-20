// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts
import { ok, type Invoker, type RequestContext } from "@vf/shared";
import type { JsonObject } from "@vf/shared/json/index";

// Production use cases and stub guard constant under test
import { approveVideoCommand } from "@vf/production/application/commands/video/video.approve";
import { STUB_MARKER } from "@vf/production/application/consts/production.consts";

// Production build operations and response validators under test
import {
  buildFinalize,
  buildPlanScenesDraft,
  buildScript,
  parseFinalizeResponse,
  parseScenesResponse,
  parseScriptResponse,
  type BuildDeps,
} from "@vf/production/infrastructure/build/build.ops";

const ctx: RequestContext = {
  requestId: "req-stub-1",
  ownerId: "owner-1",
  stage: "dev",
};

function makeBuildDeps(overrides: Partial<BuildDeps> & { chatResponse: string }): BuildDeps {
  const docSend = async (cmd: { input?: JsonObject }) => {
    const tableName = String(cmd.input?.TableName ?? "");
    if (tableName === "models") {
      return {
        Item: {
          channelId: "ch-1",
          step: String((cmd.input?.Key as JsonObject | undefined)?.step ?? "script"),
          provider: "mock",
          model: "test-model",
          params: {},
        },
      };
    }
    if (tableName === "channels") {
      return {
        Item: {
          bible: {
            artStyle: { basePrompt: "editorial ink illustration", negativePrompt: "watermark" },
            motifs: [{ promptSnippet: "deep contrast" }],
          },
        },
      };
    }
    return {};
  };

  return {
    doc: { send: docSend } as object as BuildDeps["doc"],
    s3: { send: async () => ({}) } as object as BuildDeps["s3"],
    ssm: { send: async () => ({}) } as object as BuildDeps["ssm"],
    sfn: { send: async () => ({}) } as object as BuildDeps["sfn"],
    events: { send: async () => ({}) } as object as BuildDeps["events"],
    stage: "dev",
    resolveKey: async () => undefined,
    videoTable: "videos",
    channelTable: "channels",
    modelTable: "models",
    pitchTable: "pitches",
    assetsBucket: "assets-bucket",
    busName: "events-bus",
    stateMachineArn: "arn:aws:states:eu-west-1:123456789012:stateMachine:vf-dev-build-video",
    providersFactory: () => ({
      chat: {
        complete: async () => ({
          data: overrides.chatResponse,
          usage: { usd: 0.01, inputTokens: 100, outputTokens: 50 },
        }),
      },
      image: {
        generate: async () => ({
          data: new Uint8Array([0x89, 0x50, 0x4e, 0x47]),
          usage: { usd: 0.02, images: 1 },
        }),
      },
      speech: {
        synthesize: async () => ({
          data: new Uint8Array([0xff, 0xfb]),
          usage: { usd: 0.01, chars: 10 },
        }),
      },
    }),
    ...overrides,
  };
}

describe("stub honesty guardrails", () => {
  it("exports STUB_MARKER constant", () => {
    assert.equal(STUB_MARKER, "VF_RENDER_STUB_MP4");
  });

  it("approveVideo rejects stub render output", async () => {
    let approveCalled = false;
    const invoker: Invoker = {
      async call(_target, op) {
        if (op === "videoRepo.getById") {
          return ok({
            id: "v-stub",
            channelId: "ch-1",
            pitchId: "p-1",
            status: "awaiting_approval",
            manifestKey: `videos/ch-1/v-stub/${STUB_MARKER}.json`,
            package: {
              title: "Stub Video",
              description: "Test",
              tags: [],
              thumbKey: "thumb.png",
              thumbText: "STUB",
              videoKey: `videos/ch-1/v-stub/render/${STUB_MARKER}.mp4`,
            },
            steps: {},
            costEntries: [],
            totalCostUsd: 0,
            reviewComments: [],
            createdAt: 1,
            timestamp: 10,
          }) as never;
        }
        if (op === "videoRepo.approve") {
          approveCalled = true;
          return ok({ id: "v-stub", channelId: "ch-1", status: "approved" }) as never;
        }
        return ok({ published: true }) as never;
      },
    };

    const res = await approveVideoCommand(invoker, { id: "v-stub", timestamp: 10 }, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Conflict");
      assert.equal(res.error.message, "video contains stub render output");
    }
    assert.equal(approveCalled, false);
  });

  it("parseScriptResponse returns Upstream error on malformed JSON", () => {
    const badJson = parseScriptResponse("{not valid json");
    assert.equal(badJson.ok, false);
    if (!badJson.ok) assert.equal(badJson.error.type, "Upstream");

    const missingFields = parseScriptResponse(JSON.stringify({ hook: "only hook" }));
    assert.equal(missingFields.ok, false);
    if (!missingFields.ok) assert.equal(missingFields.error.type, "Upstream");

    const valid = parseScriptResponse(JSON.stringify({ hook: "A compelling opening hook.", body: "Full script body text." }));
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.data.hook, "A compelling opening hook.");
      assert.equal(valid.data.body, "Full script body text.");
    }
  });

  it("parseScenesResponse returns Upstream error on malformed output", () => {
    const badJson = parseScenesResponse("not-json");
    assert.equal(badJson.ok, false);
    if (!badJson.ok) assert.equal(badJson.error.type, "Upstream");

    const empty = parseScenesResponse(JSON.stringify({ scenes: [] }));
    assert.equal(empty.ok, false);
    if (!empty.ok) assert.equal(empty.error.type, "Upstream");
  });

  it("parseFinalizeResponse returns Upstream error on malformed output", () => {
    const badJson = parseFinalizeResponse("{{{");
    assert.equal(badJson.ok, false);
    if (!badJson.ok) assert.equal(badJson.error.type, "Upstream");

    const missingTitle = parseFinalizeResponse(JSON.stringify({ description: "desc", tags: ["a"], thumbText: "HI" }));
    assert.equal(missingTitle.ok, false);
    if (!missingTitle.ok) assert.equal(missingTitle.error.type, "Upstream");
  });

  it("buildScript uses model output instead of hardcoded hook", async () => {
    const deps = makeBuildDeps({
      chatResponse: JSON.stringify({
        hook: "At dawn, the deep-sea cable suddenly stopped carrying light.",
        body: "Oceanographers traced the disruption across three submarine trenches.",
      }),
    });
    const res = await buildScript(deps, { channelId: "ch-1", videoId: "v-1" });
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.hook, "At dawn, the deep-sea cable suddenly stopped carrying light.");
      assert.equal(res.data.body, "Oceanographers traced the disruption across three submarine trenches.");
    }
  });

  it("buildFinalize uses model title not hardcoded", async () => {
    let savedPkg: JsonObject | undefined;
    const deps = makeBuildDeps({
      chatResponse: JSON.stringify({
        title: "The Forgotten Subsea Cable Outage",
        description: "How a single anchor severed global traffic.\n\nThis content is AI-assisted.",
        tags: ["engineering", "history"],
        thumbText: "CABLE DOWN",
      }),
    });
    const origSend = deps.doc.send;
    deps.doc = {
      send: async (cmd: { input?: JsonObject; constructor?: { name?: string } }) => {
        const values = cmd.input?.ExpressionAttributeValues as JsonObject | undefined;
        if (values && ":pkg" in values) {
          savedPkg = values[":pkg"] as JsonObject;
        }
        return origSend(cmd as never);
      },
    } as object as BuildDeps["doc"];

    const res = await buildFinalize(deps, { channelId: "ch-1", videoId: "v-1" });
    assert.equal(res.ok, true);
    assert.ok(savedPkg);
    assert.equal(savedPkg.title, "The Forgotten Subsea Cable Outage");
    assert.equal(savedPkg.thumbText, "CABLE DOWN");
    assert.deepEqual(savedPkg.tags, ["engineering", "history"]);
    assert.ok(!String(savedPkg.title).includes("Mars Polar Lander"));
  });

  it("buildPlanScenes returns as many scenes as the model produced", async () => {
    const modelScenes = [
      { no: 1, narration: "Scene one.", overlayText: "01", imagePrompt: "cargo ship", estSeconds: 7 },
      { no: 2, narration: "Scene two.", overlayText: "02", imagePrompt: "sonar screen", estSeconds: 9 },
      { no: 3, narration: "Scene three.", overlayText: "03", imagePrompt: "fiber optic core", estSeconds: 10 },
      { no: 4, narration: "Scene four.", overlayText: "04", imagePrompt: "control room", estSeconds: 8 },
    ];
    const deps = makeBuildDeps({
      chatResponse: JSON.stringify({ scenes: modelScenes }),
    });
    const res = await buildPlanScenesDraft(deps, { channelId: "ch-1", videoId: "v-1" }, ctx);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.rawScenes.length, 4);
      assert.equal(res.data.rawScenes[3]?.narration, "Scene four.");
    }
  });
});
