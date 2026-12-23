// Node hashing (infrastructure only)
import { createHash } from "node:crypto";

// Work prefix builder from the domain
import { workPrefix } from "@vf/production/domain/keys.domain";

const EXTENSIONS = { image: "png", video: "mp4", tts: "mp3" } as const;

// Content-hashed scene asset key: a changed prompt or narration yields a new key, an unchanged scene is reused
export function sceneAssetKey(
  channelId: string,
  videoId: string,
  scene: { no: number; visualPrompt: string; speech: string },
  kind: "image" | "video" | "tts",
): string {
  const source = kind === "tts" ? scene.speech : scene.visualPrompt;
  const hash8 = createHash("sha256").update(source).digest("hex").slice(0, 8);
  const no = String(scene.no).padStart(3, "0");
  return `${workPrefix(channelId, videoId)}/assets/${no}-${hash8}.${EXTENSIONS[kind]}`;
}
