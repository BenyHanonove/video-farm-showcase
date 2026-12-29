// External AWS SDK clients and presigner
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient, GetCommand } from "@aws-sdk/lib-dynamodb";
import { GetObjectCommand, PutObjectCommand, S3Client, type S3ClientConfig } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { z } from "zod";

// Shared contracts, config, logger, and response helpers
import {
  EnvKey,
  RenderInputsContractSchema,
  RenderOutputContractSchema,
  UlidSchema,
  err,
  loadConfig,
  logger,
  ok,
  parseJsonValue,
  type JsonValue,
  type LayerResponse,
  type RenderInputsContract,
  type RenderOutputContract,
  type RequestContext,
} from "@vf/shared";
import { createLayerHandler } from "@vf/runtime";

// Videos domain key helpers and renderable statuses
import { finalVideoKey, workKey, workPrefix } from "@vf/videos/domain/keys.domain";
import { RENDERABLE_STATUSES, type VideoStatus } from "@vf/videos/domain/video.domain";

const SIGNED_URL_EXPIRES_SECONDS = 3600;

const RenderInputsRequestSchema = z
  .object({
    channelId: UlidSchema,
    videoId: UlidSchema,
    attempt: z.number().int().nonnegative(),
    manifestKey: z.string().min(1).max(200),
  })
  .strict();

const RenderOutputUrlRequestSchema = z
  .object({
    channelId: UlidSchema,
    videoId: UlidSchema,
    key: z.string().min(1).max(240).optional(),
  })
  .strict();

const ManifestSceneSchema = z.object({
  visual: z.enum(["image", "video"]).optional(),
  imageKey: z.string().optional(),
  clipKey: z.string().optional(),
  audioKey: z.string().optional(),
});

const ManifestShapeSchema = z.object({
  channelId: z.string(),
  videoId: z.string(),
  scenes: z.array(ManifestSceneSchema),
});

type ManifestShape = z.infer<typeof ManifestShapeSchema>;

export interface VideosRenderDeps {
  getVideo(channelId: string, videoId: string): Promise<{ status: string; attempt: number } | null>;
  readManifest(manifestKey: string): Promise<ManifestShape | null>;
  signGet(key: string): Promise<string>;
  signPut(key: string): Promise<string>;
}

function isUnderWorkPrefix(key: string, channelId: string, videoId: string): boolean {
  const prefix = `${workPrefix(channelId, videoId)}/`;
  return key.startsWith(prefix) && !key.includes("..");
}

function isUnderRenderOutputPrefix(key: string, channelId: string, videoId: string): boolean {
  const prefix = `videos/${channelId}/${videoId}/render/`;
  return key.startsWith(prefix) && !key.includes("..");
}

// Dispatch render.inputs and render.outputUrl ops for the render worker machine
export async function handleVideosRenderOp(
  op: string,
  payload: JsonValue | object,
  _ctx: RequestContext,
  deps: VideosRenderDeps,
): Promise<LayerResponse<RenderInputsContract | RenderOutputContract>> {
  if (op === "render.inputs") {
    const parsed = RenderInputsRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return err("Validation", parsed.error.issues[0]?.message ?? "Invalid render.inputs payload");
    }
    const { channelId, videoId, attempt, manifestKey } = parsed.data;
    const expectedManifestKey = workKey(channelId, videoId, "manifest.json");
    if (manifestKey !== expectedManifestKey || !isUnderWorkPrefix(manifestKey, channelId, videoId)) {
      return err("Validation", "manifestKey must be under work/<channelId>/<videoId>/manifest.json");
    }

    const video = await deps.getVideo(channelId, videoId);
    const validStatus = video ? RENDERABLE_STATUSES.includes(video.status as VideoStatus) : false;
    if (!video || !validStatus || video.attempt !== attempt) {
      return ok(RenderInputsContractSchema.parse({ stale: true }));
    }

    const manifest = await deps.readManifest(manifestKey);
    if (!manifest) {
      return err("NotFound", `Manifest not found: ${manifestKey}`);
    }

    const assetKeys = new Set<string>();
    for (const scene of manifest.scenes ?? []) {
      const mediaKey = scene.visual === "video" ? scene.clipKey : scene.imageKey;
      if (typeof mediaKey === "string") {
        if (!isUnderWorkPrefix(mediaKey, channelId, videoId)) {
          return err("Validation", `Asset key outside work/${channelId}/${videoId}/: ${mediaKey}`);
        }
        assetKeys.add(mediaKey);
      }
      if (typeof scene.audioKey === "string") {
        if (!isUnderWorkPrefix(scene.audioKey, channelId, videoId)) {
          return err("Validation", `Asset key outside work/${channelId}/${videoId}/: ${scene.audioKey}`);
        }
        assetKeys.add(scene.audioKey);
      }
    }

    const [manifestUrl, signedAssets] = await Promise.all([
      deps.signGet(manifestKey),
      Promise.all([...assetKeys].map(async (key) => [key, await deps.signGet(key)] as const)),
    ]);

    return ok(
      RenderInputsContractSchema.parse({
        stale: false,
        manifestUrl,
        assetUrls: Object.fromEntries(signedAssets),
      }),
    );
  }

  if (op === "render.outputUrl") {
    const parsed = RenderOutputUrlRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return err("Validation", parsed.error.issues[0]?.message ?? "Invalid render.outputUrl payload");
    }
    const { channelId, videoId } = parsed.data;
    const key = parsed.data.key ?? finalVideoKey(channelId, videoId);
    if (!isUnderRenderOutputPrefix(key, channelId, videoId)) {
      return err("Validation", `Output key must be under videos/${channelId}/${videoId}/render/`);
    }
    const url = await deps.signPut(key);
    return ok(RenderOutputContractSchema.parse({ key, url }));
  }

  return err("Validation", `Unknown videos-render op: ${op}`);
}

// Client for presigned URLs; by default the SDK signs the checksum of an empty body into an upload URL, which the real file cannot match
export function createSigningClient(config: S3ClientConfig = {}): S3Client {
  return new S3Client({ requestChecksumCalculation: "WHEN_REQUIRED", ...config });
}

// Presigned PUT URL the render worker uploads the finished video to
export function signUploadUrl(s3: S3Client, bucket: string, key: string): Promise<string> {
  return getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket, Key: key, ContentType: "video/mp4" }), {
    expiresIn: SIGNED_URL_EXPIRES_SECONDS,
  });
}

let cachedDeps: VideosRenderDeps | undefined;

function getDefaultDeps(): VideosRenderDeps {
  if (cachedDeps) return cachedDeps;
  const config = loadConfig(process.env, {
    [EnvKey.VideoTableName]: { required: true },
    [EnvKey.AssetsBucket]: { required: true },
  });
  const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const s3 = createSigningClient();
  const bucket = config[EnvKey.AssetsBucket];
  const videoTable = config[EnvKey.VideoTableName];

  cachedDeps = {
    getVideo: async (channelId, videoId) => {
      const res = await doc.send(
        new GetCommand({
          TableName: videoTable,
          Key: { channelId, id: videoId },
        }),
      );
      if (!res.Item || typeof res.Item.status !== "string" || typeof res.Item.attempt !== "number") {
        return null;
      }
      return { status: res.Item.status, attempt: res.Item.attempt };
    },
    readManifest: async (manifestKey) => {
      try {
        const res = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: manifestKey }));
        const text = await res.Body!.transformToString();
        const checked = ManifestShapeSchema.safeParse(parseJsonValue(text));
        return checked.success ? checked.data : null;
      } catch (error) {
        if (typeof error === "object" && error !== null && "name" in error && error.name === "NoSuchKey") {
          return null;
        }
        throw error;
      }
    },
    signGet: (key) =>
      getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket, Key: key }), {
        expiresIn: SIGNED_URL_EXPIRES_SECONDS,
      }),
    signPut: (key) => signUploadUrl(s3, bucket, key),
  };
  return cachedDeps;
}

// Composition root for vf-[dev-]videos-render (invoked by the render worker machine only)
export const handler = createLayerHandler({
  "render.inputs": async (payload, ctx) => {
    try {
      return await handleVideosRenderOp("render.inputs", payload ?? {}, ctx, getDefaultDeps());
    } catch (error) {
      logger.error(error instanceof Error ? error : new Error(String(error)), { op: "render.inputs" });
      return err("Upstream", error instanceof Error ? error.message : "Failed to handle render.inputs");
    }
  },
  "render.outputUrl": async (payload, ctx) => {
    try {
      return await handleVideosRenderOp("render.outputUrl", payload ?? {}, ctx, getDefaultDeps());
    } catch (error) {
      logger.error(error instanceof Error ? error : new Error(String(error)), { op: "render.outputUrl" });
      return err("Upstream", error instanceof Error ? error.message : "Failed to handle render.outputUrl");
    }
  },
});
