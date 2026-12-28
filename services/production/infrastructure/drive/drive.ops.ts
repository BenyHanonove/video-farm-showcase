// External AWS SDK clients and Zod
import { GetObjectCommand, HeadObjectCommand, type S3Client } from "@aws-sdk/client-s3";
import { GetSecretValueCommand, type SecretsManagerClient } from "@aws-sdk/client-secrets-manager";
import { z } from "zod";

// Shared response helpers, typed failure and JSON parsing
import { defineDynamoTable, DomainException, err, logger, ok, parseJsonValue, type LayerResponse, type Stage } from "@vf/shared";

// Runtime CQRS clients
import { DynamoReadModel, type DynamoReadClient, type DynamoWriteClient } from "@vf/runtime";

// Domain keys and video types
import { finalVideoKey, isSafeId, thumbKey, workKey } from "@vf/production/domain/keys.domain";
import type { DriveUpload, VideoRecordContract } from "@vf/production/domain/production.contract";
import { ARCHIVABLE_STATUSES, type RawScene } from "@vf/production/domain/video.domain";

// Video writes, scene asset keys and the Drive API client
import { sceneAssetKey } from "@vf/production/infrastructure/build/assetKeys.helper";
import { createDriveClient, DriveCredentialsSchema, type DriveClient, type DriveCredentials } from "@vf/production/infrastructure/drive/driveClient.ops";
import { getVideoRecordByKey } from "@vf/production/infrastructure/video/read.repository";
import { acquireDriveLease, releaseDriveLease, saveDriveUpload } from "@vf/production/infrastructure/video/write.repository";

// Drive accepts chunks in multiples of 256 KiB
export const DRIVE_CHUNK_BYTES = 8 * 1024 * 1024;

// Uploading stops here and continues in the next call; three calls fit in one run of the archive job
const CALL_BUDGET_MS = 200_000;
// Longer than the infrastructure Lambda can live, so an expired lease has no owner
const LEASE_MS = 10 * 60_000;
const MAX_SESSIONS_PER_FILE = 3;
const MAX_CHUNK_FAILURES = 3;
const RETRY_DELAY_MS = 2_000;

const ROOT_FOLDER = "Video Farm";
const FINAL_NAME = "final.mp4";

export interface DriveDeps {
  doc: DynamoReadClient & DynamoWriteClient;
  s3: S3Client;
  videoTable: string;
  channelTable: string;
  assetsBucket: string;
  fetch: typeof fetch;
  readSecret: () => Promise<string | undefined>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

// Channel name only (cross-service read)
const ChannelNameTableSchema = defineDynamoTable({
  logicalName: "ChannelRead",
  hashKey: "owner",
  rangeKey: "id",
  recordSchema: z.object({ name: z.string().optional() }).passthrough(),
  buildKey: (key: { owner: string; id: string }) => ({ owner: key.owner, id: key.id }),
});

export function driveSecretName(stage: Stage): string {
  return `vf/${stage}/drive/refresh-token`;
}

// Read the Drive secret; undefined while the owner has not linked Drive
export function createDriveSecretReader(client: SecretsManagerClient, stage: Stage): () => Promise<string | undefined> {
  return async () => {
    try {
      return (await client.send(new GetSecretValueCommand({ SecretId: driveSecretName(stage) }))).SecretString;
    } catch (error) {
      if (error instanceof Error && error.name === "ResourceNotFoundException") return undefined;
      // The role may read only the full secret ARN, so a secret that does not exist yet is answered with a denial
      if (error instanceof Error && error.name === "AccessDeniedException") {
        logger.warn("Drive secret is missing or not readable; treating Drive as not linked", { secret: driveSecretName(stage) });
        return undefined;
      }
      throw error;
    }
  };
}

// Anything but the complete JSON secret counts as not linked
function parseCredentials(raw: string | undefined): DriveCredentials | undefined {
  if (!raw) return undefined;
  try {
    return DriveCredentialsSchema.safeParse(parseJsonValue(raw)).data;
  } catch {
    return undefined;
  }
}

interface SourceObject {
  etag: string;
  size: number;
  contentType: string;
}

// Describe an S3 object; missing and empty objects read as absent
async function headSource(deps: DriveDeps, key: string): Promise<SourceObject | undefined> {
  try {
    const head = await deps.s3.send(new HeadObjectCommand({ Bucket: deps.assetsBucket, Key: key }));
    if (!head.ETag || !head.ContentLength) return undefined;
    return { etag: head.ETag, size: head.ContentLength, contentType: head.ContentType ?? "application/octet-stream" };
  } catch (error) {
    if (error instanceof Error && (error.name === "NotFound" || error.name === "NoSuchKey")) return undefined;
    throw error;
  }
}

// Read one chunk of the exact object version that was described
async function readChunk(deps: DriveDeps, key: string, source: SourceObject, start: number): Promise<Uint8Array<ArrayBuffer>> {
  const end = Math.min(source.size, start + DRIVE_CHUNK_BYTES) - 1;
  const res = await deps.s3.send(
    new GetObjectCommand({ Bucket: deps.assetsBucket, Key: key, Range: `bytes=${start}-${end}`, IfMatch: source.etag }),
  );
  return new Uint8Array(await res.Body!.transformToByteArray());
}

interface ArchiveFile {
  name: string;
  key: string;
}

// Files of one video in upload order: the video first, so its link is saved as early as possible
async function listArchiveFiles(deps: DriveDeps, video: VideoRecordContract): Promise<ArchiveFile[]> {
  const { channelId, id: videoId } = video;
  const files: ArchiveFile[] = [
    { name: FINAL_NAME, key: finalVideoKey(channelId, videoId) },
    { name: "thumb.png", key: video.package?.thumbKey ?? thumbKey(channelId, videoId) },
    { name: "script.json", key: workKey(channelId, videoId, "script.json") },
  ];
  const scenesKey = workKey(channelId, videoId, "scenes.json");
  if (!(await headSource(deps, scenesKey))) return files;
  const res = await deps.s3.send(new GetObjectCommand({ Bucket: deps.assetsBucket, Key: scenesKey }));
  const scenes = JSON.parse(await res.Body!.transformToString()) as RawScene[];
  for (const scene of scenes) {
    const base = `scene-${String(scene.no).padStart(3, "0")}`;
    const visual = scene.visual === "video" ? "video" : "image";
    files.push(
      { name: `${base}.${visual === "video" ? "mp4" : "png"}`, key: sceneAssetKey(channelId, videoId, scene, visual) },
      { name: `${base}.mp3`, key: sceneAssetKey(channelId, videoId, scene, "tts") },
    );
  }
  return files;
}

// The folder used before while it still exists, otherwise Video Farm/<channel>/<videoId>
async function resolveFolder(deps: DriveDeps, drive: DriveClient, video: VideoRecordContract): Promise<string> {
  const saved = video.driveUpload?.folderId;
  if (saved && (await drive.folderExists(saved))) return saved;
  const channel = await new DynamoReadModel(deps.doc, deps.channelTable, ChannelNameTableSchema).get({ owner: video.owner, id: video.channelId });
  if (!channel.ok) throw new DomainException(channel.error.type, channel.error.message);
  const channelName = channel.data?.name?.replaceAll("/", "-").trim() || video.channelId;
  const root = await drive.findOrCreateFolder(ROOT_FOLDER);
  return drive.findOrCreateFolder(video.id, await drive.findOrCreateFolder(channelName, root));
}

const sleepOf = (deps: DriveDeps) => deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));

interface UploadRun {
  drive: DriveClient;
  progress: DriveUpload;
  save: (fileId?: string) => Promise<void>;
  outOfTime: () => boolean;
}

// Upload one file through its saved session; false when the call's time is used up first
async function uploadFile(deps: DriveDeps, run: UploadRun, file: ArchiveFile, source: SourceObject): Promise<boolean> {
  const { drive, progress } = run;
  const sleep = sleepOf(deps);
  const resumed = progress.session?.name === file.name && progress.session.etag === source.etag;
  let sessionUri = resumed ? progress.session?.uri : undefined;
  // Unknown until Drive says how much it has
  let offset: number | undefined;
  let sessions = 0;
  let failures = 0;

  for (;;) {
    if (sessionUri === undefined) {
      sessions += 1;
      if (sessions > MAX_SESSIONS_PER_FILE) throw new DomainException("Upstream", "Google Drive keeps dropping the upload");
      const fileId = progress.files[file.name]?.id;
      sessionUri = await drive.startUpload({
        name: file.name,
        folderId: progress.folderId,
        size: source.size,
        contentType: source.contentType,
        ...(fileId ? { fileId } : {}),
      });
      progress.session = { name: file.name, etag: source.etag, uri: sessionUri };
      await run.save();
      offset = 0;
    }

    const state = offset === undefined
      ? await drive.queryUpload(sessionUri, source.size)
      : await drive.sendChunk(sessionUri, offset, source.size, await readChunk(deps, file.key, source, offset));

    if (state.kind === "done") {
      progress.files[file.name] = { id: state.fileId, etag: source.etag };
      delete progress.session;
      await run.save(file.name === FINAL_NAME ? state.fileId : undefined);
      return true;
    }
    if (state.kind === "expired") {
      sessionUri = undefined;
      continue;
    }
    if (state.kind === "partial" && offset === undefined) {
      offset = state.offset;
    } else if (state.kind === "partial" && offset !== undefined && state.offset > offset) {
      failures = 0;
      offset = state.offset;
    } else {
      // Only an accepted chunk clears the count, so the loop always ends
      failures += 1;
      if (failures > MAX_CHUNK_FAILURES) throw new DomainException("Upstream", "Google Drive is not accepting the upload");
      await sleep(RETRY_DELAY_MS * failures);
      offset = undefined;
    }
    if (run.outOfTime()) return false;
  }
}

// Upload whatever changed since the last archive
async function uploadChanges(deps: DriveDeps, credentials: DriveCredentials, video: VideoRecordContract, lease: number): Promise<LayerResponse<{ pending: boolean }>> {
  const now = deps.now ?? Date.now;
  const deadline = now() + CALL_BUDGET_MS;
  const files = await listArchiveFiles(deps, video);
  if (!(await headSource(deps, finalVideoKey(video.channelId, video.id)))) return err("Conflict", "Video has no rendered file");

  const drive = createDriveClient(deps.fetch, credentials, sleepOf(deps));
  const folderId = await resolveFolder(deps, drive, video);
  const progress: DriveUpload = video.driveUpload?.folderId === folderId ? video.driveUpload : { folderId, files: {} };
  const save = async (fileId?: string) => {
    const link = fileId ? { fileId, folderId, webViewLink: `https://drive.google.com/file/d/${fileId}/view` } : undefined;
    const saved = await saveDriveUpload(deps.doc, deps.videoTable, video, { lease, progress, ...(link ? { link } : {}) });
    if (!saved.ok) throw new DomainException(saved.error.type, saved.error.message);
  };
  const run: UploadRun = { drive, progress, save, outOfTime: () => now() >= deadline };

  for (const file of files) {
    const source = await headSource(deps, file.key);
    // Working files expire, so a missing one is left out
    if (!source || progress.files[file.name]?.etag === source.etag) continue;
    if (!(await uploadFile(deps, run, file, source))) return ok({ pending: true });
    if (run.outOfTime()) return ok({ pending: true });
  }
  return ok({ pending: false });
}

// Copy a finished video to the owner's Drive, a time slice per call; call again while pending
export async function archiveVideo(
  deps: DriveDeps,
  input: { channelId: string; videoId: string },
): Promise<LayerResponse<{ pending: boolean; skipped?: boolean }>> {
  if (!isSafeId(input.channelId) || !isSafeId(input.videoId)) return err("Validation", "Invalid channelId or videoId");
  const credentials = parseCredentials(await deps.readSecret());
  if (!credentials) {
    logger.info("Drive is not linked; archive skipped", { videoId: input.videoId });
    return ok({ pending: false, skipped: true });
  }

  // One run at a time, only on a finished video: two runs would create every file twice
  const key = { channelId: input.channelId, id: input.videoId };
  const now = (deps.now ?? Date.now)();
  const lease = now + LEASE_MS;
  const leased = await acquireDriveLease(deps.doc, deps.videoTable, key, { now, until: lease });
  if (!leased.ok) {
    if (leased.error.type !== "Conflict") return leased;
    // A finished video refused the lease only because another run holds it: that is not done yet, so the caller hears about it
    const video = await getVideoRecordByKey(deps.doc, deps.videoTable, key.channelId, key.id);
    if (!video.ok) return video;
    if (video.data && ARCHIVABLE_STATUSES.includes(video.data.status)) return err("Conflict", "Another archive run is working on this video");
    logger.info("Video is not finished; archive skipped", { videoId: input.videoId });
    return ok({ pending: false, skipped: true });
  }
  try {
    return await uploadChanges(deps, credentials, leased.data, lease);
  } catch (error) {
    if (error instanceof DomainException) return err(error.type, error.message);
    throw error;
  } finally {
    await releaseDriveLease(deps.doc, deps.videoTable, key, lease);
  }
}
