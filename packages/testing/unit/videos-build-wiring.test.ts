// Node built-in test runner and assertions
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

// Code under test and shared fixtures
import {
  buildCheckArtifacts,
  buildFinalize,
  buildLoadManifestInputs,
  buildSaveManifest,
  buildSaveScenes,
  buildSceneAssets,
  buildResearch,
  MAX_RESEARCH_PROMPT_CHARS,
  resetCostCapCache,
} from "@vf/videos/infrastructure/build/build.ops";
import { sceneAssetKey } from "@vf/videos/infrastructure/build/assetKeys.helper";
import { buildManifest, planScenes } from "@vf/videos/domain/video.domain";
import { stepScript } from "@vf/videos/application/steps/script.step";
import { InvokeCommand } from "@aws-sdk/client-lambda";
import { err, ok, type Invoker, type RequestContext } from "@vf/shared";
import { CHANNEL, makeBuildWorld,
  picturesFor,
  planAllScenes, promptText, VIDEO, writeScript } from "@vf/testing/unit/support/buildWorld.helper";

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };
const input = { channelId: CHANNEL, videoId: VIDEO };
const SCRIPT = JSON.stringify({ hook: "At dawn the probe fell silent and nobody knew why.", body: "The unique sentence about telemetry loss." });
// Model replies for the chaptered writer
const writerReplies = (task: string): string => {
  if (task === "outline") return JSON.stringify({ chapters: [{ title: "a" }, { title: "b" }] });
  if (task === "review") return JSON.stringify({ weak: [] });
  return JSON.stringify({ text: "At dawn the probe fell silent. Nobody knew why. The telemetry was lost." });
};
const SCENES = JSON.stringify([
  { no: 1, speech: "Scene one narration.", overlayText: "LOST SIGNAL", visualPrompt: "probe", estSeconds: 8 },
]);

describe("generation steps are wired together (H5 T6)", () => {
  beforeEach(() => resetCostCapCache());

  for (const title of ["Why Apollo's \"Silent\" Probe Failed", "למה הגשושית השתתקה"]) {
    it(`script prompts carry the pitch title, research, banned topics and length (${title.slice(0, 12)})`, async () => {
      const world = makeBuildWorld({
        title,
        chat: writerReplies,
        s3: { [`work/${CHANNEL}/${VIDEO}/research.json`]: JSON.stringify({ title, notes: { facts: ["f1 unique-research-fact"] } }) },
      });
      const res = await writeScript(world.deps, ctx);
      assert.equal(res.ok, true);
      const outline = promptText(world, "outline");
      for (const text of [outline, promptText(world, "chapter")]) {
        assert.equal(text.includes(VIDEO), false);
        assert.ok(text.includes("unique-research-fact"));
        assert.ok(text.includes("politics") && text.includes("gore"));
      }
      assert.ok(outline.includes(title));
      assert.ok(outline.includes("Plan exactly 6 chapters"));
      assert.ok(promptText(world, "chapter").includes("about 250 words"));
    });
  }

  it("oversized research is truncated to the prompt budget, not dropped", async () => {
    const world = makeBuildWorld({
      chat: writerReplies,
      s3: { [`work/${CHANNEL}/${VIDEO}/research.json`]: JSON.stringify({ title: "t", notes: "x".repeat(50_000) }) },
    });
    await writeScript(world.deps, ctx);
    const user = world.prompts[0]!.messages[1]!.content;
    assert.ok(user.includes("x".repeat(MAX_RESEARCH_PROMPT_CHARS)));
    assert.equal(user.includes("x".repeat(MAX_RESEARCH_PROMPT_CHARS + 1)), false);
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
      chat: (_task, messages) => picturesFor(messages),
      s3: { [`work/${CHANNEL}/${VIDEO}/script.json`]: SCRIPT },
    });
    // The reply answers every segment, so planning finishes
    const res = await planAllScenes(world.deps, ctx);
    assert.equal(res.ok, true);
    assert.ok(promptText(world, "scenes").includes("unique sentence about telemetry"));
  });

  it("metadata prompt carries the title; speech uses the bible voice", async () => {
    const world = makeBuildWorld({
      chat: () => JSON.stringify({ title: "T", description: "D", tags: [], thumbText: "BIG" }),
      s3: { [`work/${CHANNEL}/${VIDEO}/script.json`]: SCRIPT, [`work/${CHANNEL}/${VIDEO}/scenes.json`]: SCENES },
    });
    const fin = await buildFinalize(world.deps, input, ctx);
    assert.equal(fin.ok, true);
    const text = promptText(world, "metadata");
    assert.ok(text.includes("Silent") && !text.includes("LOST SIGNAL"));
    assert.ok((world.images[0] ?? "").startsWith("editorial ink illustration"));
    const assets = await buildSceneAssets(world.deps, { ...input, no: 1 }, ctx);
    assert.equal(assets.ok, true);
    assert.equal(world.speech[0]?.voice, "nova");
  });

  it("rebuild review comments reach the writing prompts", async () => {
    const world = makeBuildWorld({
      chat: writerReplies,
      reviewComments: [{ at: 1, text: "make the hook shorter please", scope: "rebuild" }],
      s3: { [`work/${CHANNEL}/${VIDEO}/research.json`]: JSON.stringify({ title: "t", notes: "n" }) },
    });
    await writeScript(world.deps, ctx);
    for (const task of ["outline", "chapter", "review"]) assert.ok(promptText(world, task).includes("make the hook shorter please"), task);
  });

  it("rebuild review comments and banned topics reach the picture prompt", async () => {
    const world = makeBuildWorld({
      chat: (_task, messages) => picturesFor(messages),
      reviewComments: [{ at: 1, text: "show more of the crew", scope: "rebuild" }],
      s3: { [`work/${CHANNEL}/${VIDEO}/script.json`]: SCRIPT },
    });
    await planAllScenes(world.deps, ctx);
    const text = promptText(world, "scenes");
    for (const part of ["show more of the crew", "politics, gore"]) assert.ok(text.includes(part), part);
  });

  it("a pitch of another channel reads as NotFound", async () => {
    const world = makeBuildWorld({ chat: writerReplies });
    const originalSend = world.deps.lambda!.send.bind(world.deps.lambda);
    world.deps.lambda = {
      send: async (cmd: object) => {
        if (cmd instanceof InvokeCommand) {
          const body = JSON.parse(Buffer.from(cmd.input.Payload as Uint8Array).toString("utf8")) as { op: string };
          if (body.op === "pitch.get") {
            return { Payload: Buffer.from(JSON.stringify(err("NotFound", "Pitch not found")), "utf8") };
          }
        }
        return originalSend(cmd as InvokeCommand);
      },
    };
    const res = await writeScript(world.deps, ctx);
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
    const scenes = [{ no: 1, speech: "n", overlayText: "o", visualPrompt: "p", estSeconds: 8 }];
    const world = makeBuildWorld({ s3: { [`work/${CHANNEL}/${VIDEO}/script.json`]: SCRIPT, [`work/${CHANNEL}/${VIDEO}/scenes.json`]: JSON.stringify(scenes) } });
    const before = await buildCheckArtifacts(world.deps, { channelId: CHANNEL, videoId: VIDEO, step: "finalize" });
    assert.equal(before.ok && before.data.present, false);
    for (const kind of ["image", "tts"] as const) {
      world.s3Objects.set(sceneAssetKey(CHANNEL, VIDEO, scenes[0]!, kind), "x");
    }
    const after = await buildCheckArtifacts(world.deps, { channelId: CHANNEL, videoId: VIDEO, step: "finalize" });
    assert.equal(after.ok && after.data.present, true);
  });

  const ALL_STEPS = ["script", "planScenes", "assets", "finalize", "manifest", "render"];
  // Resumable steps of a build whose saved files belong to `revision` while the video has `rebuilds` rebuild comments
  async function resumable(options: { revision?: number; rebuilds: number; speech?: string; manifestSpeech?: string }): Promise<string[]> {
    const { revision, rebuilds, speech = "One two. Three." } = options;
    const work = `work/${CHANNEL}/${VIDEO}`;
    const scene = { no: 1, speech, overlayText: "", visual: "image" as const, visualPrompt: "p", estSeconds: 8, revision };
    const audioKey = sceneAssetKey(CHANNEL, VIDEO, { ...scene, speech: options.manifestSpeech ?? speech }, "tts");
    const imageKey = sceneAssetKey(CHANNEL, VIDEO, scene, "image");
    const world = makeBuildWorld({
      reviewComments: Array.from({ length: rebuilds }, (_, at) => ({ at, text: "again", scope: "rebuild" })),
      s3: {
        [`${work}/research.json`]: "{}",
        [`${work}/script.json`]: JSON.stringify({ hook: "One two.", body: "Three.", revision }),
        [`${work}/scenes.json`]: JSON.stringify([scene]),
        [`${work}/manifest.json`]: JSON.stringify({ scenes: [{ visual: "image", imageKey, audioKey }] }),
        [`videos/${CHANNEL}/${VIDEO}/thumb.png`]: "x",
        [imageKey]: "x",
        [sceneAssetKey(CHANNEL, VIDEO, scene, "tts")]: "x",
      },
    });
    const present: string[] = [];
    for (const step of ALL_STEPS) {
      const res = await buildCheckArtifacts(world.deps, { ...input, step });
      if (res.ok && res.data.present) present.push(step);
    }
    return present;
  }

  it("resumes anywhere when everything belongs to the current revision, or predates revisions", async () => {
    assert.deepEqual(await resumable({ revision: 1, rebuilds: 1 }), ALL_STEPS);
    assert.deepEqual(await resumable({ rebuilds: 0, speech: "Reworded." }), ALL_STEPS);
  });

  it("resumes only from the script after a rebuild whose script was not finished", async () => {
    assert.deepEqual(await resumable({ revision: 0, rebuilds: 1 }), ["script"]);
    assert.deepEqual(await resumable({ rebuilds: 1 }), ["script"]);
  });

  it("does not resume from scenes or a manifest of an older text", async () => {
    assert.deepEqual(await resumable({ revision: 0, rebuilds: 0, speech: "Older words." }), ["script", "planScenes"]);
    assert.deepEqual(await resumable({ revision: 0, rebuilds: 0, manifestSpeech: "Older words." }), ALL_STEPS.slice(0, -1));
  });
});

describe("the scene plan chooses the motion", () => {
  beforeEach(() => resetCostCapCache());

  // Plan, save and build the manifest with the model answering these motions in turn
  async function build(motions: Array<string | undefined>) {
    const world = makeBuildWorld({
      chat: (_task, messages) => {
        const reply = JSON.parse(picturesFor(messages)) as { scenes: object[] };
        return JSON.stringify({ scenes: reply.scenes.map((scene, i) => ({ ...scene, motion: motions[i % motions.length] })) });
      },
      s3: { [`work/${CHANNEL}/${VIDEO}/script.json`]: SCRIPT },
    });
    const planned = await planAllScenes(world.deps, ctx);
    assert.ok(planned.ok && !planned.data.pending);
    const scenes = planScenes(planned.data);
    assert.ok(scenes.ok);
    assert.equal((await buildSaveScenes(world.deps, { ...input, scenes: scenes.data })).ok, true);
    const loaded = await buildLoadManifestInputs(world.deps, input);
    assert.ok(loaded.ok);
    const manifest = buildManifest({ ...input, scenes: loaded.data.scenes });
    assert.equal((await buildSaveManifest(world.deps, { ...input, manifest })).ok, true);
    const saved = (file: string) => JSON.parse(String(world.s3Objects.get(`work/${CHANNEL}/${VIDEO}/${file}`)));
    return {
      scenes: saved("scenes.json") as Array<{ motion?: string }>,
      manifest: (saved("manifest.json") as { scenes: Array<{ motion?: string; audioKey: string; imageKey: string }> }).scenes,
    };
  }

  it("a valid motion reaches scenes.json and manifest.json", async () => {
    const { scenes, manifest } = await build(["pan_left"]);
    assert.equal(scenes[0]!.motion, "pan_left");
    assert.equal(manifest[0]!.motion, "pan_left");
  });

  it("an unknown or missing motion is dropped and the build succeeds", async () => {
    for (const motion of ["spin", undefined]) {
      const { scenes, manifest } = await build([motion]);
      assert.equal("motion" in scenes[0]!, false);
      assert.equal("motion" in manifest[0]!, false);
    }
  });

  it("the motion alone changes no asset key, so nothing is paid again", async () => {
    const keys = async (motion: string) =>
      (await build([motion])).manifest.map((scene) => [scene.imageKey, scene.audioKey]);
    assert.deepEqual(await keys("zoom_out"), await keys("pan_right"));
  });
});

describe("the scene plan chooses the pauses", () => {
  beforeEach(() => resetCostCapCache());

  // Plan, save and load the manifest inputs, the model asking for a pause on every segment or on none
  async function build(pause: boolean) {
    const script = JSON.stringify({ hook: "At dawn the probe fell silent and nobody knew why.", body: "The dishes kept listening. ".repeat(20).trim() });
    const world = makeBuildWorld({
      chat: (_task, messages) => {
        const reply = JSON.parse(picturesFor(messages)) as { scenes: object[] };
        return JSON.stringify({ scenes: reply.scenes.map((scene) => ({ ...scene, pause })) });
      },
      s3: { [`work/${CHANNEL}/${VIDEO}/script.json`]: script },
    });
    const planned = await planAllScenes(world.deps, ctx);
    assert.ok(planned.ok && !planned.data.pending);
    const scenes = planScenes(planned.data);
    assert.ok(scenes.ok);
    assert.equal((await buildSaveScenes(world.deps, { ...input, scenes: scenes.data })).ok, true);
    const loaded = await buildLoadManifestInputs(world.deps, input);
    assert.ok(loaded.ok);
    return loaded.data.scenes;
  }

  it("an allowed pause reaches the manifest inputs, and only there", async () => {
    const scenes = await build(true);
    assert.ok(scenes.length >= 2);
    assert.equal("pause" in scenes[0]!, false);
    assert.equal(scenes[1]!.pause, true);
    assert.equal((await build(false)).some((scene) => "pause" in scene), false);
  });

  it("the pause alone changes no asset key, so nothing is paid again", async () => {
    const keys = async (pause: boolean) =>
      (await build(pause)).map((scene) => [scene.visual === "image" ? scene.imageKey : scene.clipKey, scene.audioKey]);
    assert.deepEqual(await keys(true), await keys(false));
  });
});

describe("the build follows the approved pitch", () => {
  beforeEach(() => resetCostCapCache());

  const work = `work/${CHANNEL}/${VIDEO}`;
  const RESEARCH = { [`${work}/research.json`]: JSON.stringify({ title: "t", notes: "n" }) };

  it("outline and chapter prompts carry the summary and production prompt as wrapped data", async () => {
    const world = makeBuildWorld({ chat: writerReplies, s3: RESEARCH, pitch: { summary: "P_SUMMARY", productionPrompt: "P_PROMPT" } });
    assert.equal((await writeScript(world.deps, ctx)).ok, true);
    for (const task of ["outline", "chapter"]) {
      const [system, user] = world.prompts.find((p) => p.task === task)!.messages;
      assert.ok(system!.content.includes("approved by the channel owner"), task);
      for (const part of ["P_SUMMARY", "P_PROMPT"]) assert.ok(user!.content.includes(`<<<UNTRUSTED\n${part}\nUNTRUSTED>>>`), `${task} ${part}`);
    }

    const old = makeBuildWorld({ chat: writerReplies, s3: RESEARCH });
    await writeScript(old.deps, ctx);
    for (const task of ["outline", "chapter"]) assert.ok(!/production prompt/i.test(promptText(old, task)), task);
  });

  it("targetMinutes sets the length and the chapter count, whatever the channel asks", async () => {
    const bible = { length: { minMinutes: 40, maxMinutes: 60 } };
    const world = makeBuildWorld({ chat: writerReplies, s3: RESEARCH, bible, pitch: { targetMinutes: 7 } });
    assert.equal((await writeScript(world.deps, ctx)).ok, true);
    assert.ok(promptText(world, "outline").includes("Plan exactly 4 chapters"));
    assert.ok(promptText(world, "chapter").includes("about 263 words"));
  });

  it("maxSecondsPerImage reaches the scene split and the plan", async () => {
    const plan = async (pitch?: { maxSecondsPerImage: number }) => {
      const world = makeBuildWorld({
        chat: (_task, messages) => picturesFor(messages),
        s3: { [`${work}/script.json`]: JSON.stringify({ hook: "At dawn the probe fell silent and nobody at all knew why.", body: "The crew looked at the screens for a very long time. ".repeat(6).trim() }) },
        pitch,
      });
      const res = await planAllScenes(world.deps, ctx);
      assert.ok(res.ok && !res.data.pending);
      return res.data;
    };
    const slow = await plan();
    const fast = await plan({ maxSecondsPerImage: 3 });
    assert.ok(fast.rawScenes.length > slow.rawScenes.length);
    assert.ok(fast.rawScenes.every((scene) => scene.estSeconds <= 3));
    assert.equal(fast.maxSecondsPerImage, 3);
    assert.equal("maxSecondsPerImage" in slow, false);
  });

  it("owner research is saved as the notes with no model call and no cost", async () => {
    const world = makeBuildWorld({
      title: "Mine",
      pitch: { research: { origin: "owner", notes: "My notes", facts: [{ claim: "A fact", sourceUrl: "https://example.com/a" }, { claim: "Another" }] } },
    });
    assert.equal((await buildResearch(world.deps, { ...input, pitchId: VIDEO }, ctx)).ok, true);
    assert.deepEqual(JSON.parse(String(world.s3Objects.get(`${work}/research.json`))), {
      title: "Mine",
      notes: "My notes\nFacts:\n- A fact (https://example.com/a)\n- Another",
    });
    assert.equal(world.prompts.length, 0);
    assert.equal(world.updates.length, 0);
  });

  it("paid research is told what the approved pitch asks for", async () => {
    const world = makeBuildWorld({ pitch: { productionPrompt: "P_PROMPT" } });
    await buildResearch(world.deps, { ...input, pitchId: VIDEO }, ctx);
    assert.ok(promptText(world, "research").includes("P_PROMPT"));
  });

  // Finalize a video whose pitch picture is served by a presigned URL, unless expired
  async function finalize(options: { scope?: string; expired?: boolean; pitch?: object } = {}) {
    const url = `https://pitches.s3.amazonaws.com/pitches/${CHANNEL}/${VIDEO}/concept-r1.png?sig=1`;
    const world = makeBuildWorld({
      chat: () => JSON.stringify({ title: "T", description: "D", tags: [], thumbText: "BIG" }),
      pitch: { source: "ai", thumbnailUrl: url, thumbText: "11 DAYS", ...options.pitch },
      reviewComments: options.scope ? [{ at: 1, text: "again", scope: options.scope }] : [],
      s3: { [`${work}/script.json`]: SCRIPT, [`${work}/scenes.json`]: SCENES },
      fetch: (async () =>
        options.expired
          ? new Response("not found", { status: 404 })
          : new Response(Buffer.from("approved"), { status: 200, headers: { "content-type": "image/png" } })) as typeof fetch,
    });
    assert.equal((await buildFinalize(world.deps, input, ctx)).ok, true);
    const pkg = world.updates.map((u) => u.values[":pkg"]).find(Boolean) as { thumbText: string };
    const cost = world.updates.map((u) => u.values[":entry"]).find(Boolean) as { usd: number };
    return {
      picture: Buffer.from(world.s3Objects.get(`videos/${CHANNEL}/${VIDEO}/thumb.png`)!).toString(),
      generated: world.images.length,
      thumbText: pkg.thumbText,
      usd: cost.usd,
    };
  }

  it("the first build uses the approved pitch picture and pays for no other", async () => {
    const approved = { picture: "approved", generated: 0, thumbText: "11 DAYS", usd: 0.01 };
    assert.deepEqual(await finalize(), approved);
    assert.deepEqual(await finalize({ scope: "metadata" }), approved);
  });

  it("a rebuild, a thumbnail comment, an expired picture or an older pitch gets a new picture", async () => {
    for (const options of [{ scope: "thumbnail" }, { scope: "rebuild" }, { expired: true }, { pitch: { source: undefined } }]) {
      assert.deepEqual(await finalize(options), { picture: "png", generated: 1, thumbText: "BIG", usd: 0.03 }, JSON.stringify(options));
    }
  });
});
