// Scene length in spoken words (about 8 seconds)
export const SCENE_TARGET_WORDS = 20;
export const SCENE_MAX_WORDS = 25;

// Scenes a whole script aims to stay within, and the most the render accepts
const SCENE_BUDGET = 110;
const SCENE_LIMIT = 120;
// A scene may run this far over the target to avoid cutting a phrase
const SCENE_STRETCH_WORDS = 10;
// Shortest piece a punctuation cut may leave
const MIN_CLAUSE_WORDS = 8;

// Chapter length and narration speed
const CHAPTER_MINUTES = 1.75;
const WORDS_PER_MINUTE = 150;
// Used to estimate a scene's length before its audio exists
export const WORDS_PER_SECOND = WORDS_PER_MINUTE / 60;
// Longest video whose scenes stay a watchable length under the scene limit
export const MAX_VIDEO_MINUTES = 30;

// Whitespace after the end of a sentence, unless the period belongs to a common abbreviation
const SENTENCE_BREAK = /(?<=[.!?]["'”’)\]]*)(?<!\b(?:Dr|Mr|Mrs|St|e\.g|i\.e|U\.S)\.)\s+/;
// A word that ends a clause or a sentence, and abbreviations that only look like one
const CLAUSE_END = /(?:[,;:.!?—–]|^-+)["'”’)\]]*$/;
const ABBREVIATION = /^["'(“‘]*(?:Dr|Mr|Mrs|St|e\.g|i\.e|U\.S)\.$/;

// Chapter count and length from the middle of the requested duration range
export function chapterPlan(minMinutes: number, maxMinutes: number): { chapters: number; wordsPerChapter: number } {
  const mid = (minMinutes + maxMinutes) / 2;
  const chapters = Math.max(2, Math.round(mid / CHAPTER_MINUTES));
  return { chapters, wordsPerChapter: Math.round((mid * WORDS_PER_MINUTE) / chapters) };
}

function toWords(text: string): string[] {
  return text.split(/\s+/).filter(Boolean);
}

// Whether two texts say the same words, whatever the spacing
export function sameWords(a: string, b: string): boolean {
  return toWords(a).join(" ") === toWords(b).join(" ");
}

// Word counts after which a cut falls on punctuation and leaves enough words on both sides
function breakPoints(words: string[], from: number): number[] {
  const points: number[] = [];
  for (let end = from; end <= words.length - MIN_CLAUSE_WORDS; end += 1) {
    const word = words[end - 1] ?? "";
    if (CLAUSE_END.test(word) && !ABBREVIATION.test(word)) points.push(end);
  }
  return points;
}

// Cut at punctuation until each piece has at most `max` words, or no usable punctuation is left
function cutClauses(words: string[], max: number): string[][] {
  const pieces: string[][] = [];
  let rest = words;
  while (rest.length > max) {
    const points = breakPoints(rest, MIN_CLAUSE_WORDS);
    const end = points.filter((point) => point <= max).pop() ?? points[0];
    if (end === undefined) break;
    pieces.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  pieces.push(rest);
  return pieces;
}

// Length of the next piece when the words are shared evenly between as few pieces of `max` as possible
function evenLength(length: number, max: number): number {
  return Math.ceil(length / Math.ceil(length / max));
}

// Cut by word count alone into even pieces of at most `max` words
function cutEvenly(words: string[], max: number): string[][] {
  const pieces: string[][] = [];
  let rest = words;
  while (rest.length) {
    const end = evenLength(rest.length, max);
    pieces.push(rest.slice(0, end));
    rest = rest.slice(end);
  }
  return pieces;
}

// Fill every scene with at least `min` words, ending on punctuation where possible
function fillScenes(words: string[], min: number, max: number): string[] {
  const segments: string[] = [];
  let rest = words;
  while (rest.length > max) {
    const end = breakPoints(rest, min).filter((point) => point <= max).pop() ?? evenLength(rest.length, max);
    segments.push(rest.slice(0, end).join(" "));
    rest = rest.slice(end);
  }
  if (rest.length) segments.push(rest.join(" "));
  return segments;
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

// Scenes of at most `maxWords`, or the shortest length that keeps the whole script within the scene budget
function splitToLength(text: string, words: string[], total: number, maxWords: number): string[] {
  const budget = Math.max(1, Math.floor((SCENE_BUDGET * words.length) / total));
  const sentences = text.split(SENTENCE_BREAK).map(toWords).filter((sentence) => sentence.length);
  for (let max = Math.max(maxWords, Math.ceil(words.length / budget)); ; max += 1) {
    const pieces = sentences.flatMap((sentence) => cutClauses(sentence, max)).flatMap((piece) => cutEvenly(piece, max));
    const segments = pack(pieces, max);
    // One scene holds everything at the latest when `max` reaches the length of the text
    if (segments.length <= budget) return segments;
  }
}

// Split narration into scene segments; `totalWords` is the whole script's length when `text` is one part of it,
// and `maxWords` the owner's own scene length
export function splitNarration(text: string, totalWords?: number, maxWords?: number): string[] {
  const words = toWords(text);
  const total = Math.max(totalWords ?? words.length, 1);
  if (maxWords !== undefined) return splitToLength(text, words, total, maxWords);
  const target = Math.max(SCENE_TARGET_WORDS, Math.ceil(total / SCENE_BUDGET));
  const max = target + SCENE_MAX_WORDS - SCENE_TARGET_WORDS;
  const stretched = target + SCENE_STRETCH_WORDS;
  // This text's share of the scene budget and of the hard limit
  const budget = Math.ceil((SCENE_BUDGET * words.length) / total);
  const limit = Math.floor((SCENE_LIMIT * words.length) / total);

  const sentences = text
    .split(SENTENCE_BREAK)
    .flatMap((sentence) => cutClauses(toWords(sentence), max))
    .flatMap((piece) => (piece.length > stretched ? cutEvenly(piece, max) : [piece]))
    .filter((piece) => piece.length);
  const clauses = sentences.flatMap((piece) => cutClauses(piece, MIN_CLAUSE_WORDS));

  // From the shortest scenes to the longest, then allowing a cut at every clause
  const options = [pack(sentences, target), pack(sentences, max), pack(sentences, stretched), pack(clauses, stretched)];
  const fitting = options.find((segments) => segments.length <= budget);
  if (fitting) return fitting;
  const fewest = options.reduce((best, segments) => (segments.length < best.length ? segments : best));
  // Last resort: cut by word count
  return fewest.length <= limit ? fewest : fillScenes(words, target, stretched);
}

// First two sentences open the video; the rest is the body
export function splitHook(text: string): { hook: string; body: string } {
  const sentences = text.trim().split(SENTENCE_BREAK);
  return { hook: sentences.slice(0, 2).join(" "), body: sentences.slice(2).join(" ") };
}

// Cut to a limit at a word break where there is one, never inside a surrogate pair
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = text.slice(0, max + 1);
  const space = head.search(/\s+\S*$/);
  if (space > 0) return head.slice(0, space);
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, "");
}

// Description timestamps; YouTube ignores them under three chapters or with one shorter than 10 s
export function chapterStamps(chapters: Array<{ title: string; durationSec: number }>): string {
  if (chapters.length < 3 || chapters.some((c) => c.durationSec < 10)) return "";
  let startSec = 0;
  return chapters
    .map(({ title, durationSec }) => {
      // Sums of frame lengths can land a hair under the whole second
      const at = Math.floor(startSec + 1e-6);
      startSec += durationSec;
      return `${Math.floor(at / 60)}:${String(at % 60).padStart(2, "0")} ${title}`;
    })
    .join("\n");
}
