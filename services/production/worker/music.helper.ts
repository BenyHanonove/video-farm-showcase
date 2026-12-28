// Node built-ins for hashing and the downloaded file
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";

// S3 commands for the music folder
import { GetObjectCommand, ListObjectsV2Command, type S3Client } from "@aws-sdk/client-s3";

// Shared logger and the MP3 check
import { logger } from "@vf/shared";
import { MAX_MEDIA_BYTES, sniffAudio } from "@vf/production/worker/manifest.validation";

const MUSIC_PREFIX = "music/";
const MUSIC_KEY_RE = /^music\/[^/]+\.mp3$/i;

// One track per video, the same on every retry
export function pickMusicKey(keys: string[], videoId: string): string | undefined {
  const tracks = keys.filter((key) => MUSIC_KEY_RE.test(key)).sort();
  if (tracks.length === 0) return undefined;
  return tracks[createHash("sha256").update(videoId).digest().readUInt32BE(0) % tracks.length];
}

// Download this video's track. No files or any failure means no music, never a failed render
export async function fetchMusic(input: {
  s3: Pick<S3Client, "send">;
  bucket: string;
  videoId: string;
  destPath: string;
  // Rejects when the file has no readable duration (looping such a file would never end)
  probe: (path: string) => Promise<number>;
}): Promise<string | undefined> {
  try {
    const list = await input.s3.send(new ListObjectsV2Command({ Bucket: input.bucket, Prefix: MUSIC_PREFIX }));
    const key = pickMusicKey((list.Contents ?? []).map((object) => object.Key ?? ""), input.videoId);
    if (!key) return undefined;
    const res = await input.s3.send(new GetObjectCommand({ Bucket: input.bucket, Key: key }));
    if ((res.ContentLength ?? 0) > MAX_MEDIA_BYTES) throw new Error(`Validation: ${key} exceeds ${MAX_MEDIA_BYTES} bytes`);
    const bytes = await res.Body!.transformToByteArray();
    if (bytes.byteLength > MAX_MEDIA_BYTES || !sniffAudio(bytes)) {
      throw new Error(`Validation: ${key} is not a usable MP3`);
    }
    writeFileSync(input.destPath, bytes);
    await input.probe(input.destPath);
    return input.destPath;
  } catch (err) {
    logger.error(err instanceof Error ? err : new Error(String(err)), { stage: "fetchMusic" });
    return undefined;
  }
}
