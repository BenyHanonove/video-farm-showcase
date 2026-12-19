// Node built-ins for FFmpeg execution and temporary files
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// External AWS SDK clients (no OpenRouter or Google credentials on worker)
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { SFNClient, SendTaskFailureCommand, SendTaskHeartbeatCommand, SendTaskSuccessCommand } from "@aws-sdk/client-sfn";
import { ChangeMessageVisibilityCommand, DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from "@aws-sdk/client-sqs";

// Shared logger, config loader, and worker helpers
import { loadConfig, logger } from "@vf/shared";
import { buildFfmpegArgs } from "@vf/production/worker/ffmpeg-args";
import { runWorkerLoop, type RenderQueueMessage, type WorkerDeps } from "@vf/production/worker/worker-loop";

const workerConfig = loadConfig(process.env, {
  AWS_REGION: { required: false, default: "eu-west-1" },
  RENDER_QUEUE_URL: { required: true },
  ASSETS_BUCKET: { required: true },
  RENDER_JOB_TABLE_NAME: { required: true },
});
const REGION = workerConfig.AWS_REGION;
const QUEUE_URL = workerConfig.RENDER_QUEUE_URL;
const BUCKET = workerConfig.ASSETS_BUCKET;
const RENDER_JOB_TABLE = workerConfig.RENDER_JOB_TABLE_NAME;

const sqs = new SQSClient({ region: REGION });
const s3 = new S3Client({ region: REGION });
const sfn = new SFNClient({ region: REGION });
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

let spotInterrupted = false;
process.on("SIGTERM", () => {
  spotInterrupted = true;
});

function runCommand(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { stdio: "inherit" });
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} exited with code ${code}`));
    });
    child.on("error", reject);
  });
}

async function renderManifest(msg: RenderQueueMessage): Promise<string> {
  const workDir = mkdtempSync(join(tmpdir(), "vf-render-"));
  try {
    const raw = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: msg.manifestKey }));
    const manifest = JSON.parse(await raw.Body!.transformToString()) as {
      channelId: string;
      videoId: string;
      scenes: Array<{ no: number; imageKey: string; audioKey: string; durationSec: number; overlayText?: string }>;
    };

    const clipPaths: string[] = [];
    for (const scene of manifest.scenes) {
      const imgPath = join(workDir, `${scene.no}.png`);
      const audPath = join(workDir, `${scene.no}.mp3`);
      const clipPath = join(workDir, `${scene.no}.mp4`);

      const img = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: scene.imageKey }));
      const aud = await s3.send(new GetObjectCommand({ Bucket: BUCKET, Key: scene.audioKey }));
      writeFileSync(imgPath, Buffer.from(await img.Body!.transformToByteArray()));
      writeFileSync(audPath, Buffer.from(await aud.Body!.transformToByteArray()));

      await runCommand(
        "ffmpeg",
        buildFfmpegArgs({
          imagePath: imgPath,
          audioPath: audPath,
          outputPath: clipPath,
          durationSec: scene.durationSec,
          overlayText: scene.overlayText,
        }),
      );
      clipPaths.push(clipPath);
    }

    const concatFile = join(workDir, "concat.txt");
    writeFileSync(concatFile, clipPaths.map((p) => `file '${p}'`).join("\n"), "utf8");
    const finalPath = join(workDir, "final.mp4");
    await runCommand("ffmpeg", ["-y", "-f", "concat", "-safe", "0", "-i", concatFile, "-c", "copy", finalPath]);

    const outputKey = `videos/${manifest.channelId}/${manifest.videoId}/render/final.mp4`;
    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: outputKey,
        Body: readFileSync(finalPath),
        ContentType: "video/mp4",
      }),
    );
    return outputKey;
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
}

const deps: WorkerDeps = {
  markRunning: async (jobId) => {
    await doc.send(
      new UpdateCommand({
        TableName: RENDER_JOB_TABLE,
        Key: { id: jobId },
        UpdateExpression: "SET #st = :st, startedAt = :now",
        ExpressionAttributeNames: { "#st": "status" },
        ExpressionAttributeValues: { ":st": "running", ":now": Date.now() },
      }),
    );
  },
  renderJob: renderManifest,
  markDone: async (jobId, outputKey) => {
    await doc.send(
      new UpdateCommand({
        TableName: RENDER_JOB_TABLE,
        Key: { id: jobId },
        UpdateExpression: "SET #st = :st, outputKey = :out, finishedAt = :now",
        ExpressionAttributeNames: { "#st": "status" },
        ExpressionAttributeValues: { ":st": "done", ":out": outputKey, ":now": Date.now() },
      }),
    );
  },
  markFailed: async (jobId, message) => {
    await doc.send(
      new UpdateCommand({
        TableName: RENDER_JOB_TABLE,
        Key: { id: jobId },
        UpdateExpression: "SET #st = :st, #err = :err, finishedAt = :now",
        ExpressionAttributeNames: { "#st": "status", "#err": "error" },
        ExpressionAttributeValues: { ":st": "failed", ":err": message, ":now": Date.now() },
      }),
    );
  },
  sendTaskSuccess: async (taskToken, outputKey) => {
    await sfn.send(new SendTaskSuccessCommand({ taskToken, output: JSON.stringify({ outputKey }) }));
  },
  sendTaskFailure: async (taskToken, message) => {
    await sfn.send(new SendTaskFailureCommand({ taskToken, error: "RenderError", cause: message }));
  },
  sendHeartbeat: async (taskToken) => {
    await sfn.send(new SendTaskHeartbeatCommand({ taskToken }));
  },
  deleteMessage: async (receiptHandle) => {
    await sqs.send(new DeleteMessageCommand({ QueueUrl: QUEUE_URL, ReceiptHandle: receiptHandle }));
  },
  requeueMessage: async (receiptHandle) => {
    await sqs.send(new ChangeMessageVisibilityCommand({ QueueUrl: QUEUE_URL, ReceiptHandle: receiptHandle, VisibilityTimeout: 0 }));
  },
  isSpotInterrupted: () => spotInterrupted,
};

// Poll SQS until idle, then exit so EC2 terminates itself
runWorkerLoop(deps, async () => {
  const res = await sqs.send(
    new ReceiveMessageCommand({
      QueueUrl: QUEUE_URL,
      MaxNumberOfMessages: 1,
      WaitTimeSeconds: 20,
    }),
  );
  const msg = res.Messages?.[0];
  if (!msg?.Body || !msg.ReceiptHandle) return null;
  const parsed = JSON.parse(msg.Body) as { jobId: string; manifestKey: string; taskToken: string };
  return { ...parsed, receiptHandle: msg.ReceiptHandle };
}).catch((err: unknown) => {
  logger.error(err);
  process.exit(1);
});
