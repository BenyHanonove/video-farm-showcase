// Node built-ins for FFmpeg execution and temporary files
import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// External AWS SDK clients (no OpenRouter, Google, or videos bucket/table credentials on worker)
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";
import { LambdaClient } from "@aws-sdk/client-lambda";
import { S3Client } from "@aws-sdk/client-s3";
import { SFNClient, SendTaskFailureCommand, SendTaskHeartbeatCommand, SendTaskSuccessCommand } from "@aws-sdk/client-sfn";
import { ChangeMessageVisibilityCommand, DeleteMessageCommand, ReceiveMessageCommand, SQSClient } from "@aws-sdk/client-sqs";

// Shared logger, config loader, service client, retry helpers, and worker helpers
import { TimeoutError, callService } from "@vf/runtime";
import {
  ConfigError,
  EnvKey,
  RenderInputsContractSchema,
  RenderOutputContractSchema,
  loadConfig,
  logger,
  parseJsonValue,
  requireStage,
  type JsonValue,
} from "@vf/shared";
import { finalVideoKey } from "@vf/render/domain/keys.domain";
import { resolveSceneMotions } from "@vf/render/domain/motion.domain";
import { PAUSE_SEC } from "@vf/render/domain/sound.domain";
import { measureAudio } from "@vf/render/worker/audioMix.helper";
import { buildJoinArgs, buildLastFrameArgs, buildSegmentArgs } from "@vf/render/worker/ffmpegArgs.helper";
import {
  MAX_CLIP_BYTES,
  MAX_MEDIA_BYTES,
  imageFileName,
  sniffAudio,
  sniffVideo,
  validateManifest,
} from "@vf/render/worker/manifest.validation";
import { fetchMusic } from "@vf/render/worker/music.helper";
import {
  runWorkerLoop,
  type RawQueueMessage,
  type RenderQueueMessage,
  type WorkerDeps,
} from "@vf/render/worker/workerLoop.worker";

const IMDS_TOKEN_URL = "http://169.254.169.254/latest/api/token";
const IMDS_SPOT_ACTION_URL = "http://169.254.169.254/latest/meta-data/spot/instance-action";
const SPOT_POLL_INTERVAL_MS = 5_000;
const KILL_GRACE_MS = 5_000;
const FFMPEG_TIMEOUT_MS = 10 * 60_000;
export const DEFAULT_RENDER_MAX_SECONDS = 5400;
export const LEASE_MS = 5 * 60_000;

// Thrown when a queued render job belongs to an older or non-active build attempt
export class SupersededRenderJobError extends Error {
  constructor(message = "superseded") {
    super(message);
    this.name = "SupersededRenderJobError";
  }
}

// Parse RENDER_MAX_SECONDS as a positive integer; fall back to default (5400s) when unset or invalid
export function parseRenderMaxSeconds(raw: string | undefined): number {
  if (raw === undefined || raw.trim() === "") return DEFAULT_RENDER_MAX_SECONDS;
  const parsed = Number.parseInt(raw.trim(), 10);
  if (!Number.isFinite(parsed) || parsed <= 0 || String(parsed) !== raw.trim()) {
    return DEFAULT_RENDER_MAX_SECONDS;
  }
  return parsed;
}

// Combine base shutdown signal with a hard per-render deadline that aborts with TimeoutError
export function createRenderDeadlineSignal(
  baseSignal: AbortSignal,
  maxMs: number,
): { signal: AbortSignal; dispose: () => void } {
  const deadlineController = new AbortController();
  const timer = setTimeout(() => {
    deadlineController.abort(new TimeoutError(`Render exceeded hard deadline of ${maxMs}ms`));
  }, Math.max(0, maxMs));
  timer.unref?.();
  return {
    signal: AbortSignal.any([baseSignal, deadlineController.signal]),
    dispose: () => clearTimeout(timer),
  };
}

export interface RunFfmpegOptions {
  timeoutMs: number;
  signal: AbortSignal;
  cmd?: string;
  killGraceMs?: number;
  workDir?: string;
  // Which stream to resolve with (default stdout); ffmpeg reports loudness on stderr
  capture?: "stdout" | "stderr";
}

const MAX_STDERR_BYTES = 4096;

// Run FFmpeg (or ffprobe, or a test command) with isolated env, bounded output, and timeout enforcement; resolves the captured stream
export function runFfmpeg(args: string[], opts: RunFfmpegOptions): Promise<string> {
  const cmd = opts.cmd ?? "ffmpeg";
  const killGraceMs = opts.killGraceMs ?? KILL_GRACE_MS;

  if (opts.signal.aborted) {
    const reason = opts.signal.reason;
    return Promise.reject(reason instanceof Error ? reason : new Error("Operation aborted"));
  }

  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        PATH: process.env.PATH ?? "/usr/local/bin:/usr/bin:/bin",
        HOME: opts.workDir ?? tmpdir(),
        LANG: "C.UTF-8",
      },
    });
    let stdoutBuf = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      stdoutBuf = (stdoutBuf + chunk.toString("utf8")).slice(-MAX_STDERR_BYTES);
    });
    let stderrBuf = "";
    child.stderr?.on("data", (chunk: Buffer) => {
      stderrBuf += chunk.toString("utf8");
      if (stderrBuf.length > MAX_STDERR_BYTES) {
        stderrBuf = stderrBuf.slice(-MAX_STDERR_BYTES);
      }
    });
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const cleanup = () => {
      clearTimeout(timeoutTimer);
      if (killTimer !== undefined) clearTimeout(killTimer);
      opts.signal.removeEventListener("abort", onAbort);
    };

    const terminate = (err: Error) => {
      if (settled) return;
      settled = true;
      try {
        child.kill("SIGTERM");
      } catch {
        // Ignore if process already exited
      }
      killTimer = setTimeout(() => {
        try {
          child.kill("SIGKILL");
        } catch {
          // Ignore if process already exited
        }
      }, killGraceMs);
      killTimer.unref?.();
      clearTimeout(timeoutTimer);
      opts.signal.removeEventListener("abort", onAbort);
      reject(err);
    };

    const onAbort = () => {
      const reason = opts.signal.reason;
      terminate(reason instanceof Error ? reason : new Error("Operation aborted"));
    };

    opts.signal.addEventListener("abort", onAbort, { once: true });

    const timeoutTimer = setTimeout(() => {
      terminate(new TimeoutError(`${cmd} timed out after ${opts.timeoutMs}ms`));
    }, Math.max(0, opts.timeoutMs));

    child.on("close", (code) => {
      cleanup();
      if (settled) return;
      settled = true;
      if (code === 0) resolve(opts.capture === "stderr" ? stderrBuf : stdoutBuf);
      else {
        const tail = stderrBuf.trim();
        reject(new Error(tail ? `${cmd} exited with code ${code}: ${tail}` : `${cmd} exited with code ${code}`));
      }
    });

    child.on("error", (err) => {
      cleanup();
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

// Read the real media duration; the manifest value is only an estimate from the MP3 size
export async function probeDurationSec(
  path: string,
  opts: { cmd?: string; signal: AbortSignal; timeoutMs: number },
): Promise<number> {
  const out = await runFfmpeg(
    ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", path],
    { ...opts, cmd: opts.cmd ?? "ffprobe" },
  );
  const seconds = Number.parseFloat(out.trim());
  if (!Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`Validation: ffprobe returned no usable duration for ${path}`);
  }
  return seconds;
}

// Poll IMDSv2 for a 2-minute EC2 Spot interruption notice every 5s; returns a stop function
export function watchSpotInterruption(
  onInterrupt: () => void,
  fetchFn: typeof fetch = fetch,
): () => void {
  let stopped = false;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    clearInterval(timer);
  };

  const poll = async () => {
    if (stopped) return;
    try {
      const tokenRes = await fetchFn(IMDS_TOKEN_URL, {
        method: "PUT",
        headers: { "X-aws-ec2-metadata-token-ttl-seconds": "60" },
      });
      if (!tokenRes.ok || stopped) return;
      const token = await tokenRes.text();
      if (!token || stopped) return;

      const actionRes = await fetchFn(IMDS_SPOT_ACTION_URL, {
        method: "GET",
        headers: { "X-aws-ec2-metadata-token": token },
      });
      if (actionRes.ok && !stopped) {
        stop();
        onInterrupt();
      }
    } catch {
      // IMDS is unreachable off-EC2 or transiently busy; keep polling
    }
  };

  const timer = setInterval(() => {
    void poll();
  }, SPOT_POLL_INTERVAL_MS);
  timer.unref?.();

  return stop;
}

// Conditionally claim a queued render job (or resume same worker / expired lease) and increment attempts
export async function markJobRunning(
  doc: Pick<DynamoDBDocumentClient, "send">,
  tableName: string,
  jobId: string,
  workerId: string,
  now: number = Date.now(),
): Promise<{ claimed: true; attempts: number } | { claimed: false; status: string }> {
  try {
    const res = await doc.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { id: jobId },
        ConditionExpression: "#st = :queued OR (#st = :running AND (workerId = :workerId OR leaseExpiresAt < :now))",
        UpdateExpression: "SET #st = :running, workerId = :workerId, startedAt = :now, leaseExpiresAt = :lease ADD attempts :one",
        ExpressionAttributeNames: { "#st": "status" },
        ExpressionAttributeValues: {
          ":queued": "queued",
          ":running": "running",
          ":workerId": workerId,
          ":now": now,
          ":lease": now + LEASE_MS,
          ":one": 1,
        },
        ReturnValues: "ALL_NEW",
      }),
    );
    const attempts = typeof res.Attributes?.attempts === "number" ? res.Attributes.attempts : 1;
    return { claimed: true, attempts };
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "name" in err &&
      err.name === "ConditionalCheckFailedException"
    ) {
      try {
        const existing = await doc.send(new GetCommand({ TableName: tableName, Key: { id: jobId } }));
        const status = typeof existing.Item?.status === "string" ? existing.Item.status : "missing";
        return { claimed: false, status };
      } catch {
        return { claimed: false, status: "running" };
      }
    }
    throw err;
  }
}

// Renew a running job's lease only while this worker still owns it
export async function renewJobLease(
  doc: Pick<DynamoDBDocumentClient, "send">,
  tableName: string,
  jobId: string,
  workerId: string,
  now: number = Date.now(),
): Promise<boolean> {
  try {
    await doc.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { id: jobId },
        ConditionExpression: "#st = :running AND workerId = :workerId",
        UpdateExpression: "SET leaseExpiresAt = :lease",
        ExpressionAttributeNames: { "#st": "status" },
        ExpressionAttributeValues: {
          ":running": "running",
          ":workerId": workerId,
          ":lease": now + LEASE_MS,
        },
      }),
    );
    return true;
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "name" in err &&
      err.name === "ConditionalCheckFailedException"
    ) {
      return false;
    }
    throw err;
  }
}

// Release a running job claim back to queued so another worker can claim it after spot interruption
export async function releaseJobClaim(
  doc: Pick<DynamoDBDocumentClient, "send">,
  tableName: string,
  jobId: string,
  workerId: string,
): Promise<void> {
  try {
    await doc.send(
      new UpdateCommand({
        TableName: tableName,
        Key: { id: jobId },
        ConditionExpression: "#st = :running AND workerId = :workerId",
        UpdateExpression: "SET #st = :queued REMOVE workerId",
        ExpressionAttributeNames: { "#st": "status" },
        ExpressionAttributeValues: {
          ":queued": "queued",
          ":running": "running",
          ":workerId": workerId,
        },
      }),
    );
  } catch (err) {
    if (
      typeof err === "object" &&
      err !== null &&
      "name" in err &&
      err.name === "ConditionalCheckFailedException"
    ) {
      return;
    }
    throw err;
  }
}

// Escape single quotes for FFmpeg concat demuxer file lines
function escapeConcatPath(p: string): string {
  return p.replaceAll("'", "'\\''");
}

function startWorker(): void {
  let workerConfig: {
    STAGE: string;
    AWS_REGION: string;
    RENDER_QUEUE_URL: string;
    ASSETS_BUCKET: string;
    RENDER_JOB_TABLE_NAME: string;
    [EnvKey.RenderMaxSeconds]: string;
  };
  try {
    workerConfig = loadConfig(process.env, {
      STAGE: { required: true },
      AWS_REGION: { required: false, default: "eu-west-1" },
      RENDER_QUEUE_URL: { required: true },
      ASSETS_BUCKET: { required: true },
      RENDER_JOB_TABLE_NAME: { required: true },
      [EnvKey.RenderMaxSeconds]: { required: false, default: String(DEFAULT_RENDER_MAX_SECONDS) },
    });
  } catch (err) {
    const keys = err instanceof ConfigError ? err.keys : [];
    logger.error("Render worker configuration invalid; exiting EX_CONFIG (78)", { keys });
    process.exit(78);
  }
  const STAGE = requireStage(workerConfig.STAGE);
  const REGION = workerConfig.AWS_REGION;
  const QUEUE_URL = workerConfig.RENDER_QUEUE_URL;
  const BUCKET = workerConfig.ASSETS_BUCKET;
  const RENDER_JOB_TABLE = workerConfig.RENDER_JOB_TABLE_NAME;
  const RENDER_MAX_MS = parseRenderMaxSeconds(workerConfig[EnvKey.RenderMaxSeconds]) * 1000;

  const sqs = new SQSClient({ region: REGION });
  const s3 = new S3Client({ region: REGION });
  const sfn = new SFNClient({ region: REGION });
  const lambda = new LambdaClient({ region: REGION });
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({ region: REGION }));

  const shutdownController = new AbortController();
  const activeWorkDirs = new Set<string>();
  let spotInterrupted = false;

  const cleanTempDirs = () => {
    for (const dir of activeWorkDirs) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch (err) {
        logger.error(err instanceof Error ? err : new Error(String(err)), { stage: "cleanTempDir", dir });
      }
    }
    activeWorkDirs.clear();
  };

  const triggerShutdown = (reason: string) => {
    if (spotInterrupted) return;
    spotInterrupted = true;
    logger.warn("Shutdown triggered; aborting in-flight render to requeue", { reason });
    shutdownController.abort(new Error(reason));
  };

  const stopSpotWatch = watchSpotInterruption(() => triggerShutdown("spot-interruption"));

  process.on("SIGTERM", () => triggerShutdown("SIGTERM"));
  process.on("SIGINT", () => triggerShutdown("SIGINT"));
  process.on("unhandledRejection", (reason) => {
    logger.error(reason instanceof Error ? reason : new Error(String(reason)), { stage: "unhandledRejection" });
    triggerShutdown("unhandledRejection");
  });

  // Download one manifest asset by presigned GET URL, refusing oversized objects before and after reading
  async function fetchPresignedMedia(url: string, maxBytes: number, label: string): Promise<Uint8Array> {
    const res = await fetch(url);
    if (!res.ok) {
      throw new Error(`Failed to download ${label}: HTTP ${res.status}`);
    }
    const tooBig = `Validation: ${label} exceeds ${maxBytes} bytes`;
    const contentLength = res.headers.get("content-length");
    if (contentLength !== null && Number(contentLength) > maxBytes) throw new Error(tooBig);
    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.byteLength > maxBytes) throw new Error(tooBig);
    return bytes;
  }

  async function renderManifest(msg: RenderQueueMessage, signal?: AbortSignal): Promise<string> {
    const jobRes = await doc.send(
      new GetCommand({ TableName: RENDER_JOB_TABLE, Key: { id: msg.jobId } }),
    );
    const job = jobRes.Item;
    if (!job || job.manifestKey !== msg.manifestKey) {
      throw new Error("Validation: render job row missing or manifestKey mismatch");
    }
    if (job.status !== "queued" && job.status !== "running") {
      throw new Error(`Validation: render job status "${String(job.status)}" is not renderable`);
    }
    if (typeof job.channelId !== "string" || typeof job.videoId !== "string" || typeof job.attempt !== "number") {
      throw new Error("Validation: render job row missing channelId, videoId, or attempt");
    }
    const ownerId = typeof job.ownerId === "string" && job.ownerId.length > 0 ? job.ownerId : "render-worker";
    const callCtx = { requestId: msg.jobId, ownerId, stage: STAGE };

    // Ask videos for fresh presigned GET URLs and verify this attempt is still current
    const inputsRes = await callService(
      lambda,
      { owner: "videos", fn: "render", stage: STAGE, attemptTimeoutMs: 25_000 },
      "render.inputs",
      {
        channelId: job.channelId,
        videoId: job.videoId,
        attempt: job.attempt,
        manifestKey: msg.manifestKey,
      },
      callCtx,
      RenderInputsContractSchema,
    );
    if (!inputsRes.ok) {
      throw new Error(`Failed to fetch render inputs: ${inputsRes.error.message}`);
    }
    if (inputsRes.data.stale) {
      throw new SupersededRenderJobError("superseded");
    }
    const { manifestUrl, assetUrls } = inputsRes.data;

    const workDir = mkdtempSync(join(tmpdir(), "vf-render-"));
    activeWorkDirs.add(workDir);
    const { signal: effectiveSignal, dispose: disposeDeadline } = createRenderDeadlineSignal(
      signal ?? shutdownController.signal,
      RENDER_MAX_MS,
    );
    try {
      const manifestRes = await fetch(manifestUrl);
      if (!manifestRes.ok) {
        throw new Error(`Failed to download manifest: HTTP ${manifestRes.status}`);
      }
      const manifestText = await manifestRes.text();
      const validated = validateManifest(parseJsonValue(manifestText), { manifestKey: msg.manifestKey });
      if (!validated.ok) {
        throw new Error(`Validation: invalid manifest (${validated.reason})`);
      }
      const manifest = validated.value;
      if (job.videoId !== manifest.videoId || job.channelId !== manifest.channelId) {
        throw new Error("Validation: manifest videoId/channelId does not match render job row");
      }

      const requireAssetUrl = (key: string, label: string): string => {
        const url = assetUrls[key];
        if (!url) throw new Error(`Validation: missing presigned URL for ${label} (${key})`);
        return url;
      };

      // Render each scene without text; its inputs are deleted at once so clips do not pile up on disk
      const segments: Array<{ path: string; frames: number; overlayText: string; textFilePath: string }> = [];
      const motions = resolveSceneMotions(manifest.scenes);
      // Last picture of the previous image scene, to cross-fade from
      let fadeFromPath: string | undefined;
      for (const [index, scene] of manifest.scenes.entries()) {
        const audPath = join(workDir, `${scene.no}.mp3`);
        const segmentPath = join(workDir, `${scene.no}.mov`);

        let mediaPath: string;
        if (scene.visual === "video") {
          const bytes = await fetchPresignedMedia(
            requireAssetUrl(scene.clipKey, `scene ${scene.no} clip`),
            MAX_CLIP_BYTES,
            `scene ${scene.no} clip`,
          );
          if (!sniffVideo(bytes)) {
            throw new Error(`Validation: scene ${scene.no} clip is not an MP4`);
          }
          mediaPath = join(workDir, `${scene.no}.clip.mp4`);
          writeFileSync(mediaPath, bytes);
        } else {
          const bytes = await fetchPresignedMedia(
            requireAssetUrl(scene.imageKey, `scene ${scene.no} image`),
            MAX_MEDIA_BYTES,
            `scene ${scene.no} image`,
          );
          const imgName = imageFileName(scene.no, bytes);
          if (!imgName) {
            throw new Error(`Validation: scene ${scene.no} image is not a PNG or JPEG`);
          }
          mediaPath = join(workDir, imgName);
          writeFileSync(mediaPath, bytes);
        }

        const audBytes = await fetchPresignedMedia(
          requireAssetUrl(scene.audioKey, `scene ${scene.no} audio`),
          MAX_MEDIA_BYTES,
          `scene ${scene.no} audio`,
        );
        if (!sniffAudio(audBytes)) {
          throw new Error(`Validation: scene ${scene.no} audio is not a valid MP3`);
        }
        writeFileSync(audPath, audBytes);

        const durationSec = await probeDurationSec(audPath, { timeoutMs: FFMPEG_TIMEOUT_MS, signal: effectiveSignal });
        const plan = buildSegmentArgs({
          visual: scene.visual,
          mediaPath,
          audioPath: audPath,
          outputPath: segmentPath,
          durationSec,
          pauseSec: scene.pause ? PAUSE_SEC : 0,
          motion: motions[index],
          fadeFromPath,
        });
        await runFfmpeg(plan.args, { timeoutMs: FFMPEG_TIMEOUT_MS, signal: effectiveSignal, workDir });
        rmSync(mediaPath);
        rmSync(audPath);
        if (fadeFromPath) rmSync(fadeFromPath);
        fadeFromPath = undefined;
        // Only two image scenes in a row cross-fade
        if (scene.visual === "image" && manifest.scenes[index + 1]?.visual === "image") {
          fadeFromPath = join(workDir, `${scene.no}.last.png`);
          await runFfmpeg(buildLastFrameArgs(segmentPath, fadeFromPath), {
            timeoutMs: FFMPEG_TIMEOUT_MS,
            signal: effectiveSignal,
            workDir,
          });
        }
        segments.push({
          path: segmentPath,
          frames: plan.frames,
          overlayText: scene.overlayText,
          textFilePath: join(workDir, `${scene.no}.txt`),
        });
      }

      const concatPath = join(workDir, "concat.txt");
      writeFileSync(concatPath, segments.map((s) => `file '${escapeConcatPath(s.path)}'`).join("\n"), "utf8");
      const finalPath = join(workDir, "final.mp4");
      const totalSec = segments.reduce((sum, s) => sum + s.frames, 0) / 30;
      const musicPath = await fetchMusic({
        s3,
        bucket: BUCKET,
        videoId: manifest.videoId,
        destPath: join(workDir, "music.mp3"),
        probe: (path) => probeDurationSec(path, { timeoutMs: FFMPEG_TIMEOUT_MS, signal: effectiveSignal }),
      });
      const audio = await measureAudio(
        { concatPath, musicPath, totalSec },
        (args) => runFfmpeg(args, { timeoutMs: FFMPEG_TIMEOUT_MS, signal: effectiveSignal, workDir, capture: "stderr" }),
        effectiveSignal,
      );
      const joinPlan = buildJoinArgs({ concatPath, outputPath: finalPath, totalSec, scenes: segments, ...audio });
      for (const file of joinPlan.textFiles) {
        writeFileSync(file.path, file.contents, "utf8");
      }
      // Re-encodes the whole video, so only the render deadline bounds it
      await runFfmpeg(joinPlan.args, { timeoutMs: RENDER_MAX_MS, signal: effectiveSignal, workDir });

      // Request a fresh presigned PUT URL only after the render finishes
      const outputKey = finalVideoKey(manifest.channelId, manifest.videoId);
      const outputRes = await callService(
        lambda,
        { owner: "videos", fn: "render", stage: STAGE, attemptTimeoutMs: 25_000 },
        "render.outputUrl",
        {
          channelId: manifest.channelId,
          videoId: manifest.videoId,
          key: outputKey,
        },
        callCtx,
        RenderOutputContractSchema,
      );
      if (!outputRes.ok) {
        throw new Error(`Failed to request render output URL: ${outputRes.error.message}`);
      }
      const uploadRes = await fetch(outputRes.data.url, {
        method: "PUT",
        headers: { "Content-Type": "video/mp4" },
        body: readFileSync(finalPath),
      });
      if (!uploadRes.ok) {
        throw new Error(`Failed to upload rendered video: HTTP ${uploadRes.status}`);
      }
      return outputRes.data.key;
    } finally {
      disposeDeadline();
      activeWorkDirs.delete(workDir);
      rmSync(workDir, { recursive: true, force: true });
    }
  }

  const workerId = process.env[EnvKey.WorkerId]?.trim() || hostname();
  const deps: WorkerDeps = {
    markRunning: (jobId) => markJobRunning(doc, RENDER_JOB_TABLE, jobId, workerId),
    releaseJob: (jobId) => releaseJobClaim(doc, RENDER_JOB_TABLE, jobId, workerId),
    renewLease: (jobId) => renewJobLease(doc, RENDER_JOB_TABLE, jobId, workerId),
    getJobStatus: async (jobId) => {
      const res = await doc.send(new GetCommand({ TableName: RENDER_JOB_TABLE, Key: { id: jobId } }));
      return typeof res.Item?.status === "string" ? res.Item.status : "missing";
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
    changeMessageVisibility: async (receiptHandle, seconds) => {
      await sqs.send(
        new ChangeMessageVisibilityCommand({
          QueueUrl: QUEUE_URL,
          ReceiptHandle: receiptHandle,
          VisibilityTimeout: seconds,
        }),
      );
    },
    deleteMessage: async (receiptHandle) => {
      await sqs.send(new DeleteMessageCommand({ QueueUrl: QUEUE_URL, ReceiptHandle: receiptHandle }));
    },
    requeueMessage: async (receiptHandle) => {
      await sqs.send(new ChangeMessageVisibilityCommand({ QueueUrl: QUEUE_URL, ReceiptHandle: receiptHandle, VisibilityTimeout: 0 }));
    },
    isSpotInterrupted: () => spotInterrupted,
  };

  // Poll SQS until idle or interrupted, clean up temp dirs, then exit 0 so the machine stops
  runWorkerLoop(
    deps,
    async (): Promise<RawQueueMessage | null> => {
      const res = await sqs.send(
        new ReceiveMessageCommand({
          QueueUrl: QUEUE_URL,
          MaxNumberOfMessages: 1,
          WaitTimeSeconds: 20,
        }),
      );
      const msg = res.Messages?.[0];
      if (!msg?.Body || !msg.ReceiptHandle) return null;
      return {
        body: msg.Body,
        receiptHandle: msg.ReceiptHandle,
        messageId: msg.MessageId,
      };
    },
    { signal: shutdownController.signal },
  )
    .then(() => {
      stopSpotWatch();
      cleanTempDirs();
      // Always exit: a hung socket would otherwise keep the machine running
      process.exit(0);
    })
    .catch((err: Error | JsonValue | undefined) => {
      stopSpotWatch();
      cleanTempDirs();
      logger.error(err instanceof Error ? err : new Error(String(err)));
      process.exit(1);
    });
}

const isMain =
  Boolean(process.argv[1]) &&
  fileURLToPath(import.meta.url) === process.argv[1];
if (isMain) {
  startWorker();
}
