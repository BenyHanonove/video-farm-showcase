// Shared id validation
import { isValidUlid } from "@vf/shared";

// S3 key layout (D7): work/ holds intermediate artifacts, videos/ keeps the thumbnail and the final render
export type WorkFile = "research.json" | "script.json" | "scenes.json" | "manifest.json";

// Ids are Crockford ULIDs; anything else must never reach a key
export function isSafeId(id: string): boolean {
  return isValidUlid(id);
}

// Prefix of every intermediate artifact of one video
export function workPrefix(channelId: string, videoId: string): string {
  return `work/${channelId}/${videoId}`;
}

// Key of one intermediate JSON artifact
export function workKey(channelId: string, videoId: string, file: WorkFile): string {
  return `${workPrefix(channelId, videoId)}/${file}`;
}

// Kept thumbnail key
export function thumbKey(channelId: string, videoId: string): string {
  return `videos/${channelId}/${videoId}/thumb.png`;
}

// Kept final render key
export function finalVideoKey(channelId: string, videoId: string): string {
  return `videos/${channelId}/${videoId}/render/final.mp4`;
}
