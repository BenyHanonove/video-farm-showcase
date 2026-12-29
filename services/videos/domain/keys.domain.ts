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

// Key of one saved part of a script revision
export function draftKey(channelId: string, videoId: string, revision: number, name: string): string {
  return `${workPrefix(channelId, videoId)}/draft-r${revision}/${name}.json`;
}

// Kept thumbnail key
export function thumbKey(channelId: string, videoId: string): string {
  return `videos/${channelId}/${videoId}/thumb.png`;
}

// Key of a thumbnail drawn from the chat; the one it replaces stays for undo
export function chatThumbKey(channelId: string, videoId: string, pictureId: string): string {
  return `videos/${channelId}/${videoId}/thumb-${pictureId}.png`;
}

// Kept final render key
export function finalVideoKey(channelId: string, videoId: string): string {
  return `videos/${channelId}/${videoId}/render/final.mp4`;
}

// ARN of the build execution of one attempt; its name is deterministic, so the ARN is known before it starts
export function executionArnOf(stateMachineArn: string, videoId: string, attempt: number): string {
  return `${stateMachineArn.replace(":stateMachine:", ":execution:")}:${videoId}-${attempt}`;
}

// Longest title used in a file name
const MAX_NAME_CHARS = 100;

// A title as a file or folder name, in any language; the fallback when nothing usable is left
export function videoFileName(title: string | undefined, fallback: string): string {
  const cleaned = (title ?? "").replace(/[\p{Cc}/\\:*?"<>|]+/gu, " ").replace(/\s+/g, " ");
  const capped = Array.from(cleaned.trim()).slice(0, MAX_NAME_CHARS).join("");
  // No leading or trailing dots and spaces: file systems hide or reject them
  return capped.replace(/^[. ]+|[. ]+$/g, "") || fallback;
}

// Content-Disposition that names a saved file and still lets the browser play it
export function attachmentName(fileName: string): string {
  const ascii = fileName.replace(/[^\x20-\x7e]|["\\]/g, "_");
  const encoded = encodeURIComponent(fileName).replace(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  return `inline; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
