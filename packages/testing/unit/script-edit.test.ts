// Node built-in test runner and assertions
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

// DynamoDB commands recognised by the fake table
import { QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

// Shared contracts and code under test
import { type JsonObject, type JsonValue, type RequestContext } from "@vf/shared";
import { applyScriptEdit, type SavedScript } from "@vf/production/domain/scriptEdit.domain";
import type { SceneEdit } from "@vf/production/domain/production.contract";
import { planScenes, type RawScene } from "@vf/production/domain/video.domain";
import { buildCheckArtifacts, buildSaveScenes, resetCostCapCache } from "@vf/production/infrastructure/build/build.ops";
import { getScript, saveScript } from "@vf/production/infrastructure/build/scriptEdit.ops";
import { CHANNEL, makeBuildWorld, picturesFor, planAllScenes, VIDEO, writeScript } from "@vf/testing/unit/support/buildWorld.helper";

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };
const input = { channelId: CHANNEL, videoId: VIDEO };
const WORK = `work/${CHANNEL}/${VIDEO}`;

const BASE = "ink";
const AVOID = "blur";
const raw = (no: number, chapter: number, extra: Partial<RawScene> = {}): RawScene => ({
  no, chapter, revision: 0, speech: `Scene ${no} says this.`, overlayText: "", visual: "image", visualPrompt: `picture ${no}`, estSeconds: 8, ...extra,
});

// Three chapters with two scenes each, as the planner saves them
function saved(count = 6): { script: SavedScript; scenes: RawScene[] } {
  const planned = planScenes({
    rawScenes: Array.from({ length: count }, (_, i) => raw(i + 1, Math.floor(i / 2) + 1)),
    basePrompt: BASE,
    negativePrompt: AVOID,
  });
  assert.ok(planned.ok);
  const chapters = ["One", "Two", "Three"].map((title, c) => ({
    title,
    text: planned.data.filter((s) => s.chapter === c + 1).map((s) => s.speech).join(" "),
  }));
  return { script: { hook: "h", body: "b", chapters, revision: 0 }, scenes: planned.data };
}

const keep = (scenes: RawScene[]): SceneEdit[] => scenes.map((s) => ({ no: s.no, speech: s.speech }));
const apply = (from: ReturnType<typeof saved>, edits: SceneEdit[]) =>
  applyScriptEdit({ ...from, edits, visuals: "images", basePrompt: BASE, negativePrompt: AVOID });
const told = (scenes: RawScene[]) => scenes.map((s) => s.speech).join(" ");

describe("applyScriptEdit", () => {
  it("saving without a change keeps every scene as it was", () => {
    const from = saved();
    const res = apply(from, keep(from.scenes));
    assert.ok(res.ok);
    assert.deepEqual(res.data.scenes, from.scenes);
    assert.equal(res.data.script.edited, true);
  });

  it("edits speech and picture, and rebuilds the prompt and the script text", () => {
    const from = saved();
    const edits = keep(from.scenes);
    edits[2] = { no: 3, speech: "New words here.", picture: "a red door", overlayText: "RED" };
    const res = apply(from, edits);
    assert.ok(res.ok);
    const { script, scenes } = res.data;
    assert.equal(scenes[2]!.speech, "New words here.");
    assert.equal(scenes[2]!.picture, "a red door");
    assert.equal(scenes[2]!.overlayText, "RED");
    assert.equal(scenes[2]!.visualPrompt, "ink, a red door, no text, letters or captions in the picture, Avoid: blur");
    assert.equal(`${script.hook} ${script.body}`, told(scenes));
    assert.equal(script.chapters![1]!.text, "New words here. Scene 4 says this.");
  });

  it("inserts and deletes scenes, renumbering scenes and dropping an emptied chapter", () => {
    const from = saved();
    const [one, two, , , five, six] = keep(from.scenes);
    const res = apply(from, [one!, { speech: "Fresh one.", picture: "a boat" }, two!, five!, six!]);
    assert.ok(res.ok);
    const { script, scenes } = res.data;
    assert.deepEqual(scenes.map((s) => s.no), [1, 2, 3, 4, 5]);
    assert.deepEqual(scenes.map((s) => s.chapter), [1, 1, 1, 2, 2]);
    assert.deepEqual(script.chapters!.map((c) => c.title), ["One", "Three"]);
    assert.ok(scenes.every((s) => s.revision === 0));
  });

  it("refuses zero scenes, too many, empty or overlong speech, unknown or reordered numbers, and a new scene without a picture", () => {
    const from = saved();
    const all = keep(from.scenes);
    const long = "word ".repeat(61).trim();
    for (const edits of [
      [],
      Array.from({ length: 121 }, () => ({ speech: "x", picture: "p" })),
      [{ no: 1, speech: "  " }],
      [{ no: 1, speech: long }],
      [{ no: 9, speech: "x" }],
      [all[1]!, all[0]!],
      [all[0]!, all[0]!],
      [{ speech: "x" }],
    ]) {
      const res = apply(from, edits);
      assert.ok(!res.ok && res.error.type === "Validation", JSON.stringify(edits).slice(0, 80));
    }
    assert.equal(apply(from, [{ no: 1, speech: long.slice(5) }]).ok, true);
  });

  it("a scene the planner made longer than the limit does not block a save", () => {
    const from = saved();
    from.scenes[0]!.speech = "word ".repeat(75).trim();
    assert.equal(apply(from, keep(from.scenes)).ok, true);
  });

  it("limits the pauses again", () => {
    const from = saved();
    const res = apply(from, keep(from.scenes).map((s) => ({ ...s, pause: true })));
    assert.ok(res.ok);
    assert.deepEqual(res.data.scenes.flatMap((s) => (s.pause ? [s.no] : [])), [2]);
  });

  it("refuses to edit scenes planned before their picture text was kept", () => {
    const from = saved();
    delete from.scenes[0]!.picture;
    const res = apply(from, keep(from.scenes));
    assert.ok(!res.ok && res.error.type === "Conflict");
  });
});

const replies = (task: string, messages: Parameters<typeof picturesFor>[0]): string => {
  if (task === "outline") return JSON.stringify({ chapters: [{ title: "a" }, { title: "b" }] });
  if (task === "review") return JSON.stringify({ weak: [] });
  if (task === "scenes") return picturesFor(messages);
  return JSON.stringify({ text: "At dawn the probe fell silent. Nobody knew why. The telemetry was lost." });
};

// A build whose video row checks and applies the conditions of a save
async function plannedWorld() {
  const reviewComments: Array<{ at: number; text: string; scope: string }> = [];
  const world = makeBuildWorld({ reviewComments, chat: replies, s3: { [`${WORK}/research.json`]: JSON.stringify({ title: "t", notes: "n" }) } });
  const row: JsonObject = {
    owner: "owner-1", channelId: CHANNEL, id: VIDEO, pitchId: VIDEO, status: "awaiting_script_approval", attempt: 1, steps: {}, costs: {},
    scenesKey: `${WORK}/scenes.json`, reviewComments: [], createdAt: 1, timestamp: 5, lastEditor: "workflow",
  };
  const inner = world.deps.doc.send.bind(world.deps.doc) as (cmd: object) => Promise<object>;
  world.deps.doc = {
    async send(cmd: object) {
      if (cmd instanceof QueryCommand) return { Items: [{ ...row }] };
      if (!(cmd instanceof UpdateCommand) || !cmd.input.ConditionExpression) return inner(cmd);
      const values = (cmd.input.ExpressionAttributeValues ?? {}) as Record<string, JsonValue>;
      if (values[":f0"] !== row.status || values[":ets"] !== row.timestamp) {
        throw Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });
      }
      Object.assign(row, { status: values[":to"], timestamp: 6, sceneCount: values[":sc"] });
      return { Attributes: { ...row } };
    },
  } as never;
  // One pass of the workflow's script and scene steps
  const run = async () => {
    const script = await writeScript(world.deps, ctx);
    assert.ok(script.ok && !script.data.pending);
    const planned = await planAllScenes(world.deps, ctx);
    assert.ok(planned.ok && !planned.data.pending);
    return { script: script.data, planned: planned.data };
  };
  const { planned } = await run();
  const scenes = planScenes(planned);
  assert.ok(scenes.ok);
  await buildSaveScenes(world.deps, { ...input, scenes: scenes.data });
  const file = (name: string) => JSON.parse(String(world.s3Objects.get(`${WORK}/${name}`)));
  return { world, row, run, file, reviewComments };
}

describe("saved script edits", () => {
  beforeEach(() => resetCostCapCache());

  const save = async (w: Awaited<ReturnType<typeof plannedWorld>>, timestamp = 5) => {
    const script = await getScript(w.world.deps, { id: VIDEO }, ctx);
    assert.ok(script.ok);
    const scenes = script.data.scenes.map(({ no, speech }) => ({ no, speech }));
    return saveScript(w.world.deps, { id: VIDEO, timestamp, scenes: [{ no: 1, speech: "The owner wrote this." }, ...scenes.slice(1)] }, ctx);
  };

  it("shows the raw picture text and saves both files together", async () => {
    const w = await plannedWorld();
    const before = await getScript(w.world.deps, { id: VIDEO }, ctx);
    assert.ok(before.ok);
    assert.equal(before.data.editable, true);
    assert.equal(before.data.scenes[0]!.picture, "picture 1");
    const res = await save(w);
    assert.ok(res.ok);
    assert.equal(res.data.timestamp, 6);
    assert.equal(res.data.scenes[0]!.speech, "The owner wrote this.");
    assert.equal(w.file("scenes.json")[0].speech, "The owner wrote this.");
    assert.ok(w.file("script.json").hook.startsWith("The owner wrote this."));
    assert.equal(w.row.sceneCount, res.data.scenes.length);
    const check = await buildCheckArtifacts(w.world.deps, { ...input, step: "assets" });
    assert.ok(check.ok && check.data.present);
  });

  it("the edits survive a retry from any earlier step, and nothing is paid again", async () => {
    const w = await plannedWorld();
    assert.ok((await save(w)).ok);
    const [script, scenes, paid] = [w.file("script.json"), w.file("scenes.json"), w.world.prompts.length];
    const again = await w.run();
    assert.equal(again.script.edited, true);
    assert.equal(again.planned.kept, true);
    assert.deepEqual(w.file("script.json"), script);
    assert.deepEqual(w.file("scenes.json"), scenes);
    assert.equal(w.world.prompts.length, paid);
  });

  it("a rebuild comment has an edited script written and planned again", async () => {
    const w = await plannedWorld();
    assert.ok((await save(w)).ok);
    w.reviewComments.push({ at: 1, text: "again", scope: "rebuild" });
    // The scene step alone must not keep scenes of an older revision either
    const planned = await planAllScenes(w.world.deps, ctx);
    assert.ok(planned.ok && !planned.data.pending && planned.data.kept === undefined);
    const again = await w.run();
    assert.equal(again.script.edited, undefined);
    assert.equal(w.file("script.json").revision, 1);
    assert.ok(!w.file("script.json").hook.includes("The owner wrote this."));
  });

  it("a stale timestamp or another status is a Conflict and writes nothing", async () => {
    const w = await plannedWorld();
    const before = w.file("script.json");
    const stale = await save(w, 4);
    assert.ok(!stale.ok && stale.error.type === "Conflict");
    w.row.status = "preparing";
    const running = await save(w);
    assert.ok(!running.ok && running.error.type === "Conflict");
    assert.deepEqual(w.file("script.json"), before);
  });

  it("an expired script is a Conflict that says what to do, and an unwritten one is NotFound", async () => {
    const w = await plannedWorld();
    w.world.s3Objects.delete(`${WORK}/script.json`);
    const expired = await getScript(w.world.deps, { id: VIDEO }, ctx);
    assert.ok(!expired.ok && expired.error.type === "Conflict" && /rewrite/i.test(expired.error.message));
    delete w.row.scenesKey;
    const missing = await getScript(w.world.deps, { id: VIDEO }, ctx);
    assert.ok(!missing.ok && missing.error.type === "NotFound");
  });

  it("scenes of an older build show the assembled text and cannot be edited", async () => {
    const w = await plannedWorld();
    const old = w.file("scenes.json").map((s: JsonObject) => ({ ...s, picture: undefined }));
    w.world.s3Objects.set(`${WORK}/scenes.json`, JSON.stringify(old));
    const res = await getScript(w.world.deps, { id: VIDEO }, ctx);
    assert.ok(res.ok);
    assert.equal(res.data.editable, false);
    assert.equal("picture" in res.data.scenes[0]!, false);
    assert.match(res.data.scenes[0]!.visualPrompt, /picture 1/);
  });
});
