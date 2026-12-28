// Silence before a reveal
export const PAUSE_SEC = 0.6;
// At most one pause for this many scenes
const SCENES_PER_PAUSE = 8;

// Keep the pauses the rules allow: never on the first scene or on two neighbours, earliest first up to the cap
export function limitPauses<T extends { pause?: boolean }>(scenes: T[]): T[] {
  let left = Math.ceil(scenes.length / SCENES_PER_PAUSE);
  let previousKept = false;
  return scenes.map((scene, index) => {
    const keep = scene.pause === true && index > 0 && !previousKept && left > 0;
    previousKept = keep;
    if (keep) left -= 1;
    if (keep || scene.pause === undefined) return scene;
    const copy = { ...scene };
    delete copy.pause;
    return copy;
  });
}
