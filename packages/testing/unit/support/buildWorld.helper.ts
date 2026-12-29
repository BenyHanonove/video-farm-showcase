// AWS SDK commands recognised by the in-memory fakes
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { InvokeCommand } from "@aws-sdk/client-lambda";
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand } from "@aws-sdk/client-s3";
import { GetParameterCommand } from "@aws-sdk/client-ssm";

// Videos build dependencies and shared types
import type { BuildDeps } from "@vf/videos/infrastructure/build/build.ops";
import { buildPlanScenesDraft } from "@vf/videos/infrastructure/build/scenes.ops";
import { buildScript } from "@vf/videos/infrastructure/build/script.ops";
import type { ChatMessage, VideoProvider } from "@vf/providers";
import { err, ok, type JsonObject, type RequestContext } from "@vf/shared";

export const CHANNEL = "01HZX3K5N8Q2R4T6V8W0Y1Z3A5";
export const VIDEO = "01HZX3K5N8Q2R4T6V8W0Y1Z3B6";
export const STYLE = "01HZX3K5N8Q2R4T6V8W0Y1Z3C7";

export interface BuildWorldOptions {
  title?: string;
  brief?: JsonObject;
  // Other fields of the approved pitch
  pitch?: JsonObject;
  bible?: JsonObject;
  // The channel's art style id and the stored style it points to
  defaultArtStyleId?: string;
  voiceId?: string;
  // null: the style no longer exists
  style?: JsonObject | null;
  // The owner's stored instructions by prompt key; a test may change them between calls
  ownerPrompts?: Record<string, string>;
  reviewComments?: Array<{ at: number; text: string; scope: string }>;
  chat?: (task: string, messages: ChatMessage[]) => string;
  s3?: Record<string, string>;
  // Failure of every ai.resolve call that asks for one of these prompts
  failingPrompts?: string[];
  // Overrides for clip videos: record fields, clip provider, and steps without a channel model
  video?: JsonObject;
  videoProvider?: VideoProvider;
  stepsWithoutModel?: string[];
  fetch?: typeof fetch;
}

// In-memory S3, DynamoDB, Lambda, SSM and providers for build-step tests
export function makeBuildWorld(options: BuildWorldOptions = {}) {
  const s3Objects = new Map<string, Buffer | string>(Object.entries(options.s3 ?? {}));
  const prompts: Array<{ task: string; messages: ChatMessage[] }> = [];
  const speech: Array<{ voice: string; text: string }> = [];
  const images: string[] = [];
  const aiCalls: Array<{ step: string; promptKey?: string }> = [];
  const updates: Array<{ expr: string; names: Record<string, string>; values: Record<string, JsonObject | string | number> }> = [];
  const bible = options.bible ?? {
    tone: "calm",
    bannedTopics: ["politics", "gore"],
    length: { minMinutes: 8, maxMinutes: 12 },
    motifs: [{ promptSnippet: "deep contrast" }],
  };

  const missing = (key: string): Error =>
    Object.assign(new Error(`NotFound ${key}`), { name: "NotFound", $metadata: { httpStatusCode: 404 } });

  const lambda = {
    async send(cmd: object) {
      if (!(cmd instanceof InvokeCommand)) throw new Error("unexpected lambda command");
      const body = JSON.parse(Buffer.from(cmd.input.Payload as Uint8Array).toString("utf8")) as {
        op: string;
        payload: JsonObject;
        ctx: RequestContext;
      };
      const respond = (res: object) => ({ Payload: Buffer.from(JSON.stringify(res), "utf8") });

      if (body.op === "channel.get") {
        return respond(
          ok({
            id: CHANNEL,
            name: "Test Channel",
            language: "en",
            status: "active",
            bibleStatus: "approved",
            artStyleId: options.defaultArtStyleId ?? STYLE,
            ...(options.voiceId ? { voiceId: options.voiceId } : { voiceId: "nova" }),
            bible,
          }),
        );
      }
      if (body.op === "style.get") {
        if (options.style === null) return respond(err("NotFound", "Style not found"));
        return respond(
          ok({
            id: options.defaultArtStyleId ?? STYLE,
            name: "Style",
            basePrompt: "editorial ink illustration",
            negativePrompt: "watermark",
            palette: ["#112233"],
            aspectRatio: "16:9",
            ...options.style,
          }),
        );
      }
      if (body.op === "pitch.get") {
        const pitchObj = { ...(options.pitch ?? {}) };
        delete pitchObj.conceptThumbKey;
        return respond(
          ok({
            title: options.title ?? "Why Apollo's \"Silent\" Probe Failed",
            brief: options.brief ?? { angle: "a" },
            ...pitchObj,
          }),
        );
      }
      if (body.op === "ai.resolve") {
        const step = String(body.payload.step ?? "");
        const promptKey = typeof body.payload.promptKey === "string" ? body.payload.promptKey : undefined;
        if (promptKey && options.failingPrompts?.includes(promptKey)) return respond(err("Upstream", "ai unavailable"));
        aiCalls.push({ step, ...(promptKey ? { promptKey } : {}) });
        const prompt = body.ctx.ownerId === "owner-1" && promptKey ? options.ownerPrompts?.[promptKey] : undefined;
        if (options.stepsWithoutModel?.includes(step)) {
          return respond(ok({ model: null, ...(prompt !== undefined ? { prompt } : {}) }));
        }
        return respond(
          ok({
            model: { provider: "mock", model: "m", params: {} },
            ...(prompt !== undefined ? { prompt } : {}),
          }),
        );
      }
      if (body.op === "secret.openRouterKey") {
        return respond(ok({ apiKey: "test-key" }));
      }
      return respond(err("Upstream", `unexpected op ${body.op}`));
    },
  };

  const doc = {
    async send(cmd: object) {
      if (cmd instanceof GetCommand) {
        const table = cmd.input.TableName;
        if (table === "videos") {
          return {
            Item: {
              owner: "owner-1",
              channelId: CHANNEL,
              id: VIDEO,
              pitchId: VIDEO,
              status: "preparing",
              steps: {},
              costs: {},
              reviewComments: options.reviewComments ?? [],
              createdAt: 1,
              timestamp: 1,
              lastEditor: "workflow",
              ...options.video,
            },
          };
        }
        return {};
      }
      if (cmd instanceof UpdateCommand) {
        updates.push({
          expr: cmd.input.UpdateExpression ?? "",
          names: (cmd.input.ExpressionAttributeNames ?? {}) as Record<string, string>,
          values: (cmd.input.ExpressionAttributeValues ?? {}) as Record<string, JsonObject | string | number>,
        });
        return {};
      }
      throw new Error("unexpected doc command");
    },
  };

  const s3 = {
    async send(cmd: object) {
      if (cmd instanceof GetObjectCommand) {
        const key = cmd.input.Key ?? "";
        const val = s3Objects.get(key);
        if (val === undefined) throw missing(key);
        return {
          Body: {
            transformToString: async () => (typeof val === "string" ? val : val.toString("utf8")),
            transformToByteArray: async () => new Uint8Array(Buffer.from(val)),
          },
        };
      }
      if (cmd instanceof HeadObjectCommand) {
        const key = cmd.input.Key ?? "";
        const val = s3Objects.get(key);
        if (val === undefined) throw missing(key);
        return { ContentLength: typeof val === "string" ? val.length : val.length, ContentType: "video/mp4" };
      }
      if (cmd instanceof PutObjectCommand) {
        const body = cmd.input.Body;
        s3Objects.set(
          cmd.input.Key ?? "",
          typeof body === "string" || Buffer.isBuffer(body) ? body : body ? Buffer.from(body as Uint8Array) : "",
        );
        return {};
      }
      throw new Error("unexpected s3 command");
    },
  };

  const ssm = {
    async send(cmd: object) {
      if (cmd instanceof GetParameterCommand) return { Parameter: { Value: JSON.stringify({ provider: "mock", model: "m" }) } };
      throw new Error("unexpected ssm command");
    },
  };

  const deps: BuildDeps = {
    doc: doc as object as BuildDeps["doc"],
    s3: s3 as object as BuildDeps["s3"],
    ssm: ssm as object as BuildDeps["ssm"],
    sfn: {} as BuildDeps["sfn"],
    events: {} as BuildDeps["events"],
    lambda,
    fetch: options.fetch ?? globalThis.fetch,
    stage: "dev",
    ownerId: "owner-1",
    videoTable: "videos",
    assetsBucket: "bucket",
    busName: "bus",
    stateMachineArn: "arn:aws:states:eu-west-1:123456789012:stateMachine:vf-dev-build-video",
    providersFactory: (() => ({
      chat: {
        async complete(req: { task?: string; messages: ChatMessage[] }) {
          const task = req.task ?? "";
          prompts.push({ task, messages: req.messages });
          const reply = options.chat ? options.chat(task, req.messages) : "{}";
          return { data: reply, usage: { usd: 0.01, inputTokens: 10, outputTokens: 5 } };
        },
      },
      image: {
        async generate(req: { prompt: string }) {
          images.push(req.prompt);
          return { data: Buffer.from("png"), usage: { usd: 0.02 } };
        },
      },
      speech: {
        async synthesize(req: { voice: string; text: string }) {
          speech.push({ voice: req.voice, text: req.text });
          return { data: Buffer.from("mp3"), usage: { usd: 0.01 } };
        },
      },
      video: options.videoProvider,
    })) as object as BuildDeps["providersFactory"],
  };

  return { deps, s3Objects, prompts, speech, images, updates, aiCalls };
}

// All prompt text sent for one task, joined for substring assertions
export function promptText(world: { prompts: Array<{ task: string; messages: ChatMessage[] }> }, task: string): string {
  return world.prompts
    .filter((p) => p.task === task)
    .flatMap((p) => p.messages.map((m) => m.content))
    .join("\n");
}

// Call the script step until it stops asking to run again, as the workflow does
export async function writeScript(deps: BuildDeps, ctx: RequestContext) {
  for (let call = 0; call < 40; call++) {
    const res = await buildScript(deps, { channelId: CHANNEL, videoId: VIDEO }, ctx);
    if (!res.ok || !res.data.pending) return res;
  }
  throw new Error("script step never finished");
}

// Call the scene planning step until it stops asking to run again, as the workflow does
export async function planAllScenes(deps: BuildDeps, ctx: RequestContext) {
  for (let call = 0; call < 40; call++) {
    const res = await buildPlanScenesDraft(deps, { channelId: CHANNEL, videoId: VIDEO }, ctx);
    if (!res.ok || !res.data.pending) return res;
  }
  throw new Error("scene planning never finished");
}

// One picture for every numbered segment of a scene-pictures prompt
export function picturesFor(messages: ChatMessage[], skip = 0): string {
  const count = (messages[1]?.content.match(/"no":\d+/g)?.length ?? 0) - skip;
  return JSON.stringify({
    scenes: Array.from({ length: count }, (_, i) => ({ no: i + 1, visual: "image", visualPrompt: `picture ${i + 1}`, overlayText: "" })),
  });
}
