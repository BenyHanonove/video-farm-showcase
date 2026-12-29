// Node built-in test runner, assertions and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

// External AWS SDK clients, replaced by fakes in this file
import type { SSMClient } from "@aws-sdk/client-ssm";
import { S3Client } from "@aws-sdk/client-s3";

// Shared service map, response helpers and types
import {
  EnvKey,
  err,
  SERVICE_CALLS,
  type JsonObject,
  type JsonValue,
  type LayerRequest,
  type LayerResponse,
  type RequestContext,
} from "@vf/shared";

// Runtime function names and faked clients
import { serviceFunctionName, type DynamoReadClient, type LambdaSendClient } from "@vf/runtime";

// Every client that calls another service
import * as aiChannel from "@vf/ai/infrastructure/channel/channel.ops";
import * as channelsUpstream from "@vf/channels/infrastructure/ai/upstream.ops";
import * as channelsStyle from "@vf/channels/infrastructure/style/style.ops";
import * as pitchesUpstream from "@vf/pitches/infrastructure/ai/upstream.ops";
import * as pitchesChannel from "@vf/pitches/infrastructure/channel/channel.ops";
import * as pitchesStyle from "@vf/pitches/infrastructure/style/style.ops";
import * as renderInputs from "@vf/render/worker/renderInputs.helper";
import * as stylesChannel from "@vf/styles/infrastructure/channel/channel.ops";
import * as videosUpstream from "@vf/videos/infrastructure/upstream/upstream.ops";
import * as youtubeChannel from "@vf/youtube/infrastructure/channel/channel.ops";
import { buildStateMachineDefinition, type TaskStateDefinition } from "@vf/videos/infra/workflow.infrastructure";

// Callees without a cold-start stage check
import { handleRenderRequest } from "@vf/render/request/request.handler";
import { handleVideosRenderOp } from "@vf/videos/internal/render.handler";

// Load the other composition roots with explicit STAGE (fail-closed cold start)
const prevStage = process.env[EnvKey.Stage];
process.env[EnvKey.Stage] = "dev";
const [ai, channels, pitches, styles, driveToken, openRouterKey] = await Promise.all([
  import("@vf/ai/internal/internal.handler"),
  import("@vf/channels/internal/internal.handler"),
  import("@vf/pitches/internal/internal.handler"),
  import("@vf/styles/internal/internal.handler"),
  import("@vf/account/internal/driveToken.handler"),
  import("@vf/account/internal/openRouterKey.handler"),
]).finally(() => {
  if (prevStage === undefined) delete process.env[EnvKey.Stage];
  else process.env[EnvKey.Stage] = prevStage;
});

const CHANNEL = "01J00000000000000000000001";
const VIDEO = "01J00000000000000000000002";
const STYLE = "01J00000000000000000000009";
const MANIFEST_KEY = `work/${CHANNEL}/${VIDEO}/manifest.json`;
const ctx: RequestContext = { requestId: "req-1", ownerId: "owner-1", stage: "dev" };

// Callees find nothing, so an accepted payload ends in NotFound or an empty result, never in Validation
const client = { send: async () => ({}) } as object as DynamoReadClient;
const ssm = { send: async () => ({ Parameter: { Value: JSON.stringify({ provider: "mock", model: "m" }) } }) } as object as SSMClient;
const s3 = new S3Client({ region: "eu-west-1", credentials: { accessKeyId: "test", secretAccessKey: "test" } });

type Reply = LayerResponse<object | string | number | boolean | null>;
type Callee = (request: LayerRequest<JsonValue>) => Promise<Reply>;

const signed = async (key: string) => `https://signed.example/${key}`;
const videosRender: Callee = (request) =>
  handleVideosRenderOp(request.op, request.payload ?? {}, request.ctx, {
    getVideo: async () => ({ status: "rendering", attempt: 1 }),
    readManifest: async () => ({ channelId: CHANNEL, videoId: VIDEO, scenes: [] }),
    signGet: signed,
    signPut: signed,
  });
const renderRequest: Callee = (request) =>
  handleRenderRequest(request.payload ?? {}, {
    putJob: async () => {},
    sendQueueMessage: async () => {},
    startMachine: async () => ({ action: "none" }),
    now: () => 1,
  });

// Real entry points by deployed function name
const callees: Record<string, Callee> = {
  "vf-dev-account-openrouterkey": openRouterKey.createOpenRouterKeyHandler(async () => undefined, "dev") as Callee,
  "vf-dev-account-drivetoken": driveToken.createDriveTokenHandler({ read: async () => undefined, stage: "dev", fetch }) as Callee,
  "vf-dev-ai-internal": ai.createAiInternalHandler({
    client,
    ssm,
    tables: { selection: "s", catalog: "c", channelModel: "m", prompt: "p" },
    stage: "dev",
  }) as Callee,
  "vf-dev-styles-internal": styles.createStylesInternalHandler({ client, table: "t" }) as Callee,
  "vf-dev-channels-internal": channels.createChannelsInternalHandler({ client, table: "t" }) as Callee,
  "vf-dev-pitches-internal": pitches.createPitchesInternalHandler({ client, s3, table: "t", bucket: "b" }) as Callee,
  "vf-dev-videos-render": videosRender,
  "vf-dev-render-request": renderRequest,
};

// Real calls by "<caller> <op>"
type Send = (lambda: LambdaSendClient) => Promise<object>;
const calls: Record<string, Send[]> = {
  "ai channel.get": [(l) => aiChannel.getOwnedChannel(l, "dev", CHANNEL, ctx)],
  "styles channel.countByArtStyle": [(l) => stylesChannel.countChannelsByStyle(l, "dev", STYLE, ctx)],
  "youtube channel.get": [(l) => youtubeChannel.getOwnedChannel(l, "dev", CHANNEL, ctx)],
  "channels style.get": [(l) => channelsStyle.getOwnedStyle(l, "dev", STYLE, ctx)],
  "channels secret.openRouterKey": [(l) => channelsUpstream.fetchOpenRouterKey(l, "dev", ctx)],
  "channels ai.resolve": (["bible", "bibleRevision"] as const).map(
    (promptKey): Send => (l) => channelsUpstream.resolveBibleStep(l, "dev", { channelId: CHANNEL, promptKey }, ctx),
  ),
  "pitches channel.get": [(l) => pitchesChannel.getOwnedChannel(l, "dev", CHANNEL, ctx)],
  "pitches style.get": [(l) => pitchesStyle.getOwnedStyle(l, "dev", STYLE, ctx)],
  "pitches secret.openRouterKey": [(l) => pitchesUpstream.fetchOpenRouterKey(l, "dev", ctx)],
  "pitches ai.resolve": [(l) => pitchesUpstream.resolvePitchStep(l, "dev", { channelId: CHANNEL, step: "pitch", promptKey: "pitch" }, ctx)],
  "videos channel.get": [(l) => videosUpstream.getOwnedChannel(l, "dev", CHANNEL, ctx)],
  "videos style.get": [(l) => videosUpstream.getOwnedStyle(l, "dev", STYLE, ctx)],
  "videos pitch.get": [(l) => videosUpstream.getPitch(l, "dev", { channelId: CHANNEL, id: VIDEO }, ctx)],
  "videos secret.openRouterKey": [(l) => videosUpstream.fetchOpenRouterKey(l, "dev", ctx)],
  "videos secret.driveAccessToken": [(l) => videosUpstream.fetchDriveAccessToken(l, "dev", ctx)],
  "videos ai.resolve": [
    (l) => videosUpstream.resolveAiStep(l, "dev", { channelId: CHANNEL, step: "video" }, ctx),
    (l) => videosUpstream.resolveAiStep(l, "dev", { channelId: CHANNEL, step: "script", promptKey: "outline" }, ctx),
  ],
  "render render.inputs": [
    (l) => renderInputs.fetchRenderInputs(l, "dev", { channelId: CHANNEL, videoId: VIDEO, attempt: 1, manifestKey: MANIFEST_KEY }, ctx),
  ],
  "render render.outputUrl": [(l) => renderInputs.fetchOutputUrl(l, "dev", { channelId: CHANNEL, videoId: VIDEO }, ctx)],
};

// A Lambda client that hands every request to the real callee and keeps its reply
function connect() {
  const seen: Array<{ fn: string; op: string; reply: Reply }> = [];
  const lambda: LambdaSendClient = {
    async send(cmd: object) {
      const { input } = cmd as { input: { FunctionName: string; Payload: Uint8Array } };
      const request = JSON.parse(Buffer.from(input.Payload).toString("utf8")) as LayerRequest<JsonValue>;
      const callee = callees[input.FunctionName];
      const reply = callee ? await callee(request) : err("Upstream", `no such function ${input.FunctionName}`);
      seen.push({ fn: input.FunctionName, op: request.op, reply });
      return { Payload: Buffer.from(JSON.stringify(reply), "utf8") };
    },
  };
  return { lambda, seen };
}

const ownerOf = (op: string) => SERVICE_CALLS.find((call) => call.ops.includes(op))!;

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    if (name === "node_modules" || name === ".sst") return [];
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith(".ts") && !path.endsWith(".d.ts") ? [path] : [];
  });
}

describe("every cross-service payload is accepted by the real callee", () => {
  for (const [pair, sends] of Object.entries(calls)) {
    const [caller, op] = pair.split(" ") as [string, string];
    it(`${caller} calls ${op}`, async () => {
      const call = ownerOf(op);
      assert.ok(call.callers.some((name) => name === caller), "not listed in SERVICE_CALLS");
      for (const send of sends) {
        const { lambda, seen } = connect();
        await send(lambda);
        assert.ok(seen.length > 0, "nothing was sent");
        for (const { fn, op: sentOp, reply } of seen) {
          assert.equal(fn, serviceFunctionName("dev", call.owner, call.fn));
          assert.equal(sentOp, op);
          if (!reply.ok) assert.notEqual(reply.error.type, "Validation", reply.error.message);
        }
      }
    });
  }

  it("the videos state machine calls render.request", async () => {
    const definition = buildStateMachineDefinition({ apiArn: "api", renderRequestArn: "render", stage: "dev" });
    const { Payload } = (definition.States.Render as TaskStateDefinition).Parameters as JsonObject as {
      Payload: { op: string; payload: Record<string, string> };
    };
    // What Step Functions fills in for each path of the state input
    const values: Record<string, JsonValue> = {
      "$.videoId": VIDEO,
      "$.channelId": CHANNEL,
      "$.ownerId": "owner-1",
      "$.attempt": 1,
      "$$.Task.Token": "token",
      "States.Format('work/{}/{}/manifest.json', $.channelId, $.videoId)": MANIFEST_KEY,
    };
    const payload = Object.fromEntries(
      Object.entries(Payload.payload).map(([key, path]) => {
        assert.ok(path in values, `no test value for ${path}`);
        return [key.replace(/\.\$$/, ""), values[path]!];
      }),
    );
    assert.equal(Payload.op, "render.request");
    assert.equal((await renderRequest({ op: Payload.op, payload, ctx })).ok, true);
  });

  it("covers every callService call in the services", () => {
    const found = new Set<string>();
    for (const file of sourceFiles("services")) {
      const source = readFileSync(file, "utf8");
      const count = source.match(/\bcallService\(/g)?.length ?? 0;
      const ops = [...source.matchAll(/\bcallService\([^"]*(?:\{[^}]*\},\s*)?"([a-z]+\.[A-Za-z]+)"/g)].map((m) => m[1]!);
      assert.equal(ops.length, count, `${file}: every callService call must name its op as a literal`);
      for (const op of ops) found.add(`${file.split("/")[1]} ${op}`);
    }
    assert.deepEqual([...found].sort(), Object.keys(calls).sort());
    // Every listed op has at least one caller here; the state machine covers render.request
    const ops = new Set([...found].map((pair) => pair.split(" ")[1]));
    assert.deepEqual(SERVICE_CALLS.flatMap((call) => call.ops).filter((op) => !ops.has(op)), ["render.request"]);
  });
});
