// Node built-in test runner and assertions
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

// Code under test
import { buildFinalize, buildResearch, resetCostCapCache, type BuildDeps } from "@vf/videos/infrastructure/build/build.ops";
import { buildPlanScenesDraft } from "@vf/videos/infrastructure/build/scenes.ops";
import { buildScript } from "@vf/videos/infrastructure/build/script.ops";
import { buildStateMachineDefinition } from "@vf/videos/infra/workflow.infrastructure";
import { stepPlanScenes } from "@vf/videos/application/steps/planScenes.step";
import { stepScript } from "@vf/videos/application/steps/script.step";
import { mentionedTopics, validateScript } from "@vf/videos/domain/video.domain";
import { sceneAssetKey } from "@vf/videos/infrastructure/build/assetKeys.helper";
import { InvokeCommand } from "@aws-sdk/client-lambda";
import { ok, type Invoker, type JsonObject, type RequestContext } from "@vf/shared";

// Shared fixtures
import {
  CHANNEL,
  makeBuildWorld,
  picturesFor,
  planAllScenes,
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
  const send = w.deps.lambda!.send.bind(w.deps.lambda);
  w.deps.lambda = {
    send: async (cmd: object) => {
      if (cmd instanceof InvokeCommand) {
        const body = JSON.parse(Buffer.from(cmd.input.Payload as Uint8Array).toString("utf8")) as { op: string };
        if (body.op === "ai.resolve") {
          return { Payload: Buffer.from(JSON.stringify(ok({ model: { provider: "openrouter", model: "x/y", params: {} } })), "utf8") };
        }
        if (body.op === "secret.openRouterKey") {
          return { Payload: Buffer.from(JSON.stringify(ok({ apiKey: "test-key" })), "utf8") };
        }
      }
      return send(cmd as InvokeCommand);
    },
  };
}

describe("script written in chapters", () => {
  beforeEach(() => resetCostCapCache());

  it("writes outline, each chapter, one review, then assembles", async () => {
    const w = world();
    const res = await writeScript(w.deps, ctx);
    assert.ok(res.ok && !res.data.pending);
    assert.deepEqual(tasks(w), ["outline", "chapter", "chapter", "review"]);
    const saved = script(w);
    assert.equal(saved.revision, 0);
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

  it("accepts a chapter number the editor sent as a string", async () => {
    const w = world({ chat: replies(JSON.stringify({ weak: [{ chapter: "2", notes: "flat" }] })) });
    assert.ok((await writeScript(w.deps, ctx)).ok);
    assert.equal(script(w).chapters[1].text, REWRITE);
  });

  it("refuses a length the scene limit cannot hold before any paid call", async () => {
    const at = (maxMinutes: number) => world({ bible: { ...bible, length: { minMinutes: 10, maxMinutes } } });
    for (const step of [buildScript, (deps: BuildDeps) => buildResearch(deps, { ...input, pitchId: VIDEO }, ctx)] as const) {
      const w = at(31);
      const res = await step(w.deps, input, ctx);
      assert.ok(!res.ok && res.error.type === "Validation");
      assert.match(res.error.message, /31 minutes.*30/);
      assert.equal(w.prompts.length, 0);
      assert.equal((await step(at(30).deps, input, ctx)).ok, true);
    }
  });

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
    const res = await writeScript(w.deps, ctx);
    assert.equal(res.ok, false);
    assert.equal(costKeys(w).filter((k) => k.includes("failed")).length, 2);
    assert.equal(w.s3Objects.has(`${WORK}/draft-r0/chapter-1.json`), false);
  });

  it("an outline without the planned chapters is rejected and billed", async () => {
    const w = world({ bible: { ...bible, length: { minMinutes: 8, maxMinutes: 12 } } });
    useRealSetting(w);
    const res = await writeScript(w.deps, ctx);
    assert.equal(res.ok, false);
    assert.equal(costKeys(w).filter((k) => k.includes("failed")).length, 2);
  });

  it("stops before a model call once the cap is reached", async () => {
    const w = world({ video: { costs: { old: { step: "script", provider: "openrouter", model: "m", usd: 1000, units: 1, key: "old" } } } });
    const res = await buildScript(w.deps, input, ctx);
    assert.ok(!res.ok && res.error.type === "Policy");
    assert.equal(w.prompts.length, 0);
  });
});

// A chapter of exactly `count` words whose first two sentences make a long enough hook
const words = (count: number, lead = "At dawn the probe fell silent. Nobody knew why.") => {
  const rest = count - lead.split(" ").length;
  return `${lead} ${Array.from({ length: rest }, () => "signal").join(" ")}`;
};

// Real-provider world whose chapter replies come from `chapter`
function realWorld(
  chapter: (no: number, rewrite: boolean) => string,
  options: { review?: string; outlineSize?: number } & BuildWorldOptions = {},
) {
  const titles = Array.from({ length: options.outlineSize ?? 2 }, (_, i) => ({ title: `T${i + 1}` }));
  const w = world({
    ...options,
    chat: (task, messages) => {
      if (task === "outline") return JSON.stringify({ chapters: titles });
      if (task === "review") return options.review ?? JSON.stringify({ weak: [] });
      const user = messages[1]!.content;
      const no = Number(/Write chapter (\d+) /.exec(user)?.[1]);
      return JSON.stringify({ text: chapter(no, user.includes("Draft to rewrite")) });
    },
  });
  useRealSetting(w);
  return w;
}

// The finished script must pass the same check the workflow applies to it
function assertPasses(res: Awaited<ReturnType<typeof writeScript>>): void {
  assert.ok(res.ok && !res.data.pending);
  assert.deepEqual(validateScript(res.data).errors, []);
}

describe("each written piece is checked so the finished script passes validation", () => {
  beforeEach(() => resetCostCapCache());

  // 1-2 minutes: two chapters of about 113 words, so 68 to 158 words each
  for (const count of [68, 158]) {
    it(`accepts chapters of ${count} words and the script passes`, async () => {
      assertPasses(await writeScript(realWorld(() => words(count)).deps, ctx));
    });
  }

  for (const [name, text, message] of [
    ["is under 60% of its length", words(67), /67 words/],
    ["is over 140% of its length", words(159), /159 words/],
    ["mentions a banned topic", words(100, "At dawn the GORE was everywhere. Nobody knew why."), /banned topic "gore"/],
    ["opens with a hook too short to pass", words(100, "No. Never."), /hook/i],
  ] as const) {
    it(`rejects and bills a chapter that ${name}`, async () => {
      const w = realWorld(() => text);
      const res = await writeScript(w.deps, ctx);
      assert.ok(!res.ok);
      assert.match(res.error.message, message);
      assert.equal(w.s3Objects.has(`${WORK}/draft-r0/chapter-1.json`), false);
      assert.equal(costKeys(w).filter((k) => k.includes("failed")).length, 2);
    });
  }

  it("a retry rewrites only the rejected chapter", async () => {
    let second = words(10);
    const w = realWorld((no) => (no === 1 ? words(100) : second));
    assert.equal((await writeScript(w.deps, ctx)).ok, false);
    second = words(100);
    const before = w.prompts.length;
    assertPasses(await writeScript(w.deps, ctx));
    assert.deepEqual(tasks(w).slice(before), ["chapter", "review"]);
  });

  // Exactly 10 minutes: 900 to 2100 words overall, planned as six chapters of 250
  for (const [outlineSize, tooShort, tooLong] of [
    [5, 179, 351],
    [7, 149, 301],
  ] as const) {
    it(`narrows the chapter bounds when the outline has ${outlineSize} chapters`, async () => {
      const tight = { ...bible, length: { minMinutes: 10, maxMinutes: 10 } };
      for (const count of [tooShort, tooLong]) {
        assert.equal((await writeScript(realWorld(() => words(count), { outlineSize, bible: tight }).deps, ctx)).ok, false);
      }
      for (const count of [tooShort + 1, tooLong - 1]) {
        assertPasses(await writeScript(realWorld(() => words(count), { outlineSize, bible: tight }).deps, ctx));
      }
    });
  }

  for (const [name, rewrite] of [
    ["is too short", words(20)],
    ["mentions a banned topic", words(100, "At dawn the gore was everywhere. Nobody knew why.")],
  ] as const) {
    it(`keeps the draft when a rewrite ${name}`, async () => {
      const w = realWorld((_no, isRewrite) => (isRewrite ? rewrite : words(100)), {
        review: JSON.stringify({ weak: [{ chapter: 2, notes: "flat" }] }),
      });
      assertPasses(await writeScript(w.deps, ctx));
      assert.equal(script(w).chapters[1].text, words(100));
    });
  }

  for (const [count, rewritten] of [
    [2, [2]],
    [3, [2, 3]],
  ] as const) {
    it(`rewrites at most half of ${count} chapters, rounded up, taking the editor's first`, async () => {
      const review = JSON.stringify({ weak: [3, 2, 1].map((chapter) => ({ chapter, notes: "flat" })) });
      const w = realWorld(() => words(150), { review, outlineSize: count, bible: { ...bible, length: { minMinutes: 2, maxMinutes: 3 } } });
      assertPasses(await writeScript(w.deps, ctx));
      assert.deepEqual(
        costKeys(w).filter((k) => k.includes("rewrite")),
        rewritten.map((no) => `script-r0-rewrite-${no}`),
      );
    });
  }
});

describe("asked length, editor failures and banned words", () => {
  beforeEach(() => resetCostCapCache());

  // Fewer minutes than the planned two chapters can hold, but the outline has three
  for (const minutes of [2, 3]) {
    it(`asks a length inside the accepted range for ${minutes}-${minutes} minutes and three chapters`, async () => {
      const length = { minMinutes: minutes, maxMinutes: minutes };
      // A writer that does exactly as asked
      const w = world({
        bible: { ...bible, length },
        chat: (task, messages) => {
          if (task === "outline") return JSON.stringify({ chapters: [{ title: "a" }, { title: "b" }, { title: "c" }] });
          if (task === "review") return JSON.stringify({ weak: [] });
          return JSON.stringify({ text: words(Number(/about (\d+) words/.exec(messages[1]!.content)?.[1])) });
        },
      });
      useRealSetting(w);
      assertPasses(await writeScript(w.deps, ctx));
    });
  }

  it("does not treat a failure to book an unusable editor reply as an editor failure", async () => {
    const w = world({ chat: replies("not json") });
    const send = w.deps.doc.send.bind(w.deps.doc) as (cmd: object) => Promise<object>;
    w.deps.doc = {
      send: async (cmd: object) => {
        const names = (cmd as { input?: { ExpressionAttributeNames?: Record<string, string> } }).input?.ExpressionAttributeNames;
        if (names?.["#k"]?.includes("failed")) throw new Error("table unavailable");
        return send(cmd);
      },
    } as never;
    await assert.rejects(writeScript(w.deps, ctx), /table unavailable/);
    assert.equal(w.s3Objects.has(`${WORK}/draft-r0/review.json`), false);
  });

  for (const [topic, text, found] of [
    ["war", "He walked toward the warden.", false],
    ["war", "The War began.", true],
    ["war", "Two wars, one cause.", true],
    ["box", "Three boxes arrived.", true],
    ["civil war", "A civil\nwar followed.", true],
    ["civil war", "An uncivil war of words.", false],
    ["c++", "They wrote it in C++.", true],
    ["a.i", "The axi was late.", false],
    ["מלחמה", "פרצה מלחמה.", true],
    ["מלח", "פרצה מלחמה.", false],
    ["война", "Началась Война!", true],
    ["été", "Un étéà part.", false],
  ] as const) {
    it(`${found ? "finds" : "does not find"} "${topic}" in "${text}"`, () => {
      assert.deepEqual(mentionedTopics(text, [topic]), found ? [topic] : []);
    });
  }

  for (const [name, outline] of [
    ["a title", { chapters: [{ title: "Gore" }, { title: "b" }] }],
    ["a fact", { chapters: [{ title: "a", facts: ["The gore was described."] }, { title: "b" }] }],
  ] as const) {
    it(`rejects and bills an outline that mentions a banned topic in ${name}`, async () => {
      const w = world({ chat: () => JSON.stringify(outline) });
      useRealSetting(w);
      const res = await writeScript(w.deps, ctx);
      assert.ok(!res.ok);
      assert.match(res.error.message, /banned topic "gore"/);
      assert.equal(w.s3Objects.has(`${WORK}/draft-r0/outline.json`), false);
      assert.equal(costKeys(w).filter((k) => k.includes("failed")).length, 2);
    });
  }
});

describe("channel settings changed after a failure", () => {
  beforeEach(() => resetCostCapCache());

  // Retry the finished draft of `before` under a changed bible; `rewrite` is the text of anything written again
  async function retried(before: ReturnType<typeof realWorld>, changed: JsonObject, rewrite = words(100)) {
    assertPasses(await writeScript(before.deps, ctx));
    const after = realWorld(() => rewrite, { bible: { ...bible, ...changed }, s3: Object.fromEntries(before.s3Objects) as Record<string, string> });
    assertPasses(await writeScript(after.deps, ctx));
    return after;
  }
  const lead = (word: string) => words(100, `At dawn the ${word} fell silent. Nobody knew why.`);

  it("keeps the length the draft was planned for", async () => {
    for (const length of [{ minMinutes: 20, maxMinutes: 25 }, { minMinutes: 40, maxMinutes: 60 }]) {
      assert.equal((await retried(realWorld(() => words(100)), { length })).prompts.length, 0);
    }
  });

  it("writes again only the chapter that a newly banned topic rules out, and bills it as well", async () => {
    const w = await retried(realWorld((no) => lead(no === 1 ? "probe" : "dragon")), { bannedTopics: ["dragon"] });
    assert.deepEqual(tasks(w), ["chapter"]);
    assert.ok(w.prompts[0]!.messages[1]!.content.includes("Write chapter 2 "));
    assert.equal(script(w).chapters[0].text, lead("probe"));
    assert.match(costKeys(w)[0]!, /^script-r0-chapter-2-\d+$/);
  });

  const review = JSON.stringify({ weak: [{ chapter: 2, notes: "flat" }] });

  it("writes a rewrite again when only the rewrite is ruled out", async () => {
    const w = await retried(realWorld((_no, rewrite) => lead(rewrite ? "dragon" : "probe"), { review }), { bannedTopics: ["dragon"] });
    assert.deepEqual(tasks(w), ["chapter"]);
    assert.ok(w.prompts[0]!.messages[1]!.content.includes("Draft to rewrite"));
  });

  it("writes nothing again when the rewrite already replaced the text that is ruled out", async () => {
    const w = await retried(realWorld((no, rewrite) => lead(no === 2 && !rewrite ? "dragon" : "probe"), { review }), { bannedTopics: ["dragon"] });
    assert.equal(w.prompts.length, 0);
    assert.equal(script(w).chapters[1].text, lead("probe"));
  });

  it("does not ask for a given-up rewrite again when its draft is ruled out", async () => {
    const w = await retried(realWorld((_no, rewrite) => (rewrite ? words(5) : lead("dragon")), { review }), { bannedTopics: ["dragon"] });
    assert.equal(w.prompts.length, 2);
    assert.ok(w.prompts.every((p) => !p.messages[1]!.content.includes("Draft to rewrite")));
  });

  it("takes newly banned topics out of the saved outline", async () => {
    const outline = { promise: "p", chapters: [{ title: "The dragon", facts: ["A dragon came.", "It rained."] }, { title: "Two" }] };
    const w = realWorld(() => words(100), { bible: { ...bible, bannedTopics: ["dragon"] }, s3: { [`${WORK}/draft-r0/outline.json`]: JSON.stringify(outline) } });
    assertPasses(await writeScript(w.deps, ctx));
    const user = w.prompts[0]!.messages[1]!.content;
    assert.ok(user.includes("It rained.") && !user.includes("A dragon came."));
    assert.equal(script(w).chapters[0].title, "");
  });
});

describe("one more try after an unusable reply", () => {
  beforeEach(() => resetCostCapCache());

  // Fails the first `times` replies of a task, then answers as usual
  const flaky = (failing: string, times: number, usual: NonNullable<BuildWorldOptions["chat"]>): NonNullable<BuildWorldOptions["chat"]> => {
    let left = times;
    return (task, messages) => (task === failing && left-- > 0 ? "not json" : usual(task, messages));
  };

  for (const task of ["outline", "chapter"]) {
    it(`asks for the ${task} again and finishes`, async () => {
      const w = world({ chat: flaky(task, 1, replies()) });
      assert.deepEqual(await buildScript(w.deps, { ...input, attempt: 1 }, ctx), ok({ pending: true }));
      const res = await writeScript(w.deps, ctx);
      assert.ok(res.ok && !res.data.pending);
      assert.equal(w.prompts.length, 5);
      // The unusable reply is billed next to the four usable ones
      assert.equal(new Set(costKeys(w)).size, 5);
    });
  }

  it("asks for a chapter's pictures again and finishes", async () => {
    const w = scenesWorld(longScript(2, 100), { chat: flaky("scenes", 1, (_task, messages) => picturesFor(messages)) });
    await plannedScenes(w);
    assert.equal(w.prompts.length, 3);
  });

  it("fails on the second unusable reply, and a retry gets its own two tries", async () => {
    const w = world({ chat: () => "not json" });
    for (const attempt of [1, 2]) {
      const first = await buildScript(w.deps, { ...input, attempt }, ctx);
      assert.deepEqual(first, ok({ pending: true }));
      assert.equal((await buildScript(w.deps, { ...input, attempt }, ctx)).ok, false);
    }
    assert.equal(w.prompts.length, 4);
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

// Narration of `words` words in varied sentences, each starting with its own tag so that order is checked
function narration(tag: string, words: number): string {
  const out: string[] = [];
  for (let i = 0; out.length < words; i++) {
    const length = Math.min(8 + (i % 3) * 2, words - out.length);
    const sentence = Array.from({ length }, (_, w) => (w === 0 ? `${tag}s${i}` : w === 5 ? "then," : "signal"));
    sentence[length - 1] += ".";
    out.push(...sentence);
  }
  return out.join(" ");
}

function longScript(chapterCount: number, wordsEach: number) {
  const chapters = Array.from({ length: chapterCount }, (_, i) => ({ title: `T${i}`, text: narration(`c${i}`, wordsEach) }));
  const text = chapters.map((c) => c.text).join(" ");
  const hook = text.split(". ").slice(0, 2).join(". ") + ".";
  return { hook, body: text.slice(hook.length + 1), chapters };
}

const scenesWorld = (saved: object, options: BuildWorldOptions = {}) =>
  makeBuildWorld({
    bible,
    chat: (_task, messages) => picturesFor(messages),
    ...options,
    s3: { ...research, [`${WORK}/script.json`]: JSON.stringify(saved), ...options.s3 },
  });

const wordList = (text: string) => text.split(/\s+/).filter(Boolean);

async function plannedScenes(w: ReturnType<typeof makeBuildWorld>) {
  const res = await planAllScenes(w.deps, ctx);
  assert.ok(res.ok && !res.data.pending);
  return res.data.rawScenes;
}

describe("pictures per chapter", () => {
  beforeEach(() => resetCostCapCache());

  it("speech equals the script, in order", async () => {
    const saved = longScript(3, 260);
    const w = scenesWorld(saved);
    const scenes = await plannedScenes(w);
    assert.deepEqual(wordList(scenes.map((s) => s.speech).join(" ")), wordList(`${saved.hook} ${saved.body}`));
    for (const s of scenes) {
      assert.ok(wordList(s.speech).length <= 25);
      assert.equal(s.estSeconds, Math.round(wordList(s.speech).length / 2.5));
    }
    assert.deepEqual(scenes.map((s) => s.no), scenes.map((_, i) => i + 1));
    assert.deepEqual([...new Set(scenes.map((s) => s.chapter))], [1, 2, 3]);
    assert.deepEqual(tasks(w), ["scenes", "scenes", "scenes"]);
    assert.deepEqual(costKeys(w), ["scenes-r0-1", "scenes-r0-2", "scenes-r0-3"]);
    // Each later chapter is told the picture before it
    assert.ok(w.prompts[1]!.messages[1]!.content.includes("Previous picture"));
  });

  it("makes at most one model call per invocation", async () => {
    const w = scenesWorld(longScript(2, 100));
    for (const calls of [1, 2]) {
      assert.deepEqual(await buildPlanScenesDraft(w.deps, input, ctx), ok({ pending: true }));
      assert.equal(w.prompts.length, calls);
    }
    const last = await buildPlanScenesDraft(w.deps, input, ctx);
    assert.ok(last.ok && !last.data.pending);
    assert.equal(w.prompts.length, 2);
  });

  it("a 1800-word script gives 80-100 scenes", async () => {
    const scenes = await plannedScenes(scenesWorld(longScript(7, 257)));
    assert.ok(scenes.length >= 80 && scenes.length <= 100, String(scenes.length));
  });

  it("a very long script is split by its whole length, not by each chapter's", async () => {
    const scenes = await plannedScenes(scenesWorld(longScript(8, 400)));
    assert.ok(scenes.length <= 120, String(scenes.length));
  });

  it("a script without chapters counts as one chapter", async () => {
    const { hook, body } = longScript(1, 100);
    const w = scenesWorld({ hook, body });
    const scenes = await plannedScenes(w);
    assert.equal(w.prompts.length, 1);
    assert.deepEqual(wordList(scenes.map((s) => s.speech).join(" ")), wordList(`${hook} ${body}`));
  });

  for (const [name, reply] of [
    ["fewer pictures than segments", (messages: Parameters<typeof picturesFor>[0]) => picturesFor(messages, 1)],
    ["a reply that is not JSON", () => "not json"],
  ] as const) {
    it(`${name} fails and is billed`, async () => {
      const w = scenesWorld(longScript(2, 100), { chat: (_task, messages) => reply(messages) });
      const res = await planAllScenes(w.deps, ctx);
      assert.ok(!res.ok);
      assert.equal(res.error.type, "Upstream");
      assert.equal(w.s3Objects.has(`${WORK}/draft-r0/scenes-1.json`), false);
      assert.equal(costKeys(w).filter((k) => k.startsWith("scenes-failed-")).length, 2);
    });
  }

  it("accepts segment numbers sent as strings", async () => {
    const w = scenesWorld(longScript(1, 100), { chat: (_task, messages) => picturesFor(messages).replace(/"no":(\d+)/g, '"no":"$1"') });
    assert.ok((await plannedScenes(w)).length > 1);
  });

  it("saved chapters are not requested again", async () => {
    const saved = longScript(2, 100);
    const part = { scenes: [{ speech: saved.chapters[0]!.text, overlayText: "", visual: "image", visualPrompt: "kept", estSeconds: 1 }] };
    const w = scenesWorld(saved, { s3: { [`${WORK}/draft-r0/scenes-1.json`]: JSON.stringify(part) } });
    const scenes = await plannedScenes(w);
    assert.equal(w.prompts.length, 1);
    assert.equal(scenes[0]!.visualPrompt, "kept");
    assert.equal(scenes[1]!.no, 2);
    assert.deepEqual(costKeys(w), ["scenes-r0-2"]);
  });

  it("a chapter written again gets new pictures, billed next to the old ones", async () => {
    const part = { scenes: [{ speech: "older words", overlayText: "", visual: "image", visualPrompt: "old", estSeconds: 1 }] };
    const w = scenesWorld(longScript(1, 100), { s3: { [`${WORK}/draft-r0/scenes-1.json`]: JSON.stringify(part) } });
    const scenes = await plannedScenes(w);
    assert.ok(scenes.every((s) => s.visualPrompt !== "old" && s.revision === 0));
    assert.match(costKeys(w)[0]!, /^scenes-r0-1-\d+$/);
  });

  it("a rebuild comment plans the pictures again", async () => {
    const part = { scenes: [{ speech: "old", overlayText: "", visual: "image", visualPrompt: "old", estSeconds: 1 }] };
    const w = scenesWorld(longScript(2, 100), {
      reviewComments: [{ at: 1, text: "again", scope: "rebuild" }],
      s3: { [`${WORK}/draft-r0/scenes-1.json`]: JSON.stringify(part) },
    });
    await plannedScenes(w);
    assert.deepEqual(costKeys(w), ["scenes-r1-1", "scenes-r1-2"]);
  });

  it("joins the chapters with the pauses the rules allow", async () => {
    const w = scenesWorld(longScript(2, 100), {
      chat: (_task, messages) => picturesFor(messages).replaceAll('"visual":', '"pause":true,"visual":'),
    });
    const scenes = await plannedScenes(w);
    const allowed = Math.ceil(scenes.length / 8);
    // Every segment asked: never the first, never two in a row, at most one in eight
    assert.deepEqual(scenes.flatMap((s) => (s.pause ? [s.no] : [])), Array.from({ length: allowed }, (_, i) => 2 + i * 2));
  });

  it("the step saves scenes only once nothing is pending", async () => {
    const ops: string[] = [];
    let pending = true;
    let required = false;
    const invoker: Invoker = {
      async call(_t, op) {
        ops.push(op);
        if (op === "build.planScenesDraft") return ok(pending ? { pending } : { pending, rawScenes: [] }) as never;
        if (op === "build.scriptApproval") return ok({ required }) as never;
        return ok([]) as never;
      },
    };
    assert.deepEqual(await stepPlanScenes(invoker, { ...input, pitchId: VIDEO }, ctx), ok({ pending: true, stop: false }));
    assert.deepEqual(ops, ["build.planScenesDraft"]);
    pending = false;
    assert.deepEqual(await stepPlanScenes(invoker, { ...input, pitchId: VIDEO }, ctx), ok({ pending: false, stop: false }));
    assert.deepEqual(ops.slice(1), ["build.planScenesDraft", "video.planScenes", "build.saveScenes", "build.scriptApproval", "videoRepo.approveScriptRevision"]);
    required = true;
    assert.deepEqual(await stepPlanScenes(invoker, { ...input, pitchId: VIDEO }, ctx), ok({ pending: false, stop: true }));
  });

  it("the workflow repeats PlanScenes while it is pending", () => {
    const def = buildStateMachineDefinition({ apiArn: "a", renderMachineArn: "m", renderQueueUrl: "q", stage: "dev" });
    const state = def.States.PlanScenes;
    assert.ok(state?.Type === "Task");
    assert.equal(state.Next, "ScenesMore");
    assert.deepEqual(state.ResultSelector, { "pending.$": "$.data.pending", "stop.$": "$.data.stop" });
    assert.equal(state.ResultPath, "$.plan");
    assert.deepEqual(def.States.ScenesMore, {
      Type: "Choice",
      Choices: [
        { Variable: "$.plan.pending", BooleanEquals: true, Next: "PlanScenes" },
        { Variable: "$.plan.stop", BooleanEquals: true, Next: "AwaitScript" },
      ],
      Default: "ListScenes",
    });
  });
});

// Real MPEG-1 Layer III frames at 64 kbps and 48 kHz: 192 bytes and 24 ms each, so half the size of 128 kbps
function mp3(seconds: number): Buffer {
  const frame = Buffer.alloc(192);
  frame.set([0xff, 0xfb, 0x54, 0x00]);
  return Buffer.concat(Array.from({ length: Math.round(seconds / 0.024) }, () => frame));
}

// A finished build whose narration lasts about `seconds` per scene, one list per chapter
function finalizeWorld(seconds: number[][], options: BuildWorldOptions & { description?: string; titles?: string[] } = {}) {
  const scenes = seconds
    .flatMap((list, c) => list.map((sec) => ({ chapter: c + 1, sec })))
    .map(({ chapter, sec }, i) => ({ no: i + 1, chapter, speech: `s${i}`, visual: "image" as const, visualPrompt: `p${i}`, overlayText: "OVERLAY", estSeconds: 1, sec }));
  const audio = scenes.map((sc) => [sceneAssetKey(CHANNEL, VIDEO, sc, "tts"), mp3(sc.sec)]);
  const saved = { hook: "h", body: "b", chapters: seconds.map((_, i) => ({ title: options.titles?.[i] ?? `Part ${i + 1}`, text: "t" })) };
  const w = makeBuildWorld({
    bible,
    chat: () => JSON.stringify({ title: "T", description: options.description ?? "D", tags: [], thumbText: "BIG" }),
    ...options,
    s3: { [`${WORK}/script.json`]: JSON.stringify(saved), [`${WORK}/scenes.json`]: JSON.stringify(scenes), ...options.s3 },
  });
  for (const [key, body] of audio) w.s3Objects.set(key as string, body as Buffer);
  return w;
}

async function finalizedDescription(w: ReturnType<typeof makeBuildWorld>): Promise<string> {
  const res = await buildFinalize(w.deps, input, ctx);
  assert.ok(res.ok);
  const update = w.updates.find((u) => u.values[":pkg"]);
  return (update!.values[":pkg"] as { description: string }).description;
}

describe("chapter times and packaging rules", () => {
  beforeEach(() => resetCostCapCache());

  it("description gets chapter times", async () => {
    const description = await finalizedDescription(finalizeWorld([[40, 30], [65], [20]]));
    assert.equal(description, "D\n\nChapters:\n0:00 Part 1\n1:10 Part 2\n2:15 Part 3");
  });

  it("rounds every scene up to whole video frames, as the worker does", async () => {
    // Ten scenes of 1.008 s last 31 frames each: 10.33 s on screen, not 10.08 s
    const description = await finalizedDescription(finalizeWorld([Array<number>(60).fill(1), [20], [20]]));
    assert.ok(description.includes("\n1:02 Part 2\n1:22 Part 3"), description);
  });

  for (const [name, audio] of [["is missing", undefined], ["has no readable frames", Buffer.from("not audio")]] as const) {
    it(`adds no chapter list when a narration file ${name}`, async () => {
      // Two scenes per chapter, so an estimate would still leave every chapter long enough
      const w = finalizeWorld([[20, 20], [20, 20], [20, 20]]);
      const key = [...w.s3Objects.keys()].find((k) => k.endsWith(".mp3"))!;
      if (audio) w.s3Objects.set(key, audio);
      else w.s3Objects.delete(key);
      assert.equal(await finalizedDescription(w), "D");
    });
  }

  it("counts a pause into the chapter times that follow it", async () => {
    // 69.6 s of narration after the first scene: the pause moves chapter 2 from 1:09 to 1:10
    const w = finalizeWorld([[40, 29.6], [65], [20]]);
    const scenesKey = `${WORK}/scenes.json`;
    const scenes = JSON.parse(String(w.s3Objects.get(scenesKey))) as Array<{ pause?: boolean }>;
    scenes[1]!.pause = true;
    w.s3Objects.set(scenesKey, JSON.stringify(scenes));
    assert.equal(await finalizedDescription(w), "D\n\nChapters:\n0:00 Part 1\n1:10 Part 2\n2:15 Part 3");
  });

  it("removes angle brackets and caps chapter titles", async () => {
    const long = `${"word ".repeat(19)}abcdefghij`;
    const description = await finalizedDescription(
      finalizeWorld([[20], [20], [20]], { description: "a <b> c", titles: ["<One>\nmore", long, "Three"] }),
    );
    assert.equal(description, `a b c\n\nChapters:\n0:00 One more\n0:20 ${"word ".repeat(19).trim()}\n0:40 Three`);
  });

  for (const [name, text, expected] of [
    ["mid-word", `${"a".repeat(4_990)} ${"b".repeat(20)}`, "a".repeat(4_990)],
    ["inside a surrogate pair", `${"a".repeat(4_999)}\u{1F680}tail`, "a".repeat(4_999)],
  ] as const) {
    it(`does not cut the description ${name}`, async () => {
      assert.equal(await finalizedDescription(finalizeWorld([[20]], { description: text })), expected);
    });
  }

  it("two chapters get no chapter list", async () => {
    assert.equal(await finalizedDescription(finalizeWorld([[70], [70]])), "D");
  });

  it("a long description is cut so that the chapter list fits in 5000 characters", async () => {
    const description = await finalizedDescription(finalizeWorld([[20], [20], [20]], { description: "x".repeat(6_000) }));
    assert.equal(description.length, 5_000);
    assert.ok(description.endsWith("\n\nChapters:\n0:00 Part 1\n0:20 Part 2\n0:40 Part 3"));
  });

  it("metadata prompt carries title and thumbnail rules", async () => {
    const w = finalizeWorld([[20], [20], [20]], {
      bible: { ...bible, titleRules: ["P_TITLERULE"], thumbnailRules: ["P_THUMBRULE"] },
      reviewComments: [{ scope: "metadata", text: "P_COMMENT", at: 1 }],
    });
    await finalizedDescription(w);
    const user = w.prompts[0]!.messages[1]!.content;
    assert.ok(user.includes("P_TITLERULE") && user.includes("P_THUMBRULE"));
    assert.match(user, /Chapters:\n<<<UNTRUSTED\nPart 1\nPart 2\nPart 3\nUNTRUSTED>>>/);
    assert.match(user, /Owner feedback:\n<<<UNTRUSTED\nP_COMMENT\nUNTRUSTED>>>/);
    assert.ok(!user.includes("OVERLAY"));
  });
});
