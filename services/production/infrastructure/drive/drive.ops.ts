// Shared env keys, stage resolver, response helper, and error types
import { EnvKey, NotImplementedError, err, ok, requireStage, type LayerResponse, type Stage } from "@vf/shared";

// Domain ID validation
import { isSafeId } from "@vf/production/domain/keys.domain";

// Default 8 MB chunk size for Google Drive resumable uploads
export const DRIVE_CHUNK_BYTES = 8 * 1024 * 1024;

export interface ByteRange {
  start: number;
  end: number;
}

// Compute inclusive byte ranges for resumable Google Drive uploads
export function buildDriveUploadChunks(
  totalBytes: number,
  chunkSize: number = DRIVE_CHUNK_BYTES,
): ByteRange[] {
  if (totalBytes <= 0) return [];
  const ranges: ByteRange[] = [];
  for (let start = 0; start < totalBytes; start += chunkSize) {
    ranges.push({
      start,
      end: Math.min(totalBytes - 1, start + chunkSize - 1),
    });
  }
  return ranges;
}

// Archive final video metadata placeholder in dev fixture mode; fails loudly in live
export async function uploadFromS3Fixture(
  input: {
    channelId: string;
    videoId: string;
  },
  stage: Stage = requireStage(process.env[EnvKey.Stage]),
): Promise<LayerResponse<{ fileId: string; folderId: string; webViewLink: string; source: "fixture" }>> {
  if (stage === "live") {
    throw new NotImplementedError("Drive archive not implemented");
  }
  if (!isSafeId(input.channelId) || !isSafeId(input.videoId)) {
    return err("Validation", "Invalid channelId or videoId");
  }
  return ok({
    folderId: `mock-folder-${input.channelId}`,
    fileId: `mock-file-${input.videoId}`,
    webViewLink: `https://drive.google.com/file/d/mock-file-${input.videoId}/view`,
    source: "fixture",
  });
}
