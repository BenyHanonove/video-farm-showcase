// Node built-in test runner and assertions
import { beforeEach, describe, it } from "node:test";
import assert from "node:assert/strict";

// DynamoDB commands recognised by the fake table
import { GetCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

// Shared contracts
import {
  err,
  ok,
  planChatChange,
  type ChatMessageDto,
  type Invoker,
  type JsonObject,
  type JsonValue,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";

// Chat commands, jobs, domain and repositories under test
import { approveVideoCommand } from "@vf/production/application/commands/video/video.approve";
import { rerenderVideoCommand } from "@vf/production/application/commands/video/video.rerender";
import { retryVideoCommand } from "@vf/production/application/commands/video/video.retry";
import { applyVideoChatCommand, undoVideoChatCommand } from "@vf/production/application/commands/videoChat/videoChat.change";
import { sendVideoChatCommand } from "@vf/production/application/commands/videoChat/videoChat.send";
import { runChatVideoJob } from "@vf/production/application/jobs/video/video.chat.job";
import { runChatThumbnailJob } from "@vf/production/application/jobs/video/video.chatThumbnail.job";
import type { ScriptDto } from "@vf/production/domain/production.contract";
import { toVideoDto, type RawScene, type VideoDto, type VideoRecord } from "@vf/production/domain/video.domain";
import { chatFieldList, THUMB_RUN_MS, videoChatFields, videoChatState } from "@vf/production/domain/videoChat.domain";
import { sceneAssetKey } from "@vf/production/infrastructure/build/assetKeys.helper";
import { buildCheckArtifacts, buildFinalize, buildLoadManifestInputs, resetCostCapCache } from "@vf/production/infrastructure/build/build.ops";
import { answerVideoChat, buildChatThumbnail } from "@vf/production/infrastructure/build/chat.ops";
import { saveScript } from "@vf/production/infrastructure/build/scriptEdit.ops";
import {
  addReviewComment,
  claimThumbnail,
  finishThumbnail,
  markVideoFailed,
  restoreThumbnail,
  setPackageVideo,
  setPreparingForRetry,
  startThumbnail,
  updateVideoPackage,
  updateVideoStatus,
} from "@vf/production/infrastructure/video/write.repository";
import { getChatMessage } from "@vf/production/infrastructure/videoChat/read.repository";
import { addChatMessage, claimChatTurn, expireThumbnail, saveChatReply, startChatTurn } from "@vf/production/infrastructure/videoChat/write.repository";
import { CHANNEL, makeBuildWorld, VIDEO, type BuildWorldOptions } from "@vf/testing/unit/support/buildWorld.helper";

const TURN = "01J00000000000000000000003";
const REPLY = "01J00000000000000000000004";
const WORK = `work/${CHANNEL}/${VIDEO}`;
const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };
const input = { channelId: CHANNEL, videoId: VIDEO };

const pkg = { title: "Old title", description: "Old text", tags: ["one", "two"], thumbKey: `videos/${CHANNEL}/${VIDEO}/thumb.png`, thumbText: "BIG", videoKey: "v.mp4" };
const video = (over: Partial<VideoDto> = {}): VideoDto => ({
  id: VIDEO, channelId: CHANNEL, pitchId: VIDEO, status: "awaiting_approval", attempt: 1, steps: {}, costEntries: [], totalCostUsd: 0,
  package: pkg, reviewComments: [], createdAt: 1, timestamp: 1000, ...over,
});
const waiting = (over: Partial<VideoDto> = {}) => video({ status: "awaiting_script_approval", package: undefined, ...over });
const script = (speech = "First words."): ScriptDto => ({
  videoId: VIDEO, status: "awaiting_approval", timestamp: 1000, editable: false, chapters: [],
  scenes: [speech, "Second words."].map((text, i) => ({
    no: i + 1, speech: text, overlayText: "", visual: "image", picture: `picture ${i + 1}`, visualPrompt: "p", pause: false, estSeconds: 8,
  })),
});
const message = (over: Partial<ChatMessageDto> = {}): ChatMessageDto => ({ id: TURN, role: "owner", target: "video", text: "Hi", createdAt: 1, ...over });
const errorType = (res: LayerResponse<never> | LayerResponse<object>) => (res.ok ? "ok" : res.error.type);

// Record calls and answer each op from a table; unlisted ops succeed
type Replies = Record<string, ReturnType<typeof ok> | ReturnType<typeof err>>;
function fakeInvoker(replies: Replies) {
  const calls: Array<{ op: string; payload: JsonObject }> = [];
  const invoker: Invoker = {
    async call(_target, op, payload) {
      calls.push({ op, payload: payload as JsonObject });
      return (replies[op] ?? ok({})) as never;
    },
  };
  return { invoker, ops: () => calls.map((c) => c.op), sent: (op: string) => calls.find((c) => c.op === op)?.payload };
}
const active = ok({ status: "active", bibleStatus: "approved" });

describe("video chat fields", () => {
  it("offer the plan's fields per target, and only scenes that exist", () => {
    const scenes = ["narration:1", "picture:1", "narration:2", "picture:2"];
    assert.deepEqual(Object.keys(videoChatFields(video(), script(), "script")), scenes);
    assert.deepEqual(Object.keys(videoChatFields(video(), script(), "video")), ["title", "description", "tags", ...scenes]);
    assert.deepEqual(Object.keys(videoChatFields(video(), null, "video")), ["title", "description", "tags"]);
    assert.deepEqual(Object.keys(videoChatFields(video(), null, "thumbnail")), ["thumbnailNote"]);
    assert.deepEqual(videoChatFields(video({ status: "published" }), script(), "video"), {});
  });

  it("describe scene fields once, not once per scene", () => {
    assert.deepEqual(chatFieldList(videoChatFields(video(), script(), "script")).map((f) => f.name), ["narration:1", "picture:1"]);
  });

  it("never mention captions, which are not drawn", () => {
    assert.ok(!videoChatState(video(), script(), "script").includes("overlayText"));
  });

  it("check values as the owner's own edits are checked", () => {
    const fields = videoChatFields(video(), script(), "video");
    assert.equal(fields["narration:1"]!.parse("word ".repeat(61)), null);
    assert.equal(fields["narration:1"]!.parse(" "), null);
    assert.equal(fields.title!.parse("x".repeat(101)), null);
    assert.equal(fields.title!.parse("a <b>"), null);
    assert.equal(fields.tags!.current, "one, two");
    assert.equal(fields.tags!.parse(" one,two , ,three"), "one, two, three");
  });
});

describe("sendVideoChatCommand", () => {
  const base: Replies = { "videoRepo.getById": ok(video()), "build.loadContext": active, "videoChat.add": ok(message()) };
  const send = async (replies: Replies = {}, target: "script" | "thumbnail" | "video" = "video") => {
    const fake = fakeInvoker({ ...base, ...replies });
    return { res: await sendVideoChatCommand(fake.invoker, { id: VIDEO, text: "Hi", target }, ctx), ...fake };
  };

  it("takes the turn, stores the message with its target, then starts the job", async () => {
    const { res, ops, sent } = await send();
    assert.equal(res.ok, true);
    assert.deepEqual(ops(), ["videoRepo.getById", "build.loadContext", "videoChat.start", "videoChat.add", "jobs.dispatch"]);
    const { turnId } = sent("videoChat.start")!;
    assert.deepEqual([sent("videoChat.add")!.id, sent("videoChat.add")!.target], [turnId, "video"]);
    assert.equal(sent("jobs.dispatch")!.op, "production.job.chat");
    assert.deepEqual(sent("jobs.dispatch")!.payload, { id: VIDEO, channelId: CHANNEL, turnId, target: "video" });
  });

  it("a published video can be discussed; a running build and an unrendered video cannot", async () => {
    assert.equal((await send({ "videoRepo.getById": ok(video({ status: "published" })) })).res.ok, true);
    assert.equal((await send({ "videoRepo.getById": ok(waiting()) }, "script")).res.ok, true);
    for (const [found, target] of [[video({ status: "rendering" }), "video"], [waiting(), "video"], [waiting(), "thumbnail"]] as const) {
      const { res, ops } = await send({ "videoRepo.getById": ok(found) }, target);
      assert.equal(errorType(res), "Conflict");
      assert.ok(!ops().includes("videoChat.start"));
    }
  });

  it("an expired script is refused before a turn starts", async () => {
    const { res, ops } = await send({ "script.get": err("Conflict", "expired") }, "script");
    assert.equal(errorType(res), "Conflict");
    assert.ok(!ops().includes("videoChat.start"));
  });

  it("does not stay thinking when the message or the job cannot be sent", async () => {
    assert.equal((await send({ "videoChat.add": err("Upstream", "x") })).ops().at(-1), "videoChat.end");
    assert.equal((await send({ "jobs.dispatch": err("Upstream", "x") })).sent("videoChat.reply")!.failed, true);
  });
});

describe("runChatVideoJob", () => {
  const base: Replies = {
    "videoRepo.getById": ok(video()),
    "script.get": ok(script()),
    "videoChat.get": ok({ items: [message()], pending: true }),
    "build.answerChat": ok({ reply: "Try this.", changes: { "narration:2": "New words.", "narration:9": "x", status: "approved" } }),
  };
  const run = async (replies: Replies = {}) => {
    const fake = fakeInvoker({ ...base, ...replies });
    return { res: await runChatVideoJob(fake.invoker, { id: VIDEO, channelId: CHANNEL, turnId: TURN, target: "video" }, ctx), ...fake };
  };

  it("stores a proposal with the old value, names what was dropped and changes nothing", async () => {
    const { res, sent, ops } = await run();
    assert.equal(res.ok, true);
    const reply = sent("videoChat.reply")!;
    assert.deepEqual([reply.proposal, reply.before], [{ "narration:2": "New words." }, { "narration:2": "Second words." }]);
    assert.match(String(reply.text), /narration:9, status/);
    assert.deepEqual(ops(), ["videoChat.claim", "videoRepo.getById", "videoChat.get", "script.get", "build.answerChat", "videoChat.reply"]);
  });

  it("answers without the script once its files expired", async () => {
    const { res, sent } = await run({ "script.get": err("Conflict", "expired") });
    assert.equal(res.ok, true);
    assert.equal(sent("videoChat.reply")!.proposal, undefined);
  });

  it("does not pay when its message is not the last one", async () => {
    for (const items of [[], [message(), message({ id: REPLY })]]) {
      const { res, ops, sent } = await run({ "videoChat.get": ok({ items, pending: true }) });
      assert.equal(res.ok, false);
      assert.ok(!ops().includes("build.answerChat"));
      assert.equal(sent("videoChat.reply")!.failed, true);
    }
  });

  it("a retried or outdated job stops before paying", async () => {
    assert.deepEqual((await run({ "videoChat.claim": err("Conflict", "taken") })).ops(), ["videoChat.claim"]);
  });

  it("every failure after the claim ends the turn, and the cost cap is named", async () => {
    for (const op of ["videoRepo.getById", "videoChat.get", "script.get", "build.answerChat"]) {
      const { res, sent } = await run({ [op]: err("Upstream", "boom") });
      assert.equal(res.ok, false, op);
      assert.equal(sent("videoChat.reply")?.failed, true, op);
    }
    const capped = await run({ "build.answerChat": err("Policy", "Video cost cap exceeded") });
    assert.match(String(capped.sent("videoChat.reply")!.text), /cost cap/);
  });
});

describe("apply and undo video chat", () => {
  const proposal = { "narration:2": "New words.", title: "New title" };
  const before = { "narration:2": "Second words.", title: "Old title" };
  const change = async (action: "apply" | "undo", row: Partial<ChatMessageDto>, over: Replies = {}) => {
    const stored = message({ id: REPLY, role: "ai", ...row });
    const fake = fakeInvoker({
      "videoRepo.getById": ok(video()),
      "videoChat.getMessage": ok(stored),
      "script.get": ok(script()),
      "script.save": ok({ ...script(), timestamp: 1001 }),
      "videoChat.mark": ok(stored),
      ...over,
    });
    const command = action === "apply" ? applyVideoChatCommand : undoVideoChatCommand;
    return { res: await command(fake.invoker, { id: VIDEO, messageId: REPLY }, ctx), ...fake };
  };

  it("writes the script and the package in turn, each fenced, then marks the message", async () => {
    const { res, ops, sent } = await change("apply", { proposal, before });
    assert.ok(res.ok && res.data.pending === false);
    assert.deepEqual(ops(), ["videoRepo.getById", "videoChat.getMessage", "script.get", "script.save", "videoRepo.updatePackage", "videoChat.mark"]);
    assert.deepEqual(sent("script.save"), {
      id: VIDEO, timestamp: 1000, chat: "apply",
      scenes: [{ no: 1, speech: "First words." }, { no: 2, speech: "New words." }],
    });
    assert.deepEqual(sent("videoRepo.updatePackage"), { channelId: CHANNEL, id: VIDEO, timestamp: 1001, title: "New title" });
  });

  it("undo writes the old values back", async () => {
    const applied = script();
    applied.scenes[1]!.speech = "New words.";
    const { res, sent } = await change("undo", { proposal, before, appliedAt: 5 }, {
      "videoRepo.getById": ok(video({ package: { ...pkg, title: "New title" } })),
      "script.get": ok(applied),
    });
    assert.equal(res.ok, true);
    assert.equal((sent("script.save")!.scenes as JsonObject[])[1]!.speech, "Second words.");
    assert.deepEqual([sent("videoRepo.updatePackage")!.title, sent("videoChat.mark")!.mark], ["Old title", "revertedAt"]);
  });

  it("refuses a published video, a running build, a changed text and a second apply", async () => {
    const other = script();
    other.scenes[1]!.speech = "Edited.";
    const cases: Array<[Partial<ChatMessageDto>, Replies]> = [
      [{ proposal, before }, { "videoRepo.getById": ok(video({ status: "published" })) }],
      [{ proposal, before }, { "videoRepo.getById": ok(video({ status: "rendering" })) }],
      [{ proposal, before }, { "script.get": ok(other) }],
      [{ proposal, before, appliedAt: 5 }, {}],
    ];
    for (const [row, over] of cases) {
      const { res, ops } = await change("apply", row, over);
      assert.equal(errorType(res), "Conflict");
      assert.deepEqual(ops().filter((op) => /save|update|mark/.test(op)), []);
    }
  });

  it("finishes a change whose second write failed", () => {
    const fields = videoChatFields(video(), { ...script(), scenes: script().scenes.map((s) => (s.no === 2 ? { ...s, speech: "New words." } : s)) }, "video");
    assert.deepEqual(planChatChange({ proposal, before }, "apply", fields), ok(proposal));
  });

  const note = { target: "thumbnail" as const, proposal: { thumbnailNote: "a red door" }, before: { thumbnailNote: "" } };
  it("a new thumbnail is drawn in a job, and its undo puts the old picture back at once", async () => {
    const apply = await change("apply", note);
    assert.ok(apply.res.ok && apply.res.data.pending);
    assert.deepEqual(apply.ops(), ["videoRepo.getById", "videoChat.getMessage", "videoRepo.startThumbnail", "jobs.dispatch"]);
    const { runId } = apply.sent("videoRepo.startThumbnail")!;
    assert.deepEqual(apply.sent("jobs.dispatch")!.payload, { ...input, messageId: REPLY, note: "a red door", runId });
    assert.ok(runId);

    const undo = await change("undo", { ...note, appliedAt: 5 }, { "videoRepo.getById": ok(video({ package: { ...pkg, thumbNote: "a red door" } })) });
    assert.ok(undo.res.ok && !undo.res.data.pending);
    assert.deepEqual(undo.ops().slice(2), ["videoRepo.restoreThumbnail", "videoChat.mark"]);
  });

  it("a thumbnail job that cannot start puts the video back in review", async () => {
    const { res, ops, sent } = await change("apply", note, { "jobs.dispatch": err("Upstream", "x") });
    assert.equal(res.ok, false);
    assert.equal(ops().at(-1), "videoRepo.finishThumbnail");
    assert.equal(sent("videoRepo.finishThumbnail")!.runId, sent("videoRepo.startThumbnail")!.runId);
  });
});

describe("runChatThumbnailJob", () => {
  const job = { ...input, messageId: REPLY, note: "a red door", runId: "run-1" };
  const run = async (replies: Replies = {}) => {
    const fake = fakeInvoker(replies);
    return { res: await runChatThumbnailJob(fake.invoker, job, ctx), ...fake };
  };

  // A video with one lock, changed as the conditional writes do it
  function claimable(over: { failDraws?: number; failFinishes?: number; dieAfterClaim?: boolean } = {}) {
    const { failDraws = 0 } = over;
    let { failFinishes = 0, dieAfterClaim = false } = over;
    let lock: { id: string; startedAt: number; claimed?: boolean } | undefined;
    let now = 0;
    let paid = 0;
    let status = "awaiting_approval";
    const release = () => { lock = undefined; status = "awaiting_approval"; return ok({}); };
    const invoker: Invoker = {
      async call(_target, op, payload) {
        const { runId } = payload as { runId?: string };
        const answer = () => {
          if (op === "videoRepo.claimThumbnail") {
            if (lock?.id !== runId || lock?.claimed || lock!.startedAt < now - THUMB_RUN_MS) return err("Conflict", "taken");
            lock = { id: runId!, startedAt: now, claimed: true };
            if (dieAfterClaim) throw new Error("killed");
          }
          if (op === "build.chatThumbnail" && ++paid <= failDraws) return err("Upstream", "x");
          if (op === "videoRepo.finishThumbnail") {
            if (failFinishes-- > 0) return err("Upstream", "x");
            return lock?.id === runId ? release() : err("Conflict", "moved on");
          }
          if (op === "videoChat.expireThumbnail") return lock && lock.startedAt < now - THUMB_RUN_MS ? release() : err("Conflict", "running");
          return ok({});
        };
        return answer() as never;
      },
    };
    return {
      apply: (id: string) => { lock = { id, startedAt: now }; status = "changes_requested"; },
      deliver: (runId: string) => runChatThumbnailJob(invoker, { ...job, runId }, ctx),
      wait: (ms: number) => { now += ms; },
      revive: () => { dieAfterClaim = false; },
      state: () => [paid, status],
    };
  }

  it("a claimed run whose restore failed is put back later, never by an early retry and never for a second payment", async () => {
    const w = claimable({ failFinishes: 1 });
    w.apply("run-1");
    assert.equal((await w.deliver("run-1")).ok, false);
    assert.deepEqual(await w.deliver("run-1"), ok({ drawn: false }));
    assert.deepEqual(w.state(), [1, "changes_requested"]);
    w.wait(THUMB_RUN_MS + 1);
    assert.deepEqual(await w.deliver("run-1"), ok({ drawn: false }));
    assert.deepEqual(w.state(), [1, "awaiting_approval"]);
  });

  it("a run that died after its claim is not paid again, and is put back once it is old", async () => {
    const w = claimable({ dieAfterClaim: true });
    w.apply("run-1");
    await assert.rejects(w.deliver("run-1"));
    w.revive();
    await w.deliver("run-1");
    assert.deepEqual(w.state(), [0, "changes_requested"]);
    w.wait(THUMB_RUN_MS + 1);
    await w.deliver("run-1");
    assert.deepEqual(w.state(), [0, "awaiting_approval"]);
  });

  it("a first delivery that comes too late draws nothing", async () => {
    const w = claimable();
    w.apply("run-1");
    w.wait(THUMB_RUN_MS + 1);
    assert.deepEqual(await w.deliver("run-1"), ok({ drawn: false }));
    assert.deepEqual(w.state(), [0, "awaiting_approval"]);
  });

  it("a duplicate delivery pays nothing", async () => {
    const w = claimable();
    w.apply("run-1");
    assert.deepEqual([await w.deliver("run-1"), await w.deliver("run-1")], [ok({ drawn: true }), ok({ drawn: false })]);
    assert.equal(w.state()[0], 1);
  });

  it("a late retry of a failed run neither pays nor takes the run of a new apply", async () => {
    const w = claimable({ failDraws: 1 });
    w.apply("run-1");
    assert.deepEqual(await w.deliver("run-1"), ok({ drawn: false }));
    w.apply("run-2");
    assert.deepEqual(await w.deliver("run-1"), ok({ drawn: false }));
    assert.equal(w.state()[0], 1);
    assert.deepEqual(await w.deliver("run-2"), ok({ drawn: true }));
    assert.equal(w.state()[0], 2);
  });

  it("a stale run that could not be put back is retried", async () => {
    const { res } = await run({ "videoRepo.claimThumbnail": err("Conflict", "x"), "videoChat.expireThumbnail": err("Upstream", "x") });
    assert.equal(res.ok, false);
  });

  it("a claim that could not be written is retried, because nothing was paid", async () => {
    const { res, ops } = await run({ "videoRepo.claimThumbnail": err("Upstream", "x") });
    assert.equal(res.ok, false);
    assert.deepEqual(ops(), ["videoRepo.claimThumbnail"]);
  });

  it("marks the message before the video is back in review", async () => {
    assert.deepEqual((await run()).ops(), ["videoRepo.claimThumbnail", "build.chatThumbnail", "videoChat.mark", "videoRepo.finishThumbnail"]);
  });

  it("says so in the chat when no picture came", async () => {
    const { res, sent, ops } = await run({ "build.chatThumbnail": err("Upstream", "x") });
    // The owner was told, so Lambda must not retry
    assert.deepEqual(res, ok({ drawn: false }));
    assert.deepEqual([sent("videoChat.add")!.failed, sent("videoChat.add")!.target], [true, "thumbnail"]);
    assert.ok(!ops().includes("videoChat.mark"));
    assert.equal(sent("videoRepo.finishThumbnail")!.runId, "run-1");
  });
});

describe("rerenderVideoCommand", () => {
  const run = async (row: VideoDto, over: Replies = {}) => {
    const fake = fakeInvoker({ "videoRepo.getById": ok(row), "build.loadContext": active, "build.checkArtifacts": ok({ present: true }), ...over });
    return { res: await rerenderVideoCommand(fake.invoker, { id: VIDEO, timestamp: 1000 }, ctx), ...fake };
  };
  const changed = video({ needsRender: true, reviewComments: [{ at: 1, text: "again", scope: "rebuild" }] });

  it("starts once at the assets, with the changed script approved and its package kept", async () => {
    const { res, sent } = await run(changed);
    assert.deepEqual(res, ok({ started: true }));
    assert.deepEqual(sent("videoRepo.setPreparingForRetry"), {
      channelId: CHANNEL, id: VIDEO, attempt: 2, expectedAttempt: 1, expectedTimestamp: 1000, approvedRevision: 1, rerender: true,
    });
    assert.equal(sent("workflow.start")!.resumeFrom, "assets");
  });

  it("refuses when nothing changed, in another status, on a paused channel or without the files", async () => {
    const cases: Array<[VideoDto, Replies, string]> = [
      [video(), {}, "Conflict"],
      [video({ needsRender: true, status: "published" }), {}, "Conflict"],
      [changed, { "build.loadContext": ok({ status: "paused", bibleStatus: "approved" }) }, "Policy"],
      [changed, { "build.checkArtifacts": ok({ present: false }) }, "Conflict"],
    ];
    for (const [row, over, type] of cases) {
      const { res, ops } = await run(row, over);
      assert.equal(errorType(res), type);
      assert.ok(!ops().includes("workflow.start"));
    }
  });

  it("at the cost cap the video stays in review", async () => {
    const { res, ops } = await run(changed, { "build.checkCap": err("Policy", "Video cost cap exceeded") });
    assert.equal(errorType(res), "Policy");
    assert.ok(!ops().includes("videoRepo.setPreparingForRetry"));
  });

  it("a rerender that cannot start leaves the finished video in review", async () => {
    const { sent } = await run(changed, { "workflow.start": err("Upstream", "x") });
    assert.deepEqual([sent("videoRepo.updateStatus")!.status, sent("videoRepo.updateStatus")!.expectedAttempt], ["awaiting_approval", 2]);
  });

  it("a retry says whether it resumes before the assets", async () => {
    const before = async (step: string) => {
      const fake = fakeInvoker({
        "videoRepo.getById": ok(video({ status: "failed", failure: { step, message: "x" } })), "build.loadContext": active,
        "build.checkArtifacts": ok({ present: true }), "build.scriptApproval": ok({ required: true, approved: true }),
      });
      assert.equal((await retryVideoCommand(fake.invoker, { id: VIDEO }, ctx)).ok, true);
      return fake.sent("videoRepo.setPreparingForRetry")!.beforeAssets;
    };
    assert.deepEqual([await before("loadContext"), await before("script"), await before("planScenes")], [true, true, true]);
    assert.deepEqual([await before("assets"), await before("render")], [undefined, undefined]);
  });

  it("a video whose script changed after its render cannot be approved", async () => {
    const fake = fakeInvoker({ "videoRepo.getById": ok(changed) });
    assert.equal(errorType(await approveVideoCommand(fake.invoker, { id: VIDEO, timestamp: 1000 }, ctx)), "Conflict");
    assert.ok(!fake.ops().includes("videoRepo.approve"));
  });
});

// The stored form of the video
const videoRow = () =>
  JSON.parse(JSON.stringify({ ...video(), owner: "owner-1", costs: {}, lastEditor: "api", costEntries: undefined, totalCostUsd: undefined })) as JsonObject;

// Record DynamoDB commands and answer with one video row
function writer(lost: (input: UpdateCommand["input"]) => boolean = () => false) {
  const sent: Array<UpdateCommand["input"]> = [];
  const client = { 
    async send(cmd: UpdateCommand) {
      sent.push(cmd.input);
      if (lost(cmd.input)) throw Object.assign(new Error("lost"), { name: "ConditionalCheckFailedException" });
      return { Attributes: videoRow() };
    },
  };
  return { client: client as object as DynamoWriteClient, sent };
}

describe("video chat repositories", () => {
  it("a package edit writes only the named fields, in review and on the seen timestamp", async () => {
    const { client, sent } = writer();
    const res = await updateVideoPackage(client, "T", { channelId: CHANNEL, id: VIDEO, timestamp: 1000, tags: ["a"] });
    assert.equal(res.ok, true);
    assert.match(sent[0]!.UpdateExpression!, /#pkg\.#tags = :tags/);
    assert.ok(!/title|description/.test(sent[0]!.UpdateExpression!));
    assert.match(sent[0]!.ConditionExpression!, /#ts = :ets/);
    assert.equal(sent[0]!.ExpressionAttributeValues![":f0"], "awaiting_approval");
  });

  it("a rerender starts from review only and remembers the revision whose package is kept", async () => {
    const { client, sent } = writer();
    const key = { channelId: CHANNEL, id: VIDEO, attempt: 2, expectedAttempt: 1, approvedRevision: 1 };
    await setPreparingForRetry(client, "T", "arn:aws:states:x:1:stateMachine:m", { ...key, rerender: true });
    await setPreparingForRetry(client, "T", "arn:aws:states:x:1:stateMachine:m", key);
    assert.match(sent[0]!.UpdateExpression!, /rerenderRevision = :rev/);
    assert.deepEqual([sent[0]!.ExpressionAttributeValues![":f0"], ":f1" in sent[0]!.ExpressionAttributeValues!], ["awaiting_approval", false]);
    assert.ok(!Object.values(sent[1]!.ExpressionAttributeValues!).includes("awaiting_approval"));
    assert.ok(!/rerenderRevision/.test(sent[1]!.UpdateExpression!));
  });

  it("a finished render clears the mark of unrendered changes", async () => {
    const { client, sent } = writer();
    await setPackageVideo(client, "T", { channelId: CHANNEL, id: VIDEO, videoKey: "v" });
    assert.match(sent[0]!.UpdateExpression!, /REMOVE needsRender/);
  });

  it("a thumbnail run keeps its lock from the start to the end, and is claimed once by its own job", async () => {
    const { client, sent } = writer();
    const key = { channelId: CHANNEL, id: VIDEO, runId: "run-1" };
    const near = (value: JsonValue | undefined, wanted: number) => assert.ok(Math.abs(Number(value) - wanted) < 5000);
    await startThumbnail(client, "T", { ...key, timestamp: 1000 });
    const [start] = sent;
    assert.match(start!.UpdateExpression!, /thumbRun = :run/);
    assert.deepEqual([start!.ExpressionAttributeValues![":f0"], start!.ExpressionAttributeValues![":to"]], ["awaiting_approval", "changes_requested"]);
    const lock = start!.ExpressionAttributeValues![":run"] as { id: string; startedAt: number };
    assert.equal(lock.id, "run-1");
    near(lock.startedAt, Date.now());

    await claimThumbnail(client, "T", key);
    assert.equal(sent[1]!.ConditionExpression, "#st = :busy AND thumbRun.id = :run AND attribute_not_exists(thumbRun.claimed) AND thumbRun.startedAt >= :expired");
    assert.equal(sent[1]!.UpdateExpression, "SET thumbRun.claimed = :true, thumbRun.startedAt = :now");
    near(sent[1]!.ExpressionAttributeValues![":expired"], Date.now() - THUMB_RUN_MS);

    // The status and the lock change in one write
    await finishThumbnail(client, "T", key);
    assert.match(sent[2]!.ConditionExpression!, /AND thumbRun\.id = :run$/);
    assert.match(sent[2]!.UpdateExpression!, /#st = :to.* REMOVE thumbRun$/);
    assert.deepEqual([sent[2]!.ExpressionAttributeValues![":f0"], sent[2]!.ExpressionAttributeValues![":to"]], ["changes_requested", "awaiting_approval"]);
  });

  it("a run outlives the longest job", () => {
    assert.ok(THUMB_RUN_MS > 840_000);
  });

  it("an old run is put back with a note in the chat; a running one is left alone", async () => {
    const old = writer();
    assert.equal((await expireThumbnail(old.client, "T", "C", { channelId: CHANNEL, id: VIDEO })).ok, true);
    assert.match(old.sent[0]!.ConditionExpression!, /AND thumbRun\.startedAt < :expired$/);
    assert.match(old.sent[0]!.UpdateExpression!, / REMOVE thumbRun$/);
    const { Item } = old.sent[1] as object as { Item: JsonObject };
    assert.deepEqual([Item.videoId, Item.role, Item.target, Item.failed], [VIDEO, "ai", "thumbnail", true]);

    const running = writer(() => true);
    assert.equal(errorType(await expireThumbnail(running.client, "T", "C", { channelId: CHANNEL, id: VIDEO })), "Conflict");
    assert.equal(running.sent.length, 1);
  });

  it("no change request starts while a thumbnail is being drawn, and an abandoned run does not block one", async () => {
    const ask = async (scope: string, startedAt: number) => {
      const { client, sent } = writer();
      const thumbRun = { id: TURN, startedAt, claimed: true };
      const reader = { async send() { return { Items: [{ ...videoRow(), status: "changes_requested", thumbRun }] }; } };
      return { res: await addReviewComment(client, reader as never, "T", { id: VIDEO, text: "x", scope, timestamp: 1000 }, ctx), sent };
    };
    for (const scope of ["metadata", "thumbnail", "rebuild"]) {
      const busy = await ask(scope, Date.now());
      assert.deepEqual([errorType(busy.res), busy.sent.length], ["Conflict", 0], scope);
      const { res, sent } = await ask(scope, Date.now() - THUMB_RUN_MS - 1000);
      assert.equal(res.ok, true, scope);
      // The write checks again, because the row may have changed since it was read
      assert.match(sent[0]!.ConditionExpression!, /AND \(attribute_not_exists\(thumbRun\) OR thumbRun\.startedAt < :expired\)$/);
      assert.match(sent[0]!.UpdateExpression!, / REMOVE thumbRun$/);
    }
  });

  it("a repeated metadata job cannot reopen a video whose thumbnail is being drawn", async () => {
    const { client, sent } = writer();
    await updateVideoStatus(client, "T", { channelId: CHANNEL, id: VIDEO, status: "awaiting_approval", from: ["changes_requested"] });
    await updateVideoStatus(client, "T", { channelId: CHANNEL, id: VIDEO, status: "awaiting_approval", from: ["rendering"] });
    assert.match(sent[0]!.ConditionExpression!, /AND attribute_not_exists\(thumbRun\)$/);
    assert.ok(!/thumbRun/.test(sent[1]!.ConditionExpression!));
  });

  it("a rerender that fails before its render returns to review; any other failure is a failed video", async () => {
    const fail = async (step: string, isRerender: boolean) => {
      const { client, sent } = writer((sentInput) => !isRerender && /rerenderAttempt/.test(sentInput.ConditionExpression!));
      const res = await markVideoFailed(client, "T", { channelId: CHANNEL, id: VIDEO, step, message: "cap", attempt: 2 });
      assert.equal(res.ok, true);
      const last = sent.at(-1)!;
      assert.deepEqual(last.ExpressionAttributeValues![":fail"], { step, message: "cap" });
      return last.ExpressionAttributeValues![":to"];
    };
    assert.equal(await fail("assets", true), "awaiting_approval");
    assert.equal(await fail("finalize", true), "awaiting_approval");
    assert.equal(await fail("render", true), "failed");
    assert.equal(await fail("assets", false), "failed");
  });

  it("a build that may write a new script forgets that the package is kept", async () => {
    const { client, sent } = writer();
    const key = { channelId: CHANNEL, id: VIDEO, attempt: 3, expectedAttempt: 2 };
    await setPreparingForRetry(client, "T", "arn:aws:states:x:1:stateMachine:m", { ...key, beforeAssets: true });
    await setPreparingForRetry(client, "T", "arn:aws:states:x:1:stateMachine:m", key);
    assert.match(sent[0]!.UpdateExpression!, /REMOVE .*rerenderRevision/);
    assert.ok(!/rerenderRevision/.test(sent[1]!.UpdateExpression!));
  });

  it("the public video says when it needs a render", () => {
    const record = { ...videoRow(), steps: {} } as object as VideoRecord;
    assert.equal(toVideoDto({ ...record, needsRender: true }).needsRender, true);
    assert.ok(!("needsRender" in toVideoDto({ ...record, needsRender: false })));
  });

  it("undo of a thumbnail takes the newest replaced picture, once", async () => {
    const restore = async (thumbHistory: JsonObject[], timestamp = 1000) => {
      const { client, sent } = writer();
      const reader = { async send() { return { Item: { ...videoRow(), thumbHistory } }; } };
      const res = await restoreThumbnail(client, reader as never, "T", { channelId: CHANNEL, id: VIDEO, timestamp });
      return { res, input: sent[0] };
    };
    const noted = await restore([{ thumbKey: "a" }, { thumbKey: "b", thumbNote: "n" }]);
    assert.match(noted.input!.UpdateExpression!, /#pkg\.thumbKey = :key, #pkg\.thumbNote = :note REMOVE thumbHistory\[1\]$/);
    assert.equal(noted.input!.ExpressionAttributeValues![":key"], "b");
    const first = await restore([{ thumbKey: "a" }]);
    assert.match(first.input!.UpdateExpression!, /REMOVE thumbHistory\[0\], #pkg\.thumbNote$/);
    for (const refused of [await restore([]), await restore([{ thumbKey: "a" }], 999)]) {
      assert.deepEqual([errorType(refused.res), refused.input], ["Conflict", undefined]);
    }
  });

  it("one turn runs at a time, is claimed once, and only the current one saves a reply", async () => {
    const key = { channelId: CHANNEL, id: VIDEO, turnId: TURN };
    const { client, sent } = writer();
    await startChatTurn(client, "T", key);
    assert.match(sent[0]!.ConditionExpression!, /attribute_not_exists\(chatTurn\) OR chatTurn\.startedAt < :expired/);

    await claimChatTurn(client, "T", key);
    assert.match(sent[1]!.ConditionExpression!, /chatTurn\.id = :turn AND attribute_not_exists\(chatTurn\.claimed\) AND chatTurn\.startedAt >= :expired/);
    assert.match(sent[1]!.UpdateExpression!, /chatTurn\.startedAt = :now/);
    assert.ok(Math.abs(Date.now() - Number(sent[1]!.ExpressionAttributeValues![":now"])) < 5000);

    assert.equal((await saveChatReply(client, "T", "C", { ...key, target: "video", text: "Hi" })).ok, true);
    assert.equal(sent.length, 5);
    for (const write of [sent[2]!, sent[4]!]) {
      assert.match(write.ConditionExpression!, /chatTurn\.id = :turn/);
      assert.equal(write.ExpressionAttributeValues![":turn"], TURN);
    }
    assert.match(sent[4]!.UpdateExpression!, /REMOVE chatTurn/);

    let writes = 0;
    const outdated = { async send() { writes += 1; throw Object.assign(new Error("lost"), { name: "ConditionalCheckFailedException" }); } };
    const res = await saveChatReply(outdated as object as DynamoWriteClient, "T", "C", { ...key, target: "video", text: "Hi" });
    assert.deepEqual([errorType(res), writes], ["Conflict", 1]);
  });

  it("reads one message consistently, so a second click sees the first", async () => {
    const reader: DynamoReadClient = {
      async send(cmd) {
        assert.equal((cmd.input as { ConsistentRead?: boolean }).ConsistentRead, true);
        return { Item: { ...message(), videoId: VIDEO } } as never;
      },
    };
    assert.deepEqual(await getChatMessage(reader, "C", { id: VIDEO, messageId: TURN }), ok(message()));
  });

  it("stores the target of a message", async () => {
    const { client, sent } = writer();
    await addChatMessage(client, "C", { videoId: VIDEO, id: TURN, role: "owner", target: "script", text: "Hi" });
    assert.equal((sent[0] as object as { Item: JsonObject }).Item.target, "script");
  });
});

// A rendered three-chapter video whose row is changed by conditional writes
const style = { basePrompt: "ink", negativePrompt: "blur" };
const scene = (no: number): RawScene => ({
  no, chapter: no, revision: 0, speech: `Scene ${no} says this.`, overlayText: "", visual: "image", picture: `picture ${no}`, estSeconds: 8,
  visualPrompt: `ink, picture ${no}, no text, letters or captions in the picture, Avoid: blur`,
});
const scenes = [scene(1), scene(2), scene(3)];
const keysOf = (list: RawScene[]) => list.map((s) => [sceneAssetKey(CHANNEL, VIDEO, s, "image"), sceneAssetKey(CHANNEL, VIDEO, s, "tts")]);

async function renderedWorld(options: BuildWorldOptions = {}) {
  const row: JsonObject = {
    owner: "owner-1", channelId: CHANNEL, id: VIDEO, pitchId: VIDEO, status: "awaiting_approval", attempt: 1, steps: {}, costs: {}, visuals: "images",
    scenesKey: `${WORK}/scenes.json`, reviewComments: [], package: pkg, createdAt: 1, timestamp: 5, lastEditor: "workflow", ...options.video,
  };
  const world = makeBuildWorld({
    ...options,
    bible: { tone: "calm", artStyle: style },
    s3: {
      [`${WORK}/script.json`]: JSON.stringify({ hook: "h", body: "b", revision: 0, chapters: scenes.map((s) => ({ title: `Part ${s.no}`, text: s.speech })) }),
      [`${WORK}/scenes.json`]: JSON.stringify(scenes),
      ...options.s3,
    },
  });
  const inner = world.deps.doc.send.bind(world.deps.doc) as (cmd: object) => Promise<object>;
  const writes: Array<UpdateCommand["input"]> = [];
  world.deps.doc = {
    async send(cmd: object) {
      if (cmd instanceof QueryCommand) return { Items: [structuredClone(row)] };
      if (cmd instanceof GetCommand && cmd.input.TableName === "videos") return { Item: structuredClone(row) };
      if (!(cmd instanceof UpdateCommand)) return inner(cmd);
      writes.push(cmd.input);
      const values = (cmd.input.ExpressionAttributeValues ?? {}) as Record<string, JsonValue>;
      if (values[":f0"]) {
        if (!Object.entries(values).some(([k, v]) => /^:f\d/.test(k) && v === row.status) || values[":ets"] !== row.timestamp) {
          throw Object.assign(new Error("cond"), { name: "ConditionalCheckFailedException" });
        }
        Object.assign(row, { timestamp: Number(row.timestamp) + 1, ...(":nr" in values ? { needsRender: values[":nr"] } : {}) });
      }
      return { Attributes: structuredClone(row) };
    },
  } as never;
  const manifest = await buildLoadManifestInputs(world.deps, input);
  assert.ok(manifest.ok);
  world.s3Objects.set(`${WORK}/manifest.json`, JSON.stringify(manifest.data));
  const saved = () => JSON.parse(String(world.s3Objects.get(`${WORK}/scenes.json`))) as RawScene[];
  const save = (changes: Record<number, { speech?: string; picture?: string }>, chat: "apply" | "undo" = "apply") =>
    saveScript(world.deps, {
      id: VIDEO, timestamp: Number(row.timestamp), chat,
      scenes: saved().map(({ no, speech }) => ({ no, speech, ...changes[no] })),
    }, ctx);
  return { ...world, row, writes, saved, save };
}

describe("script changes on a rendered video", () => {
  beforeEach(() => resetCostCapCache());

  it("one narration change keeps every other asset key, even after the art style changed", async () => {
    const w = await renderedWorld({ defaultArtStyleId: "s1", style: { basePrompt: "oil", negativePrompt: "" } });
    assert.equal((await w.save({ 2: { speech: "New words." } })).ok, true);
    const [before, after] = [keysOf(scenes), keysOf(w.saved())];
    assert.notEqual(after[1]![1], before[1]![1]);
    after[1]![1] = before[1]![1]!;
    assert.deepEqual(after, before);
    assert.deepEqual([w.row.status, w.row.needsRender], ["awaiting_approval", true]);
  });

  it("a new picture keeps the style of the video, and undo restores the key and needs no render", async () => {
    const w = await renderedWorld({ defaultArtStyleId: "s1", style: { basePrompt: "oil", negativePrompt: "" } });
    await w.save({ 2: { picture: "a $& door" } });
    assert.equal(w.saved()[1]!.visualPrompt, "ink, a $& door, no text, letters or captions in the picture, Avoid: blur");
    assert.equal(w.row.needsRender, true);
    assert.equal((await w.save({ 2: { picture: "picture 2" } }, "undo")).ok, true);
    assert.deepEqual(w.saved().map((s) => [s.speech, s.picture, s.visualPrompt]), scenes.map((s) => [s.speech, s.picture, s.visualPrompt]));
    assert.equal(w.row.needsRender, false);
  });

  it("undo may restore a narration longer than an edit may be", async () => {
    const w = await renderedWorld();
    const long = "word ".repeat(70).trim();
    assert.equal(errorType(await w.save({ 1: { speech: long } })), "Validation");
    assert.equal((await w.save({ 1: { speech: long } }, "undo")).ok, true);
  });

  it("the owner's own save still needs a waiting script", async () => {
    const w = await renderedWorld();
    const res = await saveScript(w.deps, { id: VIDEO, timestamp: 5, scenes: scenes.map(({ no, speech }) => ({ no, speech })) }, ctx);
    assert.equal(errorType(res), "Conflict");
  });
});

describe("finalize on a rerender", () => {
  beforeEach(() => resetCostCapCache());
  const chat = () => JSON.stringify({ title: "T", description: "D", tags: [], thumbText: "NEW" });
  const kept = { rerenderRevision: 0, status: "preparing" };

  it("keeps the package and pays nothing, also at the cost cap", async () => {
    const costs = { a: { step: "image", provider: "p", model: "m", usd: 99, units: 1 } };
    const w = await renderedWorld({ chat, video: { ...kept, costs } });
    assert.deepEqual(await buildFinalize(w.deps, input, ctx), ok({ thumbKey: pkg.thumbKey }));
    assert.deepEqual([w.prompts.length, w.images.length, w.writes.length], [0, 0, 0]);
  });

  it("corrects only its own chapter times", async () => {
    // Silent 128 kbit/s MP3 frames
    const frame = (seconds: number) => {
      const frames = Math.round((seconds * 44100) / 1152);
      const data = Buffer.alloc(frames * 417);
      for (let i = 0; i < frames; i += 1) data.set([0xff, 0xfb, 0x90, 0x00], i * 417);
      return data;
    };
    const description = "Mine.\n\nChapters:\n0:00 Start\n0:05 Middle\n0:09 End\n\nThanks!";
    const w = await renderedWorld({ chat, video: { ...kept, package: { ...pkg, description } } });
    for (const s of scenes) w.s3Objects.set(sceneAssetKey(CHANNEL, VIDEO, s, "tts"), frame(20.5));
    assert.equal((await buildFinalize(w.deps, input, ctx)).ok, true);
    assert.equal(w.writes.length, 1);
    assert.equal(w.writes[0]!.UpdateExpression, "SET #pkg.description = :d");
    assert.match(String(w.writes[0]!.ExpressionAttributeValues![":d"]), /^Mine\.\n\nChapters:\n0:00 Start\n0:2\d Middle\n0:4\d End\n\nThanks!$/);
    assert.equal(w.prompts.length, 0);
  });

  it("a rebuild after the rerender, and an owner's comment, make a new package", async () => {
    const rebuilt = await renderedWorld({ chat, video: { ...kept, reviewComments: [{ at: 1, text: "again", scope: "rebuild" }] } });
    assert.equal((await buildFinalize(rebuilt.deps, input, ctx)).ok, true);
    assert.equal(rebuilt.prompts.length, 1);

    const asked = await renderedWorld({ chat, video: { ...kept, status: "changes_requested" } });
    assert.equal((await buildFinalize(asked.deps, { ...input, revise: true }, ctx)).ok, true);
    const written = asked.writes.map((u) => u.ExpressionAttributeValues?.[":pkg"] as JsonObject | undefined).find(Boolean)!;
    // The rendered file is still there after a metadata change
    assert.deepEqual([written.title, written.videoKey], ["T", "v.mp4"]);
  });

  it("a repeated metadata job pays nothing while a chat thumbnail is being drawn", async () => {
    const w = await renderedWorld({ chat, video: { status: "changes_requested", thumbRun: { id: TURN, startedAt: Date.now() } } });
    assert.equal(errorType(await buildFinalize(w.deps, { ...input, revise: true }, ctx)), "Conflict");
    assert.deepEqual([w.prompts.length, w.images.length, w.writes.length], [0, 0, 0]);
  });
});

describe("paid chat calls of a video", () => {
  beforeEach(() => resetCostCapCache());
  const turn = { ...input, turnId: TURN, subject: "video", state: "P_STATE", fields: [{ name: "title", description: "d" }], messages: [message({ text: "P_ASK" })] };

  it("a turn is billed to the video without touching its timestamp or steps, also when unreadable", async () => {
    for (const [reply, good] of [['{"reply":"Hi"}', true], ["nope", false]] as const) {
      const w = await renderedWorld({ chat: () => reply });
      assert.equal((await answerVideoChat(w.deps, turn, ctx)).ok, good);
      assert.equal(w.writes.length, 1);
      assert.equal(w.writes[0]!.UpdateExpression, "SET costs.#k = :entry");
      assert.equal(w.writes[0]!.ExpressionAttributeNames!["#k"], `chat-${TURN}`);
      assert.equal((w.writes[0]!.ExpressionAttributeValues![":entry"] as { usd: number }).usd, 0.01);
      assert.match(w.prompts[0]!.messages[1]!.content, /P_STATE[^]*calm[^]*P_ASK/);
    }
  });

  it("a video at its cap gets no answer and no picture", async () => {
    const costs = { a: { step: "image", provider: "p", model: "m", usd: 99, units: 1 } };
    const w = await renderedWorld({ video: { costs } });
    assert.equal(errorType(await answerVideoChat(w.deps, turn, ctx)), "Policy");
    assert.equal(errorType(await buildChatThumbnail(w.deps, { ...input, runId: "run-1", note: "n" }, ctx)), "Policy");
    assert.deepEqual([w.prompts.length, w.images.length], [0, 0]);
  });

  it("a new thumbnail gets its own key and keeps the old picture for undo", async () => {
    const w = await renderedWorld({ s3: { [pkg.thumbKey]: "old" } });
    assert.equal((await buildChatThumbnail(w.deps, { ...input, runId: "run-1", note: "a red door" }, ctx)).ok, true);
    assert.match(w.images[0]!, /"BIG"[^]*a red door/);
    const write = w.writes.at(-1)!;
    // A run that was given up, or a package made in the meantime, wins
    assert.equal(write.ConditionExpression, "thumbRun.id = :run AND #pkg.thumbKey = :oldKey");
    assert.equal(write.ExpressionAttributeValues![":run"], "run-1");
    assert.equal(write.ExpressionAttributeValues![":oldKey"], pkg.thumbKey);
    const key = String(write.ExpressionAttributeValues![":key"]);
    assert.match(key, new RegExp(`^videos/${CHANNEL}/${VIDEO}/thumb-[0-9A-Z]{26}\\.png$`));
    assert.ok(w.s3Objects.has(key));
    assert.equal(w.s3Objects.get(pkg.thumbKey), "old");
    assert.deepEqual(write.ExpressionAttributeValues![":old"], [{ thumbKey: pkg.thumbKey }]);
    assert.equal(w.writes.length, 2);
  });

  it("a retry from the manifest accepts a thumbnail drawn in the chat", async () => {
    const chatKey = `videos/${CHANNEL}/${VIDEO}/thumb-${TURN}.png`;
    const assets = Object.fromEntries(keysOf(scenes).flat().map((key) => [key, "x"]));
    const present = async (s3: Record<string, string>) => {
      const w = await renderedWorld({ s3: { ...assets, [`${WORK}/script.json`]: JSON.stringify({ hook: scenes[0]!.speech, body: `${scenes[1]!.speech} ${scenes[2]!.speech}`, revision: 0 }), ...s3 }, video: { package: { ...pkg, thumbKey: chatKey } } });
      const res = await buildCheckArtifacts(w.deps, { ...input, step: "manifest" });
      return res.ok && res.data.present;
    };
    assert.deepEqual([await present({ [chatKey]: "x" }), await present({ [pkg.thumbKey]: "x" })], [true, false]);
  });

  it("a repeated thumbnail job does not pay again", async () => {
    const w = await renderedWorld({ video: { package: { ...pkg, thumbNote: "a red door" } } });
    assert.equal((await buildChatThumbnail(w.deps, { ...input, runId: "run-1", note: "a red door" }, ctx)).ok, true);
    assert.equal(w.images.length, 0);
  });
});
