import { readFileSync } from "node:fs";
// Node built-in test runner and assertions
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

// Code under test and shared fixtures
import {
  buildCheckArtifacts,
  buildFinalize,
  buildSceneAssets,
  buildPlanScenesDraft,
  buildResearch,
  buildScript,
  MAX_RESEARCH_PROMPT_CHARS,
  resetCostCapCache,
} from "@vf/production/infrastructure/build/build.ops";
import { sceneAssetKey } from "@vf/production/infrastructure/build/assetKeys.helper";
import { stepScript } from "@vf/production/application/steps/script.step";
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";
import { CHANNEL, makeBuildWorld, promptText, VIDEO } from "@vf/testing/unit/support/buildWorld.helper";

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };
const input = { channelId: CHANNEL, videoId: VIDEO };
const SCRIPT = JSON.stringify({ hook: "At dawn the probe fell silent and nobody knew why.", body: "The unique sentence about telemetry loss." });
const SCENES = JSON.stringify([
  { no: 1, narration: "Scene one narration.", overlayText: "LOST SIGNAL", imagePrompt: "probe", estSeconds: 8 },
]);

describe("generation steps are wired together (H5 T6)", () => {
  beforeEach(() => resetCostCapCache());

  for (const title of ["Why Apollo's \"Silent\" Probe Failed", "למה הגשושית השתתקה"]) {
    it(`script prompt carries the pitch title, research, banned topics and length (${title.slice(0, 12)})`, async () => {
      const world = makeBuildWorld({
        title,
        chat: () => SCRIPT,
        s3: { [`work/${CHANNEL}/${VIDEO}/research.json`]: JSON.stringify({ title, notes: { facts: ["f1 unique-research-fact"] } }) },
      });
      const res = await buildScript(world.deps, input, ctx);
      assert.equal(res.ok, true);
      const text = promptText(world, "script");
      assert.ok(text.includes(title));
      assert.equal(text.includes(VIDEO), false);
      assert.ok(text.includes("unique-research-fact"));
      assert.ok(text.includes("politics") && text.includes("gore"));
      assert.ok(text.includes("8-12 minutes"));
    });
  }

  it("oversized research is truncated to the prompt budget, not dropped", async () => {
    const world = makeBuildWorld({
      chat: () => SCRIPT,
      s3: { [`work/${CHANNEL}/${VIDEO}/research.json`]: JSON.stringify({ title: "t", notes: "x".repeat(50_000) }) },
    });
    await buildScript(world.deps, input, ctx);
    const text = promptText(world, "script");
    assert.ok(text.includes("xxxxx"));
    assert.ok(text.length < MAX_RESEARCH_PROMPT_CHARS + 2_000);
  });

  it("research stores title plus parsed notes and uses the pitch brief and channel tone", async () => {
    const world = makeBuildWorld({ chat: () => "```json\n{\"facts\":[\"a\"]}\n```" });
    const res = await buildResearch(world.deps, { ...input, pitchId: VIDEO }, ctx);
    assert.equal(res.ok, true);
    const saved = JSON.parse(String(world.s3Objects.get(`work/${CHANNEL}/${VIDEO}/research.json`)));
    assert.deepEqual(saved.notes, { facts: ["a"] });
    assert.ok(promptText(world, "research").includes("Silent"));
  });

  it("scenes prompt contains the saved script", async () => {
    const world = makeBuildWorld({
      chat: () => SCENES,
      s3: { [`work/${CHANNEL}/${VIDEO}/script.json`]: SCRIPT },
    });
    const res = await buildPlanScenesDraft(world.deps, input, ctx);
    assert.equal(res.ok, true);
    assert.ok(promptText(world, "scenes").includes("unique sentence about telemetry"));
  });

  it("metadata prompt carries the title and a scene overlay; speech uses the bible voice", async () => {
    const world = makeBuildWorld({
      chat: () => JSON.stringify({ title: "T", description: "D", tags: [], thumbText: "BIG" }),
      s3: { [`work/${CHANNEL}/${VIDEO}/script.json`]: SCRIPT, [`work/${CHANNEL}/${VIDEO}/scenes.json`]: SCENES },
    });
    const fin = await buildFinalize(world.deps, input, ctx);
    assert.equal(fin.ok, true);
    const text = promptText(world, "metadata");
    assert.ok(text.includes("Silent") && text.includes("LOST SIGNAL"));
    assert.ok((world.images[0] ?? "").startsWith("editorial ink illustration"));
    const assets = await buildSceneAssets(world.deps, { ...input, no: 1 }, ctx);
    assert.equal(assets.ok, true);
    assert.equal(world.speech[0]?.voice, "nova");
  });

  it("rebuild review comments reach the script prompt", async () => {
    const world = makeBuildWorld({
      chat: () => SCRIPT,
      reviewComments: [{ at: 1, text: "make the hook shorter please", scope: "rebuild" }],
      s3: { [`work/${CHANNEL}/${VIDEO}/research.json`]: JSON.stringify({ title: "t", notes: "n" }) },
    });
    await buildScript(world.deps, input, ctx);
    assert.ok(promptText(world, "script").includes("make the hook shorter please"));
  });

  it("a pitch of another channel reads as NotFound", async () => {
    const world = makeBuildWorld({ chat: () => SCRIPT });
    const originalSend = world.deps.doc.send.bind(world.deps.doc);
    world.deps.doc = { send: async (cmd: object) => ((cmd as { input?: { TableName?: string } }).input?.TableName === "pitches" ? {} : originalSend(cmd as never)) } as never;
    const res = await buildScript(world.deps, input, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "NotFound");
  });
});

describe("stepScript treats validation as a gate (H5 T6)", () => {
  it("an invalid script returns Validation with the domain errors", async () => {
    const invoker: Invoker = {
      async call(_t, op) {
        if (op === "build.script") return ok({ hook: "h", body: "b", bannedTopics: [] }) as never;
        if (op === "video.validateScript") return ok({ valid: false, errors: ["Hook is too short"] }) as never;
        return err("Validation", op);
      },
    };
    const res = await stepScript(invoker, { channelId: CHANNEL, videoId: VIDEO, pitchId: VIDEO }, ctx);
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.error.type, "Validation");
      assert.ok(res.error.message.includes("Hook is too short"));
    }
  });
});

describe("artifact checks for resume (H5 T8)", () => {
  it("script needs research.json, planScenes needs script.json, render needs manifest.json", async () => {
    const world = makeBuildWorld({ s3: { [`work/${CHANNEL}/${VIDEO}/research.json`]: "{}" } });
    const check = async (step: string) => {
      const r = await buildCheckArtifacts(world.deps, { channelId: CHANNEL, videoId: VIDEO, step });
      return r.ok && r.data.present;
    };
    assert.equal(await check("script"), true);
    assert.equal(await check("planScenes"), false);
    assert.equal(await check("render"), false);
    assert.equal(await check("research"), true);
  });

  it("finalize needs scenes.json and every scene asset", async () => {
    const scenes = [{ no: 1, narration: "n", overlayText: "o", imagePrompt: "p", estSeconds: 8 }];
    const world = makeBuildWorld({ s3: { [`work/${CHANNEL}/${VIDEO}/scenes.json`]: JSON.stringify(scenes) } });
    const before = await buildCheckArtifacts(world.deps, { channelId: CHANNEL, videoId: VIDEO, step: "finalize" });
    assert.equal(before.ok && before.data.present, false);
    for (const kind of ["image", "tts"] as const) {
      world.s3Objects.set(sceneAssetKey(CHANNEL, VIDEO, scenes[0]!, kind), "x");
    }
    const after = await buildCheckArtifacts(world.deps, { channelId: CHANNEL, videoId: VIDEO, step: "finalize" });
    assert.equal(after.ok && after.data.present, true);
  });
});

describe("paid generation time budget", () => {
  it("the application waits longer than the infrastructure Lambda can run", () => {
    const app = readFileSync("services/production/application/index.ts", "utf8");
    const waitMs = Number(/attemptTimeoutMs: ([\d_]+)/.exec(app)?.[1]?.replaceAll("_", ""));
    const infra = readFileSync("services/production/infra/layers.infrastructure.ts", "utf8");
    assert.match(infra, /timeout: "300 seconds"/);
    assert.ok(waitMs > 300_000 && waitMs < 330_000);
  });
});
