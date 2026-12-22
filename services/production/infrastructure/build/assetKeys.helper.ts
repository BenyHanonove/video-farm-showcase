// Node hashing (infrastructure only)
import { createHash } from "node:crypto";

// Work prefix builder from the domain
import { workPrefix } from "@vf/production/domain/keys.domain";

// Content-hashed scene asset key: a changed prompt or narration yields a new key, an unchanged scene is reused
export function sceneAssetKey(
  channelId: string,
  videoId: string,
  scene: { no: number; imagePrompt: string; narration: string },
  kind: "image" | "tts",
): string {
  const source = kind === "image" ? scene.imagePrompt : scene.narration;
  const hash8 = createHash("sha256").update(source).digest("hex").slice(0, 8);
  const no = String(scene.no).padStart(3, "0");
  return `${workPrefix(channelId, videoId)}/assets/${no}-${hash8}.${kind === "image" ? "png" : "mp3"}`;
}
