// Node built-in test runner and assertions
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

// Code under test
import { resetCostCapCache } from "@vf/production/infrastructure/build/build.ops";
import { buildScript } from "@vf/production/infrastructure/build/script.ops";
import { buildStateMachineDefinition } from "@vf/production/infra/workflow.infrastructure";
import { stepScript } from "@vf/production/application/steps/script.step";
import { ok, type Invoker, type RequestContext } from "@vf/shared";

// Shared fixtures
import {
  CHANNEL,
  makeBuildWorld,
  promptText,
  VIDEO,
  writeScript,
  type BuildWorldOptions,
} from "@vf/testing/unit/support/buildWorld.helper";

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };
const input = { channelId: CHANNEL, videoId: VIDEO };
const WORK = `work/${CHANNEL}/${VIDEO}`;
const research = { [`${WORK}/research.json`]: JSON.stringify({ title: "t", notes: "n" }) };
const bible = { tone: "calm", bannedTopics: ["gore"], length: { minMinutes: 1, maxMinutes: 2 } };

const OUTLINE = {
  promise: "p",
  chapters: [
    { title: "One", purpose: "a", facts: ["f"], openQuestion: "q" },
    { title: "Two", purpose: "b", facts: ["g"], openQuestion: "" },
  ],
};
const FIRST = "At dawn the probe fell silent. Nobody knew why. The dishes kept listening.";
const SECOND = "Then an engineer found the flaw. It was one line.";
const REWRITE = "A sharper second chapter. It ends well.";

// Model replies per task; `review` is the raw editor reply
function replies(review: string = JSON.stringify({ weak: [] })): NonNullable<BuildWorldOptions["chat"]> {
  return (task, messages) => {
    if (task === "outline") return JSON.stringify(OUTLINE);
    if (task === "review") return review;
    const user = messages[1]?.content ?? "";
    if (user.includes("Draft to rewrite")) return JSON.stringify({ text: REWRITE });
    return JSON.stringify({ text: user.includes("Write chapter 1 ") ? FIRST : SECOND });
  };
}

const world = (options: BuildWorldOptions = {}) =>
  makeBuildWorld({ bible, chat: replies(), ...options, s3: { ...research, ...options.s3 } });

const script = (w: ReturnType<typeof makeBuildWorld>) => JSON.parse(String(w.s3Objects.get(`${WORK}/script.json`)));
const tasks = (w: ReturnType<typeof makeBuildWorld>) => w.prompts.map((p) => p.task);
const costKeys = (w: ReturnType<typeof makeBuildWorld>) => w.updates.flatMap((u) => (u.names["#k"] ? [u.names["#k"]] : []));

// Serve every model setting as a real provider, so the mock leniency does not apply
function useRealSetting(w: ReturnType<typeof makeBuildWorld>): void {
  const send = w.deps.doc.send.bind(w.deps.doc) as (cmd: object) => Promise<object>;
  w.deps.doc = {
    send: async (cmd: object) =>
      (cmd as { input?: { TableName?: string } }).input?.TableName === "models"
        ? { Item: { channelId: CHANNEL, step: "script", provider: "openrouter", model: "x/y", params: {} } }
        : send(cmd),
  } as never;
}

describe("script written in chapters", () => {
  beforeEach(() => resetCostCapCache());

  it("writes outline, each chapter, one review, then assembles", async () => {
    const w = world();
    const res = await writeScript(w.deps, ctx);
    assert.ok(res.ok && !res.data.pending);
    assert.deepEqual(tasks(w), ["outline", "chapter", "chapter", "review"]);
    const saved = script(w);
    assert.deepEqual(saved.chapters, [{ title: "One", text: FIRST }, { title: "Two", text: SECOND }]);
    assert.equal(`${saved.hook} ${saved.body}`, `${FIRST} ${SECOND}`);
    assert.equal(res.data.hook, saved.hook);
    assert.deepEqual(res.data.bannedTopics, ["gore"]);
    assert.deepEqual(costKeys(w), ["outline", "chapter-1", "chapter-2", "review"].map((n) => `script-r0-${n}`));
    assert.ok(w.updates.some((u) => u.values[":sk"] === `${WORK}/script.json`));
    assert.ok(promptText(w, "review").includes("gore"));
  });

  it("makes at most one model call per invocation and continues from the previous chapter", async () => {
    const w = world();
    let calls = 0;
    for (;;) {
      const res = await buildScript(w.deps, input, ctx);
      assert.ok(res.ok);
      assert.ok(w.prompts.length - calls <= 1);
      calls = w.prompts.length;
      if (!res.data.pending) break;
    }
    assert.ok(w.prompts[2]!.messages[1]!.content.includes("The dishes kept listening."));
  });

  it("rewrites a weak chapter once", async () => {
    const w = world({ chat: replies(JSON.stringify({ weak: [{ chapter: 2, notes: "flat" }] })) });
    const res = await writeScript(w.deps, ctx);
    assert.ok(res.ok);
    assert.deepEqual(tasks(w), ["outline", "chapter", "chapter", "review", "chapter"]);
    assert.ok(w.prompts[4]!.messages[1]!.content.includes("flat"));
    assert.equal(script(w).chapters[1].text, REWRITE);
    assert.ok(costKeys(w).includes("script-r0-rewrite-2"));
  });

  for (const [name, review] of [
    ["is not JSON", "not json"],
    ["names a chapter that does not exist", JSON.stringify({ weak: [{ chapter: 99, notes: "x" }] })],
  ] as const) {
    it(`keeps the draft when the editor reply ${name}`, async () => {
      const w = world({ chat: replies(review) });
      const res = await writeScript(w.deps, ctx);
      assert.ok(res.ok && !res.data.pending);
      assert.equal(script(w).chapters[1].text, SECOND);
      assert.equal(tasks(w).filter((t) => t === "review").length, 1);
      assert.equal(w.prompts.length, 4);
    });
  }

  it("keeps the draft when the editor provider fails", async () => {
    const reply = replies();
    const w = world({
      chat: (task, messages) => {
        if (task === "review") throw new Error("provider down");
        return reply(task, messages);
      },
    });
    const res = await writeScript(w.deps, ctx);
    assert.ok(res.ok && !res.data.pending);
    assert.equal(script(w).chapters[1].text, SECOND);
    assert.ok(String(w.s3Objects.get(`${WORK}/draft-r0/review.json`)).includes("provider down"));
  });

  it("keeps the draft when a rewrite is unusable and does not ask again", async () => {
    const reply = replies(JSON.stringify({ weak: [{ chapter: 2, notes: "flat" }] }));
    const w = world({
      chat: (task, messages) => (messages[1]!.content.includes("Draft to rewrite") ? "not json" : reply(task, messages)),
    });
    const res = await writeScript(w.deps, ctx);
    assert.ok(res.ok && !res.data.pending);
    assert.equal(script(w).chapters[1].text, SECOND);
    assert.equal(w.prompts.length, 5);
    assert.ok(costKeys(w).some((k) => k.includes("failed")));
    // The script step itself succeeded, whatever the last booked reply was
    const last = w.updates[w.updates.length - 1]!;
    assert.equal((last.values[":state"] as { status: string }).status, "done");
  });

  it("a retry skips saved chapters", async () => {
    const w = world({
      s3: {
        [`${WORK}/draft-r0/outline.json`]: JSON.stringify(OUTLINE),
        [`${WORK}/draft-r0/chapter-1.json`]: JSON.stringify({ text: FIRST }),
      },
    });
    const res = await writeScript(w.deps, ctx);
    assert.ok(res.ok);
    assert.deepEqual(tasks(w), ["chapter", "review"]);
  });

  it("a rebuild writes anew", async () => {
    const w = world({
      reviewComments: [{ scope: "rebuild", text: "slower", at: 1 }],
      s3: {
        [`${WORK}/draft-r0/outline.json`]: JSON.stringify(OUTLINE),
        [`${WORK}/draft-r0/chapter-1.json`]: JSON.stringify({ text: FIRST }),
      },
    });
    const res = await writeScript(w.deps, ctx);
    assert.ok(res.ok);
    assert.equal(tasks(w)[0], "outline");
    assert.ok(promptText(w, "outline").includes("slower"));
    assert.ok(w.s3Objects.has(`${WORK}/draft-r1/chapter-1.json`));
  });

  it("a short chapter is rejected and billed", async () => {
    const w = world({ s3: { [`${WORK}/draft-r0/outline.json`]: JSON.stringify(OUTLINE) } });
    useRealSetting(w);
    const res = await buildScript(w.deps, input, ctx);
    assert.equal(res.ok, false);
    assert.equal(costKeys(w).filter((k) => k.includes("failed")).length, 1);
    assert.equal(w.s3Objects.has(`${WORK}/draft-r0/chapter-1.json`), false);
  });

  it("an outline without the planned chapters is rejected and billed", async () => {
    const w = world({ bible: { ...bible, length: { minMinutes: 8, maxMinutes: 12 } } });
    useRealSetting(w);
    const res = await buildScript(w.deps, input, ctx);
    assert.equal(res.ok, false);
    assert.equal(costKeys(w).filter((k) => k.includes("failed")).length, 1);
  });

  it("stops before a model call once the cap is reached", async () => {
    const w = world({ video: { costs: { old: { step: "script", provider: "openrouter", model: "m", usd: 1000, units: 1, key: "old" } } } });
    const res = await buildScript(w.deps, input, ctx);
    assert.ok(!res.ok && res.error.type === "Policy");
    assert.equal(w.prompts.length, 0);
  });
});

describe("script step loop", () => {
  it("does not validate while the script is still being written", async () => {
    const ops: string[] = [];
    const invoker: Invoker = {
      async call(_t, op) {
        ops.push(op);
        return ok({ pending: true }) as never;
      },
    };
    const res = await stepScript(invoker, { ...input, pitchId: VIDEO }, ctx);
    assert.deepEqual(res, ok({ pending: true }));
    assert.deepEqual(ops, ["build.script"]);
  });

  it("the workflow repeats Script while it is pending", () => {
    const def = buildStateMachineDefinition({ apiArn: "a", renderMachineArn: "m", renderQueueUrl: "q", stage: "dev" });
    const state = def.States.Script;
    assert.ok(state?.Type === "Task");
    assert.equal(state.Next, "ScriptMore");
    assert.deepEqual(state.ResultSelector, { "pending.$": "$.data.pending" });
    assert.equal(state.ResultPath, "$.script");
    assert.deepEqual(def.States.ScriptMore, {
      Type: "Choice",
      Choices: [{ Variable: "$.script.pending", BooleanEquals: true, Next: "Script" }],
      Default: "PlanScenes",
    });
  });
});
