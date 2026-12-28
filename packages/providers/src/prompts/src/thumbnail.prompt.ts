// Image models get a short, concrete brief: long inputs are cut so the rules always survive
const MAX_STYLE_CHARS = 600;
const MAX_HOOK_CHARS = 300;
const MAX_NOTE_CHARS = 500;
const MAX_WORDS = 4;
const MAX_WORDS_CHARS = 40;

// Build the image prompt for a pitch concept or a finished video thumbnail
export function buildThumbnailPrompt(input: { basePrompt?: string; hook: string; words?: string; note?: string }): string {
  const style = (input.basePrompt ?? "").trim().slice(0, MAX_STYLE_CHARS);
  const words = (input.words ?? "")
    .replace(/["\u201c\u201d]/g, "")
    .trim()
    .split(/\s+/)
    .slice(0, MAX_WORDS)
    .join(" ")
    .slice(0, MAX_WORDS_CHARS);
  const lettering = words
    ? `Draw only these words, huge, in a heavy font, on the left third: "${words}".\nNo other text, signs, banners or lettering anywhere.`
    : "Draw no words, signs, banners or lettering anywhere.";
  const note = (input.note ?? "").trim().slice(0, MAX_NOTE_CHARS);
  return [
    style,
    `YouTube thumbnail, 16:9: one frozen moment of high tension from this story: ${input.hook.trim().slice(0, MAX_HOOK_CHARS)}`,
    "One main character in close-up filling half the frame, wide-eyed, caught mid-action.",
    "One clear object the story turns on. At most one more figure, small, in the background.",
    "Warm lit subject against a dark night background, hard side light, strong contrast.",
    "Big simple shapes that still read on a phone screen.",
    lettering,
    "Nobody smiles at the camera. No storybook layout, no border.",
    note ? `The channel owner asks for this, and it wins over everything above: ${note}` : "",
  ]
    .filter(Boolean)
    .join("\n");
}
