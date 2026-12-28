// Shared JSON value type
import type { JsonValue } from "@vf/shared";

// Domain key rules, motion names and overlay text sanitizer
import { isSafeId, workKey } from "@vf/production/domain/keys.domain";
import { parseMotion, type Motion } from "@vf/production/domain/motion.domain";
import { sanitizeOverlayText } from "@vf/production/worker/ffmpegArgs.helper";

export const MAX_SCENES = 120;
export const MAX_MEDIA_BYTES = 25 * 1024 * 1024;
// Same ceiling as the provider's clip download
export const MAX_CLIP_BYTES = 100 * 1024 * 1024;

export type ValidManifestScene = {
  no: number;
  audioKey: string;
  durationSec: number;
  overlayText: string;
  motion?: Motion;
  pause?: true;
} & ({ visual: "image"; imageKey: string } | { visual: "video"; clipKey: string });

export interface ValidManifest {
  channelId: string;
  videoId: string;
  scenes: ValidManifestScene[];
}

// Strictly validate a parsed render manifest against the expected manifest key
export function validateManifest(
  raw: JsonValue,
  expected: { manifestKey: string },
): { ok: true; value: ValidManifest } | { ok: false; reason: string } {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return { ok: false, reason: "manifest must be a JSON object" };
  }

  const channelId = raw.channelId;
  if (typeof channelId !== "string" || !isSafeId(channelId)) {
    return { ok: false, reason: "invalid channelId" };
  }

  const videoId = raw.videoId;
  if (typeof videoId !== "string" || !isSafeId(videoId)) {
    return { ok: false, reason: "invalid videoId" };
  }

  const expectedKey = workKey(channelId, videoId, "manifest.json");
  if (expected.manifestKey !== expectedKey) {
    return { ok: false, reason: "manifestKey does not match channelId/videoId" };
  }

  const scenesRaw = raw.scenes;
  if (!Array.isArray(scenesRaw) || scenesRaw.length === 0 || scenesRaw.length > MAX_SCENES) {
    return { ok: false, reason: `scenes must be a non-empty array of at most ${MAX_SCENES} items` };
  }

  const imageKeyRe = new RegExp(`^work/${channelId}/${videoId}/assets/\\d{3}-[0-9a-f]{8}\\.png$`);
  const clipKeyRe = new RegExp(`^work/${channelId}/${videoId}/assets/\\d{3}-[0-9a-f]{8}\\.mp4$`);
  const audioKeyRe = new RegExp(`^work/${channelId}/${videoId}/assets/\\d{3}-[0-9a-f]{8}\\.mp3$`);

  const scenes: ValidManifestScene[] = [];
  let prevNo = 0;

  for (let i = 0; i < scenesRaw.length; i++) {
    const item = scenesRaw[i];
    if (typeof item !== "object" || item === null || Array.isArray(item)) {
      return { ok: false, reason: `scenes[${i}] must be an object` };
    }

    const no = item.no;
    if (typeof no !== "number" || !Number.isInteger(no) || no < 1 || no > MAX_SCENES || no <= prevNo) {
      return { ok: false, reason: `scenes[${i}].no must be a unique ascending integer in 1..${MAX_SCENES}` };
    }
    prevNo = no;

    const visual = item.visual ?? "image";
    if (visual !== "image" && visual !== "video") {
      return { ok: false, reason: `scenes[${i}].visual is invalid` };
    }
    const mediaField = visual === "image" ? "imageKey" : "clipKey";
    const mediaKey = item[mediaField];
    const mediaKeyRe = visual === "image" ? imageKeyRe : clipKeyRe;
    if (typeof mediaKey !== "string" || mediaKey.includes("..") || !mediaKeyRe.test(mediaKey)) {
      return { ok: false, reason: `scenes[${i}].${mediaField} is invalid` };
    }

    const audioKey = item.audioKey;
    if (typeof audioKey !== "string" || audioKey.includes("..") || !audioKeyRe.test(audioKey)) {
      return { ok: false, reason: `scenes[${i}].audioKey is invalid` };
    }

    const durationSec = item.durationSec;
    if (typeof durationSec !== "number" || !Number.isFinite(durationSec) || durationSec < 1 || durationSec > 120) {
      return { ok: false, reason: `scenes[${i}].durationSec must be finite in 1..120` };
    }

    const overlayRaw = item.overlayText;
    if (overlayRaw !== undefined && typeof overlayRaw !== "string") {
      return { ok: false, reason: `scenes[${i}].overlayText must be a string` };
    }

    // An unknown motion is only a suggestion lost, not a broken manifest
    const motion = parseMotion(item.motion);

    scenes.push({
      no,
      ...(visual === "image" ? { visual, imageKey: mediaKey } : { visual, clipKey: mediaKey }),
      audioKey,
      durationSec,
      overlayText: sanitizeOverlayText(overlayRaw),
      ...(motion ? { motion } : {}),
      ...(item.pause === true ? { pause: true as const } : {}),
    });
  }

  return { ok: true, value: { channelId, videoId, scenes } };
}

// Identify PNG or JPEG images via magic bytes
export function sniffImage(bytes: Uint8Array): "png" | "jpeg" | null {
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return "png";
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return "jpeg";
  }
  return null;
}

// Local scene image name: ffmpeg picks the image2 decoder by extension, so it must match the bytes
export function imageFileName(no: number, bytes: Uint8Array): string | null {
  const kind = sniffImage(bytes);
  if (!kind) return null;
  return `${no}.${kind === "png" ? "png" : "jpg"}`;
}

// Identify an MP4 clip by its leading ftyp box
export function sniffVideo(bytes: Uint8Array): "mp4" | null {
  return bytes.length >= 8 && String.fromCharCode(...bytes.subarray(4, 8)) === "ftyp" ? "mp4" : null;
}

// Identify MP3 audio via ID3 header or MPEG frame sync
export function sniffAudio(bytes: Uint8Array): "mp3" | null {
  if (bytes.length >= 3 && bytes[0] === 0x49 && bytes[1] === 0x44 && bytes[2] === 0x33) {
    return "mp3";
  }
  if (bytes.length >= 2 && bytes[0] === 0xff && (bytes[1]! & 0xe0) === 0xe0) {
    return "mp3";
  }
  return null;
}
