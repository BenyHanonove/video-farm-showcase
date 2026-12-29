// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, PutCommand } from "@aws-sdk/lib-dynamodb";
import { EC2Client } from "@aws-sdk/client-ec2";
import { SQSClient, SendMessageCommand } from "@aws-sdk/client-sqs";
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared contracts, config, logger, and response helpers
import {
  EnvKey,
  RenderRequestSchema,
  loadConfig,
  logger,
  ok,
  requireStage,
  type JsonObject,
  type JsonValue,
  type LayerRequest,
  type LayerResponse,
  type RenderRequest,
  type Stage,
} from "@vf/shared";

// Render domain key helpers and machine startup logic
import { finalVideoKey, workKey } from "@vf/render/domain/keys.domain";
import { ensureRenderMachine, loadRenderMachineDeps } from "@vf/render/infrastructure/jobs/renderMachine.job";

const RENDER_JOB_TTL_SECONDS = 24 * 60 * 60;

export interface RenderRequestDeps {
  putJob(item: JsonObject): Promise<void>;
  sendQueueMessage(body: JsonObject): Promise<void>;
  startMachine(): Promise<{ action: string }>;
  now(): number;
}

function throwValidationError(message: string): never {
  const error = new Error(message);
  error.name = "ValidationError";
  throw error;
}

// Validate a render request, start the render machine, persist/overwrite Render-Job, and enqueue the SQS message
export async function handleRenderRequest(
  rawPayload: JsonValue | object,
  deps: RenderRequestDeps,
): Promise<LayerResponse<{ jobId: string; manifestKey: string }>> {
  const parsed = RenderRequestSchema.safeParse(rawPayload);
  if (!parsed.success) {
    throwValidationError(parsed.error.issues[0]?.message ?? "Invalid render request");
  }
  const req: RenderRequest = parsed.data;
  const expectedManifestKey = workKey(req.channelId, req.videoId, "manifest.json");
  if (req.manifestKey !== expectedManifestKey) {
    throwValidationError("manifestKey must match work/<channelId>/<videoId>/manifest.json");
  }

  // Before anything is queued: a failure here makes Step Functions retry with a new token,
  // and a message queued by the failed attempt would carry a dead one.
  // A machine that idles out before the message arrives is started again by its "stopped" event
  await deps.startMachine();

  const nowMs = deps.now();
  const outputKey = finalVideoKey(req.channelId, req.videoId);
  await deps.putJob({
    id: req.jobId,
    videoId: req.videoId,
    channelId: req.channelId,
    ownerId: req.ownerId,
    attempt: req.attempt,
    taskToken: req.taskToken,
    status: "queued",
    attempts: 0,
    manifestKey: req.manifestKey,
    outputKey,
    enqueuedAt: nowMs,
    expiresAt: Math.floor(nowMs / 1000) + RENDER_JOB_TTL_SECONDS,
  });

  await deps.sendQueueMessage({
    taskToken: req.taskToken,
    jobId: req.jobId,
    videoId: req.videoId,
    channelId: req.channelId,
    ownerId: req.ownerId,
    attempt: req.attempt,
    manifestKey: req.manifestKey,
  });

  return ok({ jobId: req.jobId, manifestKey: req.manifestKey });
}

let cachedDeps: RenderRequestDeps | undefined;

function getDefaultDeps(): RenderRequestDeps {
  if (cachedDeps) return cachedDeps;
  const config = loadConfig(process.env, {
    [EnvKey.RenderJobTableName]: { required: true },
    [EnvKey.RenderQueueUrl]: { required: true },
    [EnvKey.LaunchTemplateId]: { required: true },
    [EnvKey.LaunchTemplateVersion]: { required: true },
    [EnvKey.Stage]: { required: true },
  });
  const stage: Stage = requireStage(config[EnvKey.Stage]);
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const sqs = new SQSClient({});
  const ec2 = new EC2Client({});
  const ssm = new SSMClient({});
  const machineDeps = loadRenderMachineDeps({
    stage,
    queueUrl: config[EnvKey.RenderQueueUrl],
    launchTemplateId: config[EnvKey.LaunchTemplateId],
    launchTemplateVersion: config[EnvKey.LaunchTemplateVersion],
    ec2,
    sqs,
    ssm,
  });

  cachedDeps = {
    putJob: async (item) => {
      await doc.send(
        new PutCommand({
          TableName: config[EnvKey.RenderJobTableName],
          Item: item,
        }),
      );
    },
    sendQueueMessage: async (body) => {
      await sqs.send(
        new SendMessageCommand({
          QueueUrl: config[EnvKey.RenderQueueUrl],
          MessageBody: JSON.stringify(body),
        }),
      );
    },
    startMachine: () => ensureRenderMachine(machineDeps),
    now: () => Date.now(),
  };
  return cachedDeps;
}

// Composition root for vf-[dev-]render-request (invoked by the videos state machine via waitForTaskToken).
// Always throws on invalid input or failure so Step Functions hits Catch immediately instead of hanging.
export async function handler(
  event: LayerRequest<JsonValue> | JsonValue,
): Promise<LayerResponse<{ jobId: string; manifestKey: string }>> {
  if (typeof event !== "object" || event === null || Array.isArray(event)) {
    throwValidationError("Invalid render.request envelope");
  }
  const envelope = event as JsonObject;
  if (envelope.op !== "render.request") {
    logger.warn("render.request rejected: unknown op", { op: String(envelope.op) });
    throwValidationError(`Unknown op: ${String(envelope.op)}`);
  }
  return handleRenderRequest(envelope.payload ?? {}, getDefaultDeps());
}
