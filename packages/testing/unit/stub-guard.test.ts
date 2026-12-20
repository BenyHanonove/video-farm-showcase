// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared layer contracts
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";
import type { JsonObject } from "@vf/shared/json/index";

// Production use cases and stub guard constant under test
import { stepMarkReady } from "@vf/production/application/steps/markReady.step";
import { approveVideoCommand } from "@vf/production/application/commands/video/video.approve";
import { CHANNEL, makeBuildWorld, VIDEO } from "@vf/testing/unit/support/buildWorld.helper";

// Production build operations and response validators under test
import {
  buildFinalize,
  buildVerifyRender,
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

describe("render verification and approval guard (H5 T7)", () => {
  const key = `videos/${CHANNEL}/${VIDEO}/render/final.mp4`;
  const verify = (world: ReturnType<typeof makeBuildWorld>) => buildVerifyRender(world.deps, { channelId: CHANNEL, videoId: VIDEO });

  it("a missing object is a Conflict", async () => {
    const res = await verify(makeBuildWorld());
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.message, "Rendered video is missing");
  });

  it("0 and 9 999 byte objects are Conflict, 10 000 clean bytes pass", async () => {
    for (const size of [0, 9_999]) {
      const res = await verify(makeBuildWorld({ s3: { [key]: "x".repeat(size) } }));
      assert.equal(res.ok, false, String(size));
    }
    const good = await verify(makeBuildWorld({ s3: { [key]: "x".repeat(10_000) } }));
    assert.equal(good.ok, true);
  });

  it("a body starting with the stub marker is a Conflict", async () => {
    const res = await verify(makeBuildWorld({ s3: { [key]: `VF_RENDER_STUB_MP4${"x".repeat(10_000)}` } }));
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.message, "Rendered video is a stub");
  });

  function fakeInvoker(opts: { verify: boolean; status?: string; publishOk?: boolean }) {
    const calls: string[] = [];
    const invoker: Invoker = {
      async call(_t, op) {
        calls.push(op);
        if (op === "build.verifyRender") return (opts.verify ? ok({ bytes: 1, contentType: "video/mp4" }) : err("Conflict", "Rendered video is missing")) as never;
        if (op === "videoRepo.getById") return ok({ id: VIDEO, channelId: CHANNEL, status: opts.status ?? "awaiting_approval" }) as never;
        if (op === "videoRepo.approve") return ok({ id: VIDEO, channelId: CHANNEL, status: "approved" }) as never;
        if (op === "events.publish") return (opts.publishOk === false ? err("Upstream", "bus down") : ok({ published: true })) as never;
        return ok({}) as never;
      },
    };
    return { invoker, calls };
  }

  it("approve never calls videoRepo.approve when verification fails", async () => {
    const { invoker, calls } = fakeInvoker({ verify: false });
    const res = await approveVideoCommand(invoker, { id: VIDEO, timestamp: 10 }, ctx);
    assert.equal(res.ok, false);
    assert.equal(calls.includes("videoRepo.approve"), false);
  });

  it("approve on changes_requested is a Conflict", async () => {
    const { invoker } = fakeInvoker({ verify: true, status: "changes_requested" });
    const res = await approveVideoCommand(invoker, { id: VIDEO, timestamp: 10 }, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Conflict");
  });

  it("a publish failure surfaces Upstream and a second approve republishes", async () => {
    const first = fakeInvoker({ verify: true, publishOk: false });
    const r1 = await approveVideoCommand(first.invoker, { id: VIDEO, timestamp: 10 }, ctx);
    assert.equal(r1.ok, false);
    if (!r1.ok) assert.equal(r1.error.type, "Upstream");
    const second = fakeInvoker({ verify: true, status: "approved" });
    const r2 = await approveVideoCommand(second.invoker, { id: VIDEO, timestamp: 10 }, ctx);
    assert.equal(r2.ok, true);
    assert.deepEqual(second.calls, ["videoRepo.getById", "events.publish"]);
  });

  it("stepMarkReady does not move to awaiting_approval when verification fails", async () => {
    const { invoker, calls } = fakeInvoker({ verify: false });
    const res = await stepMarkReady(invoker, { channelId: CHANNEL, videoId: VIDEO, pitchId: VIDEO }, ctx);
    assert.equal(res.ok, false);
    assert.equal(calls.includes("videoRepo.updateStatus"), false);
  });

  it("finalize alone then approve (no render) is rejected", async () => {
    const world = makeBuildWorld();
    const invoker: Invoker = {
      async call(_t, op, payload) {
        if (op === "videoRepo.getById") return ok({ id: VIDEO, channelId: CHANNEL, status: "awaiting_approval" }) as never;
        if (op === "build.verifyRender") return buildVerifyRender(world.deps, payload as { channelId: string; videoId: string }) as never;
        return ok({}) as never;
      },
    };
    const res = await approveVideoCommand(invoker, { id: VIDEO, timestamp: 10 }, ctx);
    assert.equal(res.ok, false);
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
