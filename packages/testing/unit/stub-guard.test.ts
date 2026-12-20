// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts
import { ok, type Invoker, type RequestContext } from "@vf/shared";
import type { JsonObject } from "@vf/shared/json/index";

// Production use cases and stub guard constant under test
import { approveVideoCommand } from "@vf/production/application/commands/video/video.approve";
import { STUB_MARKER } from "@vf/production/application/consts/production.consts";
import { CHANNEL, makeBuildWorld, VIDEO } from "@vf/testing/unit/support/buildWorld.helper";

// Production build operations and response validators under test
import {
  buildFinalize,
  buildPlanScenesDraft,
  buildScript,
  parseFinalizeResponse,
  parseScenesResponse,
  parseScriptResponse,
} from "@vf/production/infrastructure/build/build.ops";

const ctx: RequestContext = {
  requestId: "req-stub-1",
  ownerId: "owner-1",
  stage: "dev",
};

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
            costs: {},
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
    const world = makeBuildWorld({
      chat: () =>
        JSON.stringify({
          hook: "At dawn, the deep-sea cable suddenly stopped carrying light.",
          body: "Oceanographers traced the disruption across three submarine trenches.",
        }),
      s3: { [`work/${CHANNEL}/${VIDEO}/research.json`]: JSON.stringify({ title: "t", notes: "n" }) },
    });
    const res = await buildScript(world.deps, { channelId: CHANNEL, videoId: VIDEO }, ctx);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.hook, "At dawn, the deep-sea cable suddenly stopped carrying light.");
      assert.equal(res.data.body, "Oceanographers traced the disruption across three submarine trenches.");
    }
  });

  it("buildFinalize uses model title not hardcoded", async () => {
    const world = makeBuildWorld({
      chat: () =>
        JSON.stringify({
          title: "The Forgotten Subsea Cable Outage",
          description: "How a single anchor severed global traffic.\n\nThis content is AI-assisted.",
          tags: ["engineering", "history"],
          thumbText: "CABLE DOWN",
        }),
      s3: {
        [`work/${CHANNEL}/${VIDEO}/script.json`]: JSON.stringify({ hook: "h", body: "b" }),
        [`work/${CHANNEL}/${VIDEO}/scenes.json`]: JSON.stringify([{ no: 1, narration: "n", overlayText: "O", imagePrompt: "p", estSeconds: 8 }]),
      },
    });
    const res = await buildFinalize(world.deps, { channelId: CHANNEL, videoId: VIDEO }, ctx);
    assert.equal(res.ok, true);
    const pkgUpdate = world.updates.find((u) => ":pkg" in u.values);
    const savedPkg = pkgUpdate?.values[":pkg"] as JsonObject | undefined;
    assert.ok(savedPkg);
    assert.equal(savedPkg.title, "The Forgotten Subsea Cable Outage");
    assert.equal(savedPkg.thumbText, "CABLE DOWN");
    assert.deepEqual(savedPkg.tags, ["engineering", "history"]);
  });

  it("buildPlanScenes returns as many scenes as the model produced", async () => {
    const modelScenes = [
      { no: 1, narration: "Scene one.", overlayText: "01", imagePrompt: "cargo ship", estSeconds: 7 },
      { no: 2, narration: "Scene two.", overlayText: "02", imagePrompt: "sonar screen", estSeconds: 9 },
      { no: 3, narration: "Scene three.", overlayText: "03", imagePrompt: "fiber optic core", estSeconds: 10 },
      { no: 4, narration: "Scene four.", overlayText: "04", imagePrompt: "control room", estSeconds: 8 },
    ];
    const world = makeBuildWorld({
      chat: () => JSON.stringify({ scenes: modelScenes }),
      s3: { [`work/${CHANNEL}/${VIDEO}/script.json`]: JSON.stringify({ hook: "h", body: "b" }) },
    });
    const res = await buildPlanScenesDraft(world.deps, { channelId: CHANNEL, videoId: VIDEO }, ctx);
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.rawScenes.length, 4);
      assert.equal(res.data.rawScenes[3]?.narration, "Scene four.");
    }
  });
});
