// Node built-in test runner and assertions
import { after, before, beforeEach, describe, it, mock } from "node:test";
import assert from "node:assert/strict";

// External AWS SDK client replaced by an in-memory fake
import { DeleteCommand, DynamoDBDocumentClient, GetCommand, PutCommand, QueryCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

// Shared contracts and prompt keys
import { EnvKey, logger, ok, PROMPT_KEYS, type Invoker, type JsonObject, type LayerResponse, type PromptKey, type RequestContext } from "@vf/shared";
import { DEFAULT_PROMPTS, type ChatMessage } from "@vf/providers";

// Prompt lookup, repositories, commands and query under test
import { resolvePrompt, type DynamoReadClient, type DynamoWriteClient } from "@vf/runtime";
import { resetPromptCommand } from "@vf/channels/application/commands/prompt/prompt.reset";
import { savePromptCommand } from "@vf/channels/application/commands/prompt/prompt.save";
import { listPromptsQuery } from "@vf/channels/application/queries/prompt/prompt.list";
import { listPrompts } from "@vf/channels/infrastructure/prompt/read.repository";
import { resetPrompt, savePrompt } from "@vf/channels/infrastructure/prompt/write.repository";

// Production build steps and fixtures
import { buildFinalize, buildResearch } from "@vf/production/infrastructure/build/build.ops";
import { answerVideoChat } from "@vf/production/infrastructure/build/chat.ops";
import { buildScript } from "@vf/production/infrastructure/build/script.ops";
import { CHANNEL, VIDEO, makeBuildWorld, picturesFor, planAllScenes, writeScript } from "@vf/testing/unit/support/buildWorld.helper";

const ctx: RequestContext = { requestId: "r", ownerId: "owner-1", stage: "dev" };
const TABLE = "prompts";
const OWN = "Tell it like a campfire story.";

const row = (owner: string, promptKey: string, template: string, over: JsonObject = {}): JsonObject => ({
  owner, promptKey, template, version: 1, timestamp: 5, lastEditor: "api", ...over,
});

// Prompt table by "<owner>|<key>"; every other table is empty
const rows = new Map<string, JsonObject>();
const keyOf = (key: Record<string, string>) => `${key.owner}|${key.promptKey}`;
const conditionFailed = () => Object.assign(new Error("failed"), { name: "ConditionalCheckFailedException" });

async function sendDoc(cmd: object): Promise<JsonObject> {
  if (cmd instanceof GetCommand) {
    const item = cmd.input.TableName === TABLE ? rows.get(keyOf(cmd.input.Key as Record<string, string>)) : undefined;
    return item ? { Item: item } : {};
  }
  if (cmd instanceof QueryCommand) {
    const owner = cmd.input.ExpressionAttributeValues?.[":owner"] as string;
    return { Items: [...rows.values()].filter((r) => r.owner === owner) };
  }
  if (cmd instanceof PutCommand) {
    const item = cmd.input.Item as Record<string, string>;
    assert.equal(cmd.input.ConditionExpression, "attribute_not_exists(promptKey)");
    if (rows.has(keyOf(item))) throw conditionFailed();
    rows.set(keyOf(item), item);
    return {};
  }
  if (cmd instanceof UpdateCommand) {
    const key = cmd.input.Key as Record<string, string>;
    const values = cmd.input.ExpressionAttributeValues as Record<string, string | number>;
    const current = rows.get(keyOf(key));
    assert.equal(cmd.input.ConditionExpression, "#timestamp = :expected");
    if (current?.timestamp !== values[":expected"]) throw conditionFailed();
    const next = {
      ...current, ...key, previous: current?.template ?? "", template: values[":template"]!,
      version: Number(current?.version) + 1, timestamp: values[":now"]!, lastEditor: "api",
    };
    rows.set(keyOf(key), next);
    return { Attributes: next };
  }
  if (cmd instanceof DeleteCommand) {
    rows.delete(keyOf(cmd.input.Key as Record<string, string>));
    return {};
  }
  throw new Error("unexpected command");
}
const client = { send: sendDoc } as object as DynamoReadClient & DynamoWriteClient;

beforeEach(() => rows.clear());

describe("resolvePrompt", () => {
  const deps = { client, table: TABLE };

  it("returns the owner's own template, never another owner's", async () => {
    rows.set("owner-1|chapter", row("owner-1", "chapter", OWN));
    assert.equal(await resolvePrompt(deps, "owner-1", "chapter"), OWN);
    assert.equal(await resolvePrompt(deps, "owner-1", "outline"), undefined);
    assert.equal(await resolvePrompt(deps, "owner-2", "chapter"), undefined);
  });

  it("falls back to the default and logs when the read fails or the row is broken", async (t) => {
    const logged = t.mock.method(logger, "error", () => undefined);
    const failing = { client: { async send() { throw new Error("throttled"); } } as object as DynamoReadClient, table: TABLE };
    assert.equal(await resolvePrompt(failing, "owner-1", "chapter"), undefined);
    rows.set("owner-1|chapter", { owner: "owner-1", promptKey: "chapter" });
    assert.equal(await resolvePrompt(deps, "owner-1", "chapter"), undefined);
    assert.equal(logged.mock.callCount(), 2);
  });
});

describe("prompt repositories", () => {
  const save = (template: string, timestamp?: number) =>
    savePrompt(client, TABLE, { key: "chapter", template, ...(timestamp ? { timestamp } : {}) }, ctx);

  it("lists every key with its default, and the owner's text where there is one", async () => {
    rows.set("owner-1|chapter", row("owner-1", "chapter", OWN, { previous: "Before", version: 3 }));
    rows.set("owner-2|chat", row("owner-2", "chat", "Not mine"));
    // A key that is no longer in use is not shown
    rows.set("owner-1|script", row("owner-1", "script", "Old key"));
    const res = await listPrompts(client, TABLE, ctx);
    assert.ok(res.ok);
    assert.deepEqual(res.data.map((p) => p.key), [...PROMPT_KEYS]);
    for (const prompt of res.data) {
      const defaultTemplate = DEFAULT_PROMPTS[prompt.key];
      assert.deepEqual(
        prompt,
        prompt.key === "chapter"
          ? { key: "chapter", template: OWN, defaultTemplate, custom: true, previous: "Before", version: 3, timestamp: 5 }
          : { key: prompt.key, template: defaultTemplate, defaultTemplate, custom: false },
      );
    }
  });

  it("creates, then replaces and keeps the text before it", async () => {
    const first = await save("One");
    assert.ok(first.ok);
    assert.deepEqual([first.data.template, first.data.previous, first.data.version, first.data.custom], ["One", undefined, 1, true]);
    const second = await save("Two", first.data.timestamp);
    assert.ok(second.ok);
    assert.deepEqual([second.data.template, second.data.previous, second.data.version], ["Two", "One", 2]);
  });

  it("refuses a save from a stale view and changes nothing", async () => {
    const type = async (saved: ReturnType<typeof save>) => saved.then((res) => (res.ok ? "ok" : res.error.type));
    // Reset elsewhere since it was read
    assert.equal(await type(save("New", 5)), "Conflict");
    rows.set("owner-1|chapter", row("owner-1", "chapter", OWN));
    // Saved elsewhere since the default was shown, and edited elsewhere
    assert.equal(await type(save("New")), "Conflict");
    assert.equal(await type(save("New", 4)), "Conflict");
    assert.equal(rows.get("owner-1|chapter")?.template, OWN);
  });

  it("resets to the default, also when there is nothing to reset", async () => {
    rows.set("owner-1|chapter", row("owner-1", "chapter", OWN));
    rows.set("owner-2|chapter", row("owner-2", "chapter", "Not mine"));
    for (let i = 0; i < 2; i++) {
      const res = await resetPrompt(client, TABLE, { key: "chapter" }, ctx);
      assert.deepEqual(res, ok({ key: "chapter", template: DEFAULT_PROMPTS.chapter, defaultTemplate: DEFAULT_PROMPTS.chapter, custom: false }));
    }
    assert.deepEqual([...rows.keys()], ["owner-2|chapter"]);
  });

  it("the commands and the query reach the infrastructure ops", async () => {
    const ops: string[] = [];
    const invoker: Invoker = { async call(target, op) { ops.push(`${target}:${op}`); return ok(null) as never; } };
    await savePromptCommand(invoker, { key: "chat", template: "x" }, ctx);
    await resetPromptCommand(invoker, { key: "chat" }, ctx);
    await listPromptsQuery(invoker, ctx);
    assert.deepEqual(ops, ["infrastructure:promptRepo.save", "infrastructure:promptRepo.reset", "infrastructure:promptRead.list"]);
  });
});

// Real composition roots with a faked table and fetch
describe("channels and pitches send the owner's instructions", () => {
  type LayerHandler = (event: JsonObject) => Promise<LayerResponse<object | string | number | boolean | null | void | undefined>>;
  const sent: string[] = [];
  let channels: LayerHandler;
  let pitches: LayerHandler;
  const env = { [EnvKey.Stage]: "dev", [EnvKey.PromptTableName]: TABLE, [EnvKey.UserSettingsTableName]: "settings", [EnvKey.ModelCatalogTableName]: "catalog" };
  const savedEnv = Object.keys(env).map((key) => [key, process.env[key]] as const);

  before(async () => {
    Object.assign(process.env, env);
    mock.method(DynamoDBDocumentClient.prototype, "send", sendDoc);
    const { MockChatProvider } = await import("@vf/providers");
    const complete = MockChatProvider.prototype.complete;
    mock.method(MockChatProvider.prototype, "complete", function (this: InstanceType<typeof MockChatProvider>, req: Parameters<typeof complete>[0]) {
      sent.push(req.messages[0]!.content);
      return complete.call(this, req);
    });
    channels = (await import("@vf/channels/infrastructure/index")).handler as object as LayerHandler;
    pitches = (await import("@vf/pitches/infrastructure/index")).handler as object as LayerHandler;
  });

  after(() => {
    mock.restoreAll();
    for (const [key, value] of savedEnv) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });

  const setting = { provider: "mock", model: "mock", params: {} };
  const brief = { hook: "h", story: "s", angle: "a", ending: "e" };
  const cases: Array<[PromptKey, () => LayerHandler, string, JsonObject]> = [
    ["bible", () => channels, "ai.generateBible", { channel: { id: CHANNEL, name: "n", nicheSeed: "x", language: "en" }, setting }],
    ["bibleRevision", () => channels, "ai.reviseBible", { currentBible: {}, comment: "c", setting }],
    ["pitch", () => pitches, "ai.generatePitches", { bible: {}, existingTopics: [], count: 1, setting }],
    ["pitchRevision", () => pitches, "ai.revisePitch", { title: "t", brief, comment: "c", setting }],
    ["chat", () => pitches, "ai.chatPitch", { state: "s", fields: [], messages: [{ id: VIDEO, role: "owner", target: "pitch", text: "Why?", createdAt: 1 }], setting }],
  ];

  for (const [key, handler, op, payload] of cases) {
    it(`${op} uses the prompt "${key}"`, async () => {
      // Every other key is set too, so that a wrong key is seen
      for (const other of PROMPT_KEYS) rows.set(`owner-1|${other}`, row("owner-1", other, `MINE ${other}.`));
      sent.length = 0;
      // Instructions in the payload are not trusted
      await handler()({ op, payload: { ...payload, instructions: "FORGED" }, ctx: { ...ctx } });
      assert.ok(sent[0]!.startsWith(`MINE ${key}.\n`), sent[0]);

      rows.clear();
      sent.length = 0;
      await handler()({ op, payload: { ...payload, instructions: "FORGED" }, ctx: { ...ctx } });
      assert.ok(sent[0]!.includes(DEFAULT_PROMPTS[key].split("\n")[0]!.split(". ")[0]!));
      assert.ok(!sent[0]!.includes("FORGED"));
    });
  }
});

describe("production sends the owner's instructions", () => {
  const input = { channelId: CHANNEL, videoId: VIDEO };
  const mine = Object.fromEntries(PROMPT_KEYS.map((key) => [key, `MINE ${key}.`]));
  const script = JSON.stringify({ hook: "A probe fell silent.", body: "Engineers waited all night." });
  const chat = (task: string, messages: ChatMessage[]): string => {
    if (task === "outline") return JSON.stringify({ promise: "p", chapters: [{ title: "One" }, { title: "Two" }] });
    if (task === "chapter") return JSON.stringify({ text: "The probe fell silent that night. Nobody knew why." });
    if (task === "review") return JSON.stringify({ weak: [{ chapter: 2, notes: "Shorter." }] });
    if (task === "scenes") return picturesFor(messages);
    if (task === "metadata") return JSON.stringify({ title: "T", description: "D", tags: [], thumbText: "BIG" });
    return JSON.stringify({ reply: "r", changes: {} });
  };
  const work = (name: string) => `work/${CHANNEL}/${VIDEO}/${name}`;
  const world = (ownerPrompts: Record<string, string>, files: Record<string, string> = {}) =>
    makeBuildWorld({ ownerPrompts, chat, s3: Object.fromEntries(Object.entries(files).map(([name, text]) => [work(name), text])) });
  type World = ReturnType<typeof makeBuildWorld>;
  const systems = (w: World, task: string) => w.prompts.filter((p) => p.task === task).map((p) => p.messages[0]!.content);
  const assertMine = (w: World, key: PromptKey, calls: number) => {
    const found = systems(w, key);
    assert.equal(found.length, calls, key);
    for (const system of found) assert.ok(system.startsWith(`MINE ${key}.\n`), system);
  };

  it("in research, scenes, metadata and chat", async () => {
    const w = world(mine, { "script.json": script, "scenes.json": "[]" });
    assert.equal((await buildResearch(w.deps, { ...input, pitchId: VIDEO }, ctx)).ok, true);
    assert.equal((await planAllScenes(w.deps, ctx)).ok, true);
    assert.equal((await buildFinalize(w.deps, input, ctx)).ok, true);
    const messages = [{ role: "owner" as const, target: "script" as const, text: "Why?", createdAt: 1 }];
    assert.equal((await answerVideoChat(w.deps, { ...input, turnId: "t", subject: "video", state: "s", fields: [], messages }, ctx)).ok, true);
    for (const key of ["research", "scenes", "metadata", "chat"] as const) assertMine(w, key, 1);
  });

  it("in the outline, every chapter, the review and a rewrite", async () => {
    const w = world(mine, { "research.json": JSON.stringify({ title: "t", notes: "n" }) });
    assert.equal((await writeScript(w.deps, ctx)).ok, true);
    assertMine(w, "outline", 1);
    assertMine(w, "chapter", 3);
    assertMine(w, "review", 1);
  });

  it("a prompt changed during a build leaves the saved parts alone", async () => {
    const stored: Record<string, string> = {};
    const w = world(stored, { "research.json": JSON.stringify({ title: "t", notes: "n" }) });
    // The outline and the first chapter are written with the built-in prompts
    for (let i = 0; i < 2; i++) assert.equal((await buildScript(w.deps, input, ctx)).ok, true);
    Object.assign(stored, mine);
    assert.equal((await writeScript(w.deps, ctx)).ok, true);
    assert.deepEqual(systems(w, "outline").map((s) => s.startsWith("MINE")), [false]);
    assert.deepEqual(systems(w, "chapter").map((s) => s.startsWith("MINE")), [false, true, true]);
  });

  it("only for the user the run belongs to", async () => {
    const w = world(mine);
    assert.equal((await buildResearch({ ...w.deps, ownerId: "owner-2" }, { ...input, pitchId: VIDEO }, { ...ctx, ownerId: "owner-2" })).ok, true);
    assert.ok(!systems(w, "research")[0]!.includes("MINE"));
  });
});
