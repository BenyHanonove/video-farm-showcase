// Shared id validation
import { isValidUlid } from "@vf/shared";

// Ids are Crockford ULIDs; anything else must never reach a key
export function isSafeId(id: string): boolean {
  return isValidUlid(id);
}

// Prefix of every intermediate artifact of one video in the videos bucket
export function workPrefix(channelId: string, videoId: string): string {
  return `work/${channelId}/${videoId}`;
}

// Key of one intermediate JSON artifact in the videos bucket
export function workKey(channelId: string, videoId: string, file: "manifest.json"): string {
  return `${workPrefix(channelId, videoId)}/${file}`;
}

// Kept final render key in the videos bucket
export function finalVideoKey(channelId: string, videoId: string): string {
  return `videos/${channelId}/${videoId}/render/final.mp4`;
}
