// Shared JSON value type
import type { JsonValue } from "@vf/shared";

// Camera moves of an image scene, in the order used to fill gaps
export const MOTIONS = ["zoom_in", "zoom_out", "pan_left", "pan_right"] as const;
export type Motion = (typeof MOTIONS)[number];

// A suggested motion; anything unknown is dropped
export function parseMotion(raw: JsonValue | undefined): Motion | undefined {
  return MOTIONS.find((motion) => motion === raw);
}

// One motion per scene: a missing or repeated one takes the next after its predecessor
export function resolveMotions(wanted: Array<Motion | undefined>): Motion[] {
  const motions: Motion[] = [];
  for (const motion of wanted) {
    const previous = motions.at(-1);
    if (motion && motion !== previous) {
      motions.push(motion);
      continue;
    }
    const next = previous ? (MOTIONS.indexOf(previous) + 1) % MOTIONS.length : 0;
    motions.push(MOTIONS[next]!);
  }
  return motions;
}

// Motion of each scene of a video: only images move, so clips neither get nor influence one
export function resolveSceneMotions(
  scenes: Array<{ visual: "image" | "video"; motion?: Motion }>,
): Array<Motion | undefined> {
  const moves = resolveMotions(scenes.filter((scene) => scene.visual === "image").map((scene) => scene.motion));
  let next = 0;
  return scenes.map((scene) => (scene.visual === "image" ? moves[next++] : undefined));
}
