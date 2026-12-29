// External AWS SDK clients
import { GetObjectCommand, HeadObjectCommand, type S3Client } from "@aws-sdk/client-s3";

// Shared response helpers and typed failure
import { DomainException, err, logger, ok, type LayerResponse, type RequestContext, type Stage } from "@vf/shared";

// Runtime CQRS and cross-service Lambda client types
import type {
  DynamoReadClient,
  DynamoWriteClient,
  LambdaSendClient,
} from "@vf/runtime";

// Domain keys and video types
import { finalVideoKey, isSafeId, thumbKey, videoFileName, workKey } from "@vf/videos/domain/keys.domain";
import type { DriveUpload, VideoRecordContract } from "@vf/videos/domain/videos.contract";
import { ARCHIVABLE_STATUSES, type RawScene } from "@vf/videos/domain/video.domain";

// Video writes, scene asset keys, upstream service callers and the Drive API client
import { sceneAssetKey } from "@vf/videos/infrastructure/build/assetKeys.helper";
import { createDriveClient, type DriveClient } from "@vf/videos/infrastructure/drive/driveClient.ops";
import { fetchDriveAccessToken, getOwnedChannel } from "@vf/videos/infrastructure/upstream/upstream.ops";
import { getVideoRecordByKey } from "@vf/videos/infrastructure/video/read.repository";
import { acquireDriveLease, releaseDriveLease, saveDriveUpload } from "@vf/videos/infrastructure/video/write.repository";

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
  assetsBucket: string;
  fetch: typeof fetch;
  stage: Stage;
  lambda?: LambdaSendClient;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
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
  // Fixed per file, so a renamed video still replaces its own Drive files
  name: string;
  // What the owner sees in Drive, when it differs
  driveName?: string;
  key: string;
}

// Files of one video in upload order: the video first, so its link is saved as early as possible
async function listArchiveFiles(deps: DriveDeps, video: VideoRecordContract): Promise<ArchiveFile[]> {
  const { channelId, id: videoId } = video;
  const title = videoFileName(video.package?.title, "");
  const files: ArchiveFile[] = [
    { name: FINAL_NAME, key: finalVideoKey(channelId, videoId), ...(title ? { driveName: `${title}.mp4` } : {}) },
    {
      name: "thumb.png",
      key: video.package?.thumbKey ?? thumbKey(channelId, videoId),
      ...(title ? { driveName: `${title} - thumbnail.png` } : {}),
    },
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

// Title and build date, so two videos with one title stay apart; the id when there is no title
function folderName(video: VideoRecordContract): string {
  const title = videoFileName(video.package?.title, "");
  return title ? `${title} (${new Date(video.createdAt).toISOString().slice(0, 10)})` : video.id;
}

// The folder used before while it still exists, otherwise Video Farm/<channel>/<title (date)>
async function resolveFolder(deps: DriveDeps, drive: DriveClient, video: VideoRecordContract): Promise<string> {
  const saved = video.driveUpload?.folderId;
  if (saved && (await drive.folderExists(saved))) return saved;
  const ctx: RequestContext = { requestId: `archive-${video.id}`, ownerId: video.owner, stage: deps.stage };
  const channel = await getOwnedChannel(deps.lambda, deps.stage, video.channelId, ctx);
  if (!channel.ok) throw new DomainException(channel.error.type, channel.error.message);
  const channelName = channel.data.name.replaceAll("/", "-").trim() || video.channelId;
  const root = await drive.findOrCreateFolder(ROOT_FOLDER);
  return drive.findOrCreateFolder(folderName(video), await drive.findOrCreateFolder(channelName, root));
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
        name: file.driveName ?? file.name,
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
async function uploadChanges(deps: DriveDeps, accessToken: string, video: VideoRecordContract, lease: number): Promise<LayerResponse<{ pending: boolean }>> {
  const now = deps.now ?? Date.now;
  const deadline = now() + CALL_BUDGET_MS;
  const files = await listArchiveFiles(deps, video);
  if (!(await headSource(deps, finalVideoKey(video.channelId, video.id)))) return err("Conflict", "Video has no rendered file");

  const drive = createDriveClient(deps.fetch, accessToken, sleepOf(deps));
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
): Promise<LayerResponse<{ pending: boolean; skipped?: boolean; reason?: string }>> {
  if (!isSafeId(input.channelId) || !isSafeId(input.videoId)) return err("Validation", "Invalid channelId or videoId");
  // The video says whose Drive it goes to
  const found = await getVideoRecordByKey(deps.doc, deps.videoTable, input.channelId, input.videoId);
  if (!found.ok) return found;
  if (!found.data) {
    logger.info("Video does not exist; archive skipped", { videoId: input.videoId });
    return ok({ pending: false, skipped: true, reason: "Video does not exist" });
  }
  const tokenCtx: RequestContext = { requestId: `archive-${input.videoId}`, ownerId: found.data.owner, stage: deps.stage };
  const tokenRes = await fetchDriveAccessToken(deps.lambda, deps.stage, tokenCtx);
  // Any drive-token failure (not connected, invalid_grant, or Upstream) skips archive so the video still succeeds
  if (!tokenRes.ok) {
    logger.warn("Drive access token unavailable; archive skipped", { videoId: input.videoId, type: tokenRes.error.type, reason: tokenRes.error.message });
    return ok({ pending: false, skipped: true, reason: tokenRes.error.message });
  }
  if (!tokenRes.data.connected) {
    logger.info("Drive is not linked; archive skipped", { videoId: input.videoId });
    return ok({ pending: false, skipped: true, reason: "Google Drive is not connected" });
  }
  const accessToken = tokenRes.data.accessToken;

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
    return ok({ pending: false, skipped: true, reason: "Video is not finished" });
  }
  try {
    return await uploadChanges(deps, accessToken, leased.data, lease);
  } catch (error) {
    if (error instanceof DomainException) return err(error.type, error.message);
    throw error;
  } finally {
    await releaseDriveLease(deps.doc, deps.videoTable, key, lease);
  }
}
