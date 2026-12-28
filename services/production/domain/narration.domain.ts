// Scene length in spoken words (about 8 seconds)
export const SCENE_TARGET_WORDS = 20;
export const SCENE_MAX_WORDS = 25;

// Scenes a whole script aims to stay within, below the render limit
const SCENE_BUDGET = 110;

// Chapter length and narration speed
const CHAPTER_MINUTES = 1.75;
const WORDS_PER_MINUTE = 150;

// Whitespace after the end of a sentence
const SENTENCE_BREAK = /(?<=[.!?])\s+/;

// Chapter count and length from the middle of the requested duration range
export function chapterPlan(minMinutes: number, maxMinutes: number): { chapters: number; wordsPerChapter: number } {
  const mid = (minMinutes + maxMinutes) / 2;
  const chapters = Math.max(2, Math.round(mid / CHAPTER_MINUTES));
  return { chapters, wordsPerChapter: Math.round((mid * WORDS_PER_MINUTE) / chapters) };
}

function toWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

// Cut into pieces of at most `max` words, after the last punctuation between `min` and `max` when there is one
function cutWords(words: string[], min: number, max: number): string[][] {
  const pieces: string[][] = [];
  let rest = words;
  while (rest.length > max) {
    let end = max;
    while (end >= min && !/[,.!?]$/.test(rest[end - 1] ?? "")) end -= 1;
    if (end < min) end = max;
    pieces.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  if (rest.length) pieces.push(rest);
  return pieces;
}

// Join neighbouring pieces while they fit within `limit` words
function pack(pieces: string[][], limit: number): string[] {
  const segments: string[][] = [];
  for (const piece of pieces) {
    const last = segments[segments.length - 1];
    if (last && last.length + piece.length <= limit) last.push(...piece);
    else segments.push([...piece]);
  }
  return segments.map((words) => words.join(" "));
}

// Split narration into scene segments; `totalWords` is the whole script's length when `text` is one part of it
export function splitNarration(text: string, totalWords?: number): string[] {
  const words = toWords(text);
  const total = totalWords ?? words.length;
  const target = Math.max(SCENE_TARGET_WORDS, Math.ceil(total / SCENE_BUDGET));
  const max = target + SCENE_MAX_WORDS - SCENE_TARGET_WORDS;
  // This text's share of the scene budget
  const budget = Math.ceil((SCENE_BUDGET * words.length) / Math.max(total, 1));
  const sentences = text.split(SENTENCE_BREAK).flatMap((sentence) => cutWords(toWords(sentence), 1, max));

  for (const limit of [target, max]) {
    const segments = pack(sentences, limit);
    if (segments.length <= budget) return segments;
  }
  // Whole sentences need too many scenes: fill each one to at least the target instead
  return cutWords(words, target, max).map((piece) => piece.join(" "));
}

// First two sentences open the video; the rest is the body
export function splitHook(text: string): { hook: string; body: string } {
  const sentences = text.trim().split(SENTENCE_BREAK);
  return { hook: sentences.slice(0, 2).join(" "), body: sentences.slice(2).join(" ") };
}

// Description timestamps; YouTube ignores them under three chapters or with one shorter than 10 s
export function chapterStamps(chapters: Array<{ title: string; durationSec: number }>): string {
  if (chapters.length < 3 || chapters.some((c) => c.durationSec < 10)) return "";
  let startSec = 0;
  return chapters
    .map(({ title, durationSec }) => {
      const at = Math.floor(startSec);
      startSec += durationSec;
      return `${Math.floor(at / 60)}:${String(at % 60).padStart(2, "0")} ${title}`;
    })
    .join("\n");
}
