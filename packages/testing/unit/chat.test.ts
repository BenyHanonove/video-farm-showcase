// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared chat turn contract
import {
  chatReply,
  err,
  ok,
  parseChatTurn,
  planChatChange,
  type ChatField,
  type ChatMessageDto,
  type ChatMessageRecord,
  type Invoker,
  type RequestContext,
} from "@vf/shared";

// Runtime DynamoDB client types and the prompt under test
import type { DynamoReadClient, DynamoWriteClient } from "@vf/runtime";
import { buildChatPrompt, MockChatProvider } from "@vf/providers";

// Pitch chat commands, job, domain and repositories under test
import { applyPitchChatCommand, undoPitchChatCommand } from "@vf/pitches/application/commands/pitchChat/pitchChat.change";
import { sendPitchChatCommand } from "@vf/pitches/application/commands/pitchChat/pitchChat.send";
import { runChatPitchJob } from "@vf/pitches/application/jobs/pitch/pitch.chat.job";
import type { PitchDto } from "@vf/pitches/domain/pitch.domain";
import { pitchChangesOf, pitchChatFields } from "@vf/pitches/domain/pitchChat.domain";
import { aiChatPitch } from "@vf/pitches/infrastructure/ai/ai.ops";
import { getChatMessage, getPitchChat } from "@vf/pitches/infrastructure/pitchChat/read.repository";
import {
  claimChatTurn,
  endChatTurn,
  markChatMessage,
  saveChatReply,
  startChatTurn,
} from "@vf/pitches/infrastructure/pitchChat/write.repository";

const PITCH = "01J00000000000000000000001";
const CHANNEL = "01J00000000000000000000002";
const TURN = "01J00000000000000000000003";
const REPLY = "01J00000000000000000000004";
const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };

const text = (max: number) => (value: string) => (value.trim() && value.trim().length <= max ? value.trim() : null);
const field = (current: string, max = 20): ChatField => ({ description: "d", current, parse: text(max) });

const pitch = (over: Partial<PitchDto> = {}): PitchDto => ({
  id: PITCH,
  channelId: CHANNEL,
  status: "pending_review",
  revision: 1,
  title: "Old title",
  summary: "Old summary",
  revisions: [],
  createdAt: 1,
  timestamp: 1000,
  ...over,
});

const message = (over: Partial<ChatMessageDto> = {}): ChatMessageDto => ({
  id: TURN,
  role: "owner",
  target: "pitch",
  text: "Shorter title please",
  createdAt: 1,
  ...over,
});

describe("chat turn contract", () => {
  it("reads a reply with or without changes and turns numbers into text", () => {
    assert.deepEqual(parseChatTurn('{"reply":" Hi ","changes":{"targetMinutes":12}}'), ok({ reply: "Hi", changes: { targetMinutes: "12" } }));
    assert.deepEqual(parseChatTurn('{"reply":"Hi"}'), ok({ reply: "Hi", changes: {} }));
    assert.deepEqual(parseChatTurn('{"reply":"Hi","changes":null}'), ok({ reply: "Hi", changes: {} }));
    assert.deepEqual(parseChatTurn('{"reply":"Hi","changes":{"tags":["a"]}}'), ok({ reply: "Hi", changes: { tags: null } }));
    // The reply is already paid for, so a malformed `changes` must not lose it
    for (const changes of ['["title"]', '"New title"']) {
      assert.deepEqual(parseChatTurn(`{"reply":"Hi","changes":${changes}}`), ok({ reply: "Hi", changes: {} }));
    }
    for (const bad of ["not json", "[]", '{"changes":{}}', '{"reply":"  "}']) {
      const res = parseChatTurn(bad);
      assert.equal(res.ok ? "" : res.error.type, "Upstream", bad);
    }
  });

  it("keeps allowed changes with their old values and says what was dropped", () => {
    const fields = { title: field("Old"), "narration:1": field("One"), summary: field("Same") };
    const res = chatReply(
      { reply: "Done.", changes: { title: "New", "narration:9": "x", owner: "me", constructor: "x", summary: "Same" } },
      fields,
    );
    assert.deepEqual([res.proposal, res.before], [{ title: "New" }, { title: "Old" }]);
    for (const name of ["narration:9", "owner", "constructor"]) assert.ok(res.text.includes(name), res.text);
    assert.ok(!res.text.includes("summary"));
  });

  it("drops an invalid value and answers a question without a proposal", () => {
    const invalid = chatReply({ reply: "Done.", changes: { title: "x".repeat(21), tags: null } }, { title: field("Old"), tags: { ...field("a"), parse: () => "" } });
    assert.equal(invalid.proposal, undefined);
    assert.match(invalid.text, /title, tags/);
    assert.deepEqual(chatReply({ reply: "Because.", changes: {} }, { title: field("Old") }), { text: "Because." });
  });

  it("never exceeds the stored text limit", () => {
    const changes = Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`f${i}${"x".repeat(200)}`, "v"]));
    assert.ok(chatReply({ reply: "x".repeat(9000), changes }, {}).text.length <= 4000);
  });
});

describe("planChatChange", () => {
  const proposed = { proposal: { title: "New" }, before: { title: "Old" } };
  const type = (res: ReturnType<typeof planChatChange>) => (res.ok ? "ok" : res.error.type);

  it("applies onto the old value and undoes back to it", () => {
    assert.deepEqual(planChatChange(proposed, "apply", { title: field("Old") }), ok({ title: "New" }));
    assert.deepEqual(planChatChange({ ...proposed, appliedAt: 1 }, "undo", { title: field("New") }), ok({ title: "Old" }));
  });

  it("refuses a changed target, a second apply or undo, and a message without a proposal", () => {
    assert.equal(type(planChatChange(proposed, "apply", { title: field("Edited") })), "Conflict");
    assert.equal(type(planChatChange({ ...proposed, appliedAt: 1 }, "undo", { title: field("Edited") })), "Conflict");
    assert.equal(type(planChatChange({ ...proposed, appliedAt: 1 }, "apply", { title: field("Old") })), "Conflict");
    assert.equal(type(planChatChange(proposed, "undo", { title: field("New") })), "Conflict");
    assert.equal(type(planChatChange({ ...proposed, appliedAt: 1, revertedAt: 2 }, "undo", { title: field("New") })), "Conflict");
    assert.equal(type(planChatChange({}, "apply", {})), "Conflict");
  });

  it("writes again when an earlier try changed the target but did not mark the message", () => {
    assert.deepEqual(planChatChange(proposed, "apply", { title: field("New") }), ok({ title: "New" }));
  });
});

describe("chat prompt", () => {
  const msg = (over: Partial<ChatMessageRecord>): ChatMessageRecord => ({ role: "owner", target: "pitch", text: "t", createdAt: 1, ...over });
  const build = (messages: ChatMessageRecord[]) =>
    buildChatPrompt({ subject: "video pitch", state: "P_STATE", background: "P_BIBLE", fields: [{ name: "title", description: "the title" }], messages });

  it("wraps every text and names the reply keys and the fields", () => {
    const [system, user] = build([msg({ text: "P_FIRST" }), msg({ role: "ai", text: "P_ANSWER", proposal: { title: "P_PROPOSAL" }, before: {} }), msg({ text: "P_LAST" })]);
    for (const part of ['"reply"', '"changes"', '- "title": the title']) assert.ok(system!.content.includes(part), part);
    const outside = `${system!.content}${user!.content.replace(/<<<UNTRUSTED\n[^]*?\nUNTRUSTED>>>/g, "")}`;
    for (const probe of ["P_STATE", "P_BIBLE", "P_FIRST", "P_ANSWER", "P_PROPOSAL", "P_LAST"]) {
      assert.ok(user!.content.includes(probe), probe);
      assert.ok(!outside.includes(probe), `${probe} leaked`);
    }
    assert.match(user!.content, /Owner's new message:\n<<<UNTRUSTED\nP_LAST\nUNTRUSTED>>>$/);
  });

  it("sends only the last 20 messages and skips failed replies", () => {
    const many = Array.from({ length: 30 }, (_, i) => msg({ text: `M${i}.` }));
    const user = build(many)[1]!.content;
    assert.ok(!user.includes("M9.") && user.includes("M10.") && user.includes("M29."));
    assert.ok(!build([msg({ role: "ai", text: "P_FAILED", failed: true }), msg({})])[1]!.content.includes("P_FAILED"));
  });

  it("the mock proposes a change for a request and only answers a question", async () => {
    const ask = async (body: string) => {
      const reply = await new MockChatProvider().complete({ model: "m", task: "chat", messages: build([msg({ text: body })]) });
      const turn = parseChatTurn(reply.data);
      return turn.ok ? Object.keys(turn.data.changes) : null;
    };
    assert.deepEqual(await ask("Change it"), ["title"]);
    assert.deepEqual(await ask("Why?"), []);
  });
});

describe("pitch chat fields", () => {
  it("allow exactly the four plan fields, within the owner's limits", () => {
    const fields = pitchChatFields(pitch());
    assert.deepEqual(Object.keys(fields), ["title", "summary", "productionPrompt", "targetMinutes"]);
    assert.equal(fields.title!.parse("ab"), null);
    assert.equal(fields.summary!.parse("x".repeat(501)), null);
    assert.equal(fields.targetMinutes!.parse("31"), null);
    assert.equal(fields.targetMinutes!.parse("12.0"), "12");
    assert.deepEqual([fields.title!.current, fields.targetMinutes!.current], ["Old title", ""]);
  });

  it("turn values into a pitch update, clearing what was empty before", () => {
    assert.deepEqual(pitchChangesOf({ title: "T", targetMinutes: "12", summary: "" }), { title: "T", targetMinutes: 12, summary: null });
  });
});

// Record calls and answer each op from a table; unlisted ops succeed
type Replies = Record<string, ReturnType<typeof ok> | ReturnType<typeof err>>;
function fakeInvoker(replies: Replies) {
  const calls: Array<{ op: string; payload: Record<string, string | number | object | undefined> }> = [];
  const invoker: Invoker = {
    async call(_target, op, payload) {
      calls.push({ op, payload: payload as Record<string, string | number | object | undefined> });
      return (replies[op] ?? ok({})) as never;
    },
  };
  return { invoker, calls, ops: () => calls.map((c) => c.op), sent: (op: string) => calls.find((c) => c.op === op)?.payload };
}

const activeChannel = ok({ id: CHANNEL, status: "active", bibleStatus: "approved", bible: { tone: "calm" } });

describe("sendPitchChatCommand", () => {
  const base: Replies = {
    "pitchRepo.getById": ok(pitch()),
    "channelRead.get": activeChannel,
    "pitchChat.get": ok({ items: [], pending: true }),
    "pitchChat.add": ok(message()),
    "jobs.dispatch": ok({}),
  };
  const send = async (replies: Replies = {}) => {
    const fake = fakeInvoker({ ...base, ...replies });
    return { res: await sendPitchChatCommand(fake.invoker, { id: PITCH, text: "Hi" }, ctx), ...fake };
  };

  it("takes the turn, stores the message, then starts the job for that turn", async () => {
    const { res, ops, sent } = await send();
    assert.equal(res.ok, true);
    assert.deepEqual(ops(), ["pitchRepo.getById", "channelRead.get", "pitchChat.start", "pitchChat.get", "pitchChat.add", "jobs.dispatch"]);
    const turnId = sent("pitchChat.start")!.turnId;
    assert.equal(sent("pitchChat.add")!.id, turnId);
    assert.deepEqual(sent("jobs.dispatch")!.payload, { id: PITCH, channelId: CHANNEL, turnId });
    assert.equal(sent("jobs.dispatch")!.op, "pitches.job.chat");
  });

  it("refuses while a turn runs, for a deleted pitch and for an inactive channel, before storing anything", async () => {
    const cases: Array<[Replies, string]> = [
      [{ "pitchChat.start": err("Conflict", "busy") }, "Conflict"],
      [{ "pitchRepo.getById": ok(pitch({ status: "deleted" })) }, "Conflict"],
      [{ "channelRead.get": ok({ id: CHANNEL, status: "paused", bibleStatus: "approved" }) }, "Policy"],
    ];
    for (const [replies, type] of cases) {
      const { res, ops } = await send(replies);
      assert.equal(res.ok ? "ok" : res.error.type, type);
      assert.ok(!ops().includes("pitchChat.add") && !ops().includes("jobs.dispatch"));
    }
  });

  it("allows 40 owner messages and then frees the turn", async () => {
    const thread = (n: number) => ok({ items: [...Array.from({ length: n }, () => message()), message({ role: "ai" })], pending: true });
    assert.equal((await send({ "pitchChat.get": thread(39) })).res.ok, true);
    const { res, ops } = await send({ "pitchChat.get": thread(40) });
    assert.equal(res.ok ? "ok" : res.error.type, "Policy");
    assert.equal(ops().at(-1), "pitchChat.end");
  });

  it("does not stay thinking when the message or the job cannot be sent", async () => {
    const notStored = await send({ "pitchChat.add": err("Upstream", "x") });
    assert.equal(notStored.ops().at(-1), "pitchChat.end");
    const notStarted = await send({ "jobs.dispatch": err("Upstream", "x") });
    assert.equal(notStarted.res.ok, false);
    assert.equal(notStarted.sent("pitchChat.reply")!.failed, true);
  });
});

describe("runChatPitchJob", () => {
  const input = { id: PITCH, channelId: CHANNEL, turnId: TURN };
  const base: Replies = {
    "pitchRepo.getById": ok(pitch()),
    "channelRead.get": activeChannel,
    "pitchChat.get": ok({ items: [message()], pending: true }),
    "aiRead.resolveStep": ok({ setting: { provider: "mock", model: "mock", params: {} }, instructions: "MINE" }),
    "ai.chatPitch": ok({ reply: "Try this.", changes: { title: "New title", status: "approved" } }),
  };
  const run = async (replies: Replies = {}) => {
    const fake = fakeInvoker({ ...base, ...replies });
    return { res: await runChatPitchJob(fake.invoker, input, ctx), ...fake };
  };

  it("stores a proposal with the old value and never edits the pitch", async () => {
    const { res, ops, sent } = await run();
    assert.equal(res.ok, true);
    const reply = sent("pitchChat.reply")!;
    assert.deepEqual([reply.turnId, reply.proposal, reply.before], [TURN, { title: "New title" }, { title: "Old title" }]);
    assert.match(reply.text as string, /status/);
    assert.ok(!ops().includes("pitchRepo.update"));
    assert.deepEqual(sent("aiRead.resolveStep"), { channelId: CHANNEL, step: "revision", promptKey: "chat" });
    assert.equal(sent("ai.chatPitch")!.instructions, "MINE");
  });

  it("a retried or outdated job stops before paying", async () => {
    const { res, ops } = await run({ "pitchChat.claim": err("Conflict", "taken") });
    assert.equal(res.ok, true);
    assert.deepEqual(ops(), ["pitchChat.claim"]);
  });

  it("every failure after the claim leaves a failed reply that ends the turn", async () => {
    for (const op of ["pitchRepo.getById", "channelRead.get", "pitchChat.get", "aiRead.resolveStep", "ai.chatPitch"]) {
      const { res, sent } = await run({ [op]: err("Upstream", "boom") });
      assert.equal(res.ok, false, op);
      assert.equal(sent("pitchChat.reply")?.failed, true, op);
    }
  });

  it("does not pay when its message is not the last one", async () => {
    const newer = message({ id: REPLY });
    for (const items of [[], [message(), newer]]) {
      const { res, ops, sent } = await run({ "pitchChat.get": ok({ items, pending: true }) });
      assert.equal(res.ok, false);
      assert.ok(!ops().includes("ai.chatPitch"));
      assert.equal(sent("pitchChat.reply")!.failed, true);
    }
  });

  it("drops the answer when a newer turn took over", async () => {
    assert.equal((await run({ "pitchChat.reply": err("Conflict", "newer") })).res.ok, true);
  });
});

describe("apply and undo pitch chat", () => {
  const proposal = message({ id: REPLY, role: "ai", proposal: { title: "New title" }, before: { title: "Old title" } });
  const setup = (over: Replies = {}) =>
    fakeInvoker({
      "pitchRepo.getById": ok(pitch()),
      "pitchChat.getMessage": ok(proposal),
      "pitchRepo.update": ok(pitch({ title: "New title" })),
      "pitchChat.mark": ok({ ...proposal, appliedAt: 5 }),
      ...over,
    });
  const input = { id: PITCH, messageId: REPLY };

  it("applies only the proposed field, then marks the message", async () => {
    const fake = setup();
    const res = await applyPitchChatCommand(fake.invoker, input, ctx);
    assert.deepEqual(fake.ops(), ["pitchRepo.getById", "pitchChat.getMessage", "pitchRepo.update", "pitchChat.mark"]);
    assert.deepEqual(fake.sent("pitchRepo.update"), { title: "New title", id: PITCH, timestamp: 1000 });
    assert.ok(res.ok && res.data.pitch.title === "New title" && res.data.message.appliedAt === 5);
  });

  it("undo restores the old value", async () => {
    const fake = setup({ "pitchRepo.getById": ok(pitch({ title: "New title" })), "pitchChat.getMessage": ok({ ...proposal, appliedAt: 5 }) });
    assert.equal((await undoPitchChatCommand(fake.invoker, input, ctx)).ok, true);
    assert.deepEqual(fake.sent("pitchRepo.update"), { title: "Old title", id: PITCH, timestamp: 1000 });
    assert.equal(fake.sent("pitchChat.mark")!.mark, "revertedAt");
  });

  it("answers Conflict and writes nothing when the pitch changed or left review", async () => {
    for (const current of [pitch({ title: "Edited" }), pitch({ status: "approved" })]) {
      const fake = setup({ "pitchRepo.getById": ok(current) });
      const res = await applyPitchChatCommand(fake.invoker, input, ctx);
      assert.equal(res.ok ? "ok" : res.error.type, "Conflict");
      assert.deepEqual(fake.ops().filter((op) => /update|mark/.test(op)), []);
    }
  });

  it("does not mark the message when the update loses the race", async () => {
    const fake = setup({ "pitchRepo.update": err("Conflict", "stale") });
    assert.equal((await applyPitchChatCommand(fake.invoker, input, ctx)).ok, false);
    assert.ok(!fake.ops().includes("pitchChat.mark"));
  });
});

// Record DynamoDB commands; `fail` makes the nth write lose its condition
type Sent = { name: string; input: { Item?: object; ConditionExpression?: string; UpdateExpression?: string; ConsistentRead?: boolean; ExpressionAttributeValues?: Record<string, string | number | boolean | object> } };
function fakeWriter(fail?: number, attributes?: object) {
  const sent: Sent[] = [];
  const client: DynamoWriteClient = {
    async send(cmd) {
      sent.push({ name: cmd.constructor.name, input: cmd.input as Sent["input"] });
      if (sent.length === fail) throw Object.assign(new Error("lost"), { name: "ConditionalCheckFailedException" });
      return attributes ? { Attributes: attributes as never } : {};
    },
  };
  return { client, sent };
}

describe("pitch chat repositories", () => {
  const key = { channelId: CHANNEL, id: PITCH, turnId: TURN };

  it("starts a turn only when none runs or the last one is older than 5 minutes", async () => {
    const { client, sent } = fakeWriter();
    assert.equal((await startChatTurn(client, "P", key)).ok, true);
    const { ConditionExpression, ExpressionAttributeValues: values } = sent[0]!.input;
    assert.match(ConditionExpression!, /attribute_not_exists\(chatTurn\) OR chatTurn\.startedAt < :expired/);
    assert.ok(Math.abs(Date.now() - 300_000 - (values![":expired"] as number)) < 5000);
    assert.equal((await startChatTurn(fakeWriter(1).client, "P", key)).ok, false);
  });

  it("claims a turn once, and never an expired or newer one", async () => {
    const { client, sent } = fakeWriter();
    await claimChatTurn(client, "P", key);
    assert.match(sent[0]!.input.ConditionExpression!, /chatTurn\.id = :turn AND attribute_not_exists\(chatTurn\.claimed\) AND chatTurn\.startedAt >= :expired/);
    // The 5 minutes count again from the claim
    assert.match(sent[0]!.input.UpdateExpression!, /chatTurn\.startedAt = :now/);
    assert.ok(Math.abs(Date.now() - (sent[0]!.input.ExpressionAttributeValues![":now"] as number)) < 5000);
  });

  it("saves a reply only while its turn is current, then ends the turn", async () => {
    const reply = { ...key, text: "Hi", proposal: { title: "New" }, before: { title: "Old" } };
    const good = fakeWriter();
    assert.equal((await saveChatReply(good.client, "P", "C", reply)).ok, true);
    assert.deepEqual(good.sent.map((s) => s.name), ["UpdateCommand", "PutCommand", "UpdateCommand"]);
    assert.match(good.sent[0]!.input.ConditionExpression!, /chatTurn\.id = :turn/);
    assert.equal(good.sent[0]!.input.ExpressionAttributeValues![":turn"], TURN);
    assert.match(good.sent[2]!.input.UpdateExpression!, /REMOVE chatTurn/);
    assert.match(good.sent[2]!.input.ConditionExpression!, /chatTurn\.id = :turn/);

    const outdated = fakeWriter(1);
    const res = await saveChatReply(outdated.client, "P", "C", reply);
    assert.equal(res.ok ? "ok" : res.error.type, "Conflict");
    assert.equal(outdated.sent.length, 1);
    assert.equal((await endChatTurn(fakeWriter(1).client, "P", key)).ok, false);
  });

  it("marks a message applied once and reverted only after that", async () => {
    const row = { ...message({ id: REPLY, role: "ai" }), pitchId: PITCH, appliedAt: 5 };
    const { client, sent } = fakeWriter(undefined, row);
    const res = await markChatMessage(client, "C", { id: PITCH, messageId: REPLY, mark: "appliedAt" });
    assert.ok(res.ok && !("pitchId" in res.data));
    assert.equal(sent[0]!.input.ConditionExpression, "attribute_exists(id) AND attribute_not_exists(appliedAt)");
    await markChatMessage(client, "C", { id: PITCH, messageId: REPLY, mark: "revertedAt" });
    assert.equal(sent[1]!.input.ConditionExpression, "attribute_exists(appliedAt) AND attribute_not_exists(revertedAt)");
  });

  it("reads one message consistently, so a second click sees the first", async () => {
    const reader: DynamoReadClient = {
      async send(cmd) {
        assert.equal((cmd.input as { ConsistentRead?: boolean }).ConsistentRead, true);
        return { Item: { ...message(), pitchId: PITCH } } as never;
      },
    };
    assert.deepEqual(await getChatMessage(reader, "C", { id: PITCH, messageId: TURN }), ok(message()));
  });

  it("lists every page of the thread, for its owner only, and expires a stuck turn", async () => {
    const record = (startedAt: number) => ({
      ...pitch(), owner: "owner-1", statusCreatedAt: "x", lastEditor: "api", chatTurn: { id: TURN, startedAt },
    });
    const reader = (startedAt: number): DynamoReadClient => {
      let page = 0;
      return {
        async send(cmd) {
          const input = cmd.input as { TableName: string; ConsistentRead?: boolean; IndexName?: string };
          if (input.TableName === "P") {
            if (!input.IndexName) assert.equal(input.ConsistentRead, true);
            return { Items: [record(startedAt)] } as never;
          }
          assert.equal(input.ConsistentRead, true);
          page += 1;
          const row = { ...message({ id: page === 1 ? TURN : REPLY }), pitchId: PITCH };
          return { Items: [row], ...(page === 1 ? { LastEvaluatedKey: { pitchId: PITCH, id: TURN } } : {}) } as never;
        },
      };
    };
    const running = await getPitchChat(reader(Date.now()), "P", "C", PITCH, ctx);
    assert.ok(running.ok && running.data.pending);
    assert.deepEqual(running.data.items.map((m) => m.id), [TURN, REPLY]);
    assert.ok(!("pitchId" in running.data.items[0]!));
    const stuck = await getPitchChat(reader(Date.now() - 301_000), "P", "C", PITCH, ctx);
    assert.ok(stuck.ok && !stuck.data.pending);
    const other = await getPitchChat(reader(Date.now()), "P", "C", PITCH, { ...ctx, ownerId: "someone" });
    assert.equal(other.ok ? "ok" : other.error.type, "NotFound");
  });
});

describe("aiChatPitch", () => {
  it("makes one model call and rejects a cut or unreadable reply", async () => {
    const input = { state: "{}", fields: [{ name: "title", description: "d" }], messages: [message()], setting: { provider: "mock" as const, model: "m", params: {} } };
    const run = async (data: string, truncated = false) => {
      let calls = 0;
      const chat = { async complete() { calls += 1; return { data, truncated, usage: {} }; } };
      const res = await aiChatPitch(input, async () => assert.fail("asked for the key"), () => ({ chat }) as never);
      return [res.ok, calls];
    };
    assert.deepEqual(await run('{"reply":"Hi"}'), [true, 1]);
    assert.deepEqual(await run("nope"), [false, 1]);
    assert.deepEqual(await run('{"reply":"Hi"}', true), [false, 1]);
  });
});
