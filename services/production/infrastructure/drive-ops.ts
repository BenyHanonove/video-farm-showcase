// Shared response helper
import { ok, type LayerResponse } from "@vf/shared";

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

// Archive final video metadata placeholder when Drive OAuth secret is not linked in dev
export async function uploadFromS3Stub(input: {
  channelId: string;
  videoId: string;
}): Promise<LayerResponse<{ fileId: string; folderId: string; webViewLink: string }>> {
  return ok({
    folderId: `mock-folder-${input.channelId}`,
    fileId: `mock-file-${input.videoId}`,
    webViewLink: `https://drive.google.com/file/d/mock-file-${input.videoId}/view`,
  });
}
