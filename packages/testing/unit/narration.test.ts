// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Code under test
import { chapterPlan, chapterStamps, splitHook, splitNarration } from "@vf/production/domain/narration.domain";

// Text builders
const words = (n: number, prefix = "w"): string => Array.from({ length: n }, (_, i) => `${prefix}${i}`).join(" ");
const sentences = (count: number, length: number): string =>
  Array.from({ length: count }, (_, i) => `${words(length, `s${i}x`)}.`).join(" ");
const countWords = (text: string): number => text.split(/\s+/).length;

describe("chapterPlan", () => {
  it("sizes chapters from the middle of the duration range", () => {
    assert.deepEqual(chapterPlan(10, 12), { chapters: 6, wordsPerChapter: 275 });
  });

  it("never plans fewer than two chapters", () => {
    assert.deepEqual(chapterPlan(1, 2), { chapters: 2, wordsPerChapter: 113 });
  });
});

describe("splitNarration", () => {
  it("packs whole sentences up to the target and keeps the text", () => {
    const text = sentences(40, 10).replace(/\. /g, ".\n  ");
    const segments = splitNarration(text);
    assert.equal(segments.length, 20);
    assert.equal(segments.join(" "), text.replace(/\s+/g, " "));
  });

  it("cuts text with no punctuation at the maximum", () => {
    const text = words(80);
    const segments = splitNarration(text);
    assert.ok(segments.every((s) => countWords(s) <= 25));
    assert.equal(segments.join(" "), text);
  });

  it("cuts an over-long sentence at the last comma before the maximum", () => {
    const text = `${words(12, "a")}, ${words(6, "b")}, ${words(20, "c")}.`;
    assert.deepEqual(splitNarration(text), [`${words(12, "a")}, ${words(6, "b")},`, `${words(20, "c")}.`]);
  });

  it("grows the target for a long script so it stays within 110 segments", () => {
    for (const text of [words(2520), sentences(252, 10), sentences(180, 14), sentences(168, 15)]) {
      const segments = splitNarration(text);
      assert.ok(segments.length <= 110, `${segments.length} segments`);
      assert.ok(segments.every((s) => countWords(s) <= 33));
      assert.equal(segments.join(" "), text);
    }
  });

  it("keeps sentences whole when packing to the maximum is enough", () => {
    const segments = splitNarration(sentences(180, 14));
    assert.equal(segments.length, 90);
    assert.ok(segments.every((s) => s.endsWith(".")));
  });

  it("sizes one chapter by the word count of the whole script", () => {
    const chapter = sentences(8, 14);
    assert.equal(splitNarration(chapter).length, 8);
    assert.equal(splitNarration(chapter, 2520).length, 4);
  });

  it("rarely cuts mid-phrase in a long script of mixed sentence lengths", () => {
    // 9 to 28 words, with a comma only in some of the longer sentences
    const shapes = [[9], [17], [11, 12], [12], [28], [15], [21], [8, 11]];
    const text = Array.from({ length: 144 }, (_, i) => {
      const parts = shapes[i % shapes.length] ?? [];
      return `${parts.map((n, j) => words(n, `m${i}p${j}x`)).join(", ")}.`;
    }).join(" ");
    const segments = splitNarration(text);
    const unpunctuated = segments.filter((s) => !/[.!?,;:]$/.test(s)).length;
    const longest = Math.max(...segments.map(countWords));
    console.log(`words ${countWords(text)}, segments ${segments.length}, longest ${longest}, unpunctuated ${unpunctuated}`);
    assert.ok(segments.length <= 120, `${segments.length} segments`);
    assert.ok(longest <= 34, `longest ${longest}`); // target 24 plus 10
    assert.ok(unpunctuated / segments.length <= 0.05, `${unpunctuated} of ${segments.length} cut mid-phrase`);
    assert.equal(segments.join(" "), text);
  });

  it("keeps a sentence slightly over the maximum whole", () => {
    assert.deepEqual(splitNarration(`${words(28)}.`), [`${words(28)}.`]);
  });

  it("does not leave a short opening clause on its own", () => {
    const text = `However, ${words(40)}.`;
    const segments = splitNarration(text);
    assert.ok(segments.every((s) => countWords(s) >= 8), JSON.stringify(segments.map(countWords)));
    assert.equal(segments.join(" "), text);
  });

  it("splits an over-long sentence evenly, without a tiny tail", () => {
    assert.deepEqual(splitNarration(words(31)).map(countWords), [16, 15]);
    assert.deepEqual(splitNarration(`${words(30, "a")}, end.`).map(countWords), [16, 15]);
  });

  it("the owner's scene length splits sooner, or allows longer scenes", () => {
    const text = sentences(40, 10);
    const short = splitNarration(text, undefined, 7);
    assert.ok(short.every((s) => countWords(s) <= 7));
    assert.ok(short.length > splitNarration(text).length);
    assert.equal(short.join(" "), text);

    const long = splitNarration(text, undefined, 75);
    assert.ok(long.every((s) => countWords(s) <= 75 && s.endsWith(".")));
    assert.ok(long.length < splitNarration(text).length);
    assert.deepEqual(splitNarration(" ", undefined, 7), []);
  });

  it("the scene budget of the whole script wins over the owner's scene length", () => {
    for (const [chapters, size] of [[17, 265], [2, 75], [9, 250]] as const) {
      for (const max of [7, 25, 75]) {
        const parts = Array.from({ length: chapters }, () => sentences(Math.ceil(size / 13), 13));
        const total = countWords(parts.join(" "));
        const segments = parts.flatMap((part) => splitNarration(part, total, max));
        assert.ok(segments.length <= 110, `${segments.length} scenes for ${chapters} chapters, max ${max}`);
        assert.equal(segments.join(" "), parts.join(" "));
      }
    }
  });

  it("returns nothing for blank text", () => {
    assert.deepEqual(splitNarration("  \n "), []);
  });
});

describe("splitHook", () => {
  it("ends a sentence after a closing quote or bracket", () => {
    assert.deepEqual(splitHook('He said "run." They ran. (Nobody stayed.) The end.'), {
      hook: 'He said "run." They ran.',
      body: "(Nobody stayed.) The end.",
    });
  });

  it("does not end a sentence after a common abbreviation", () => {
    assert.deepEqual(splitHook("Dr. Smith met Mr. and Mrs. Lee at St. Paul, e.g. today, i.e. now. The U.S. Navy left. Done."), {
      hook: "Dr. Smith met Mr. and Mrs. Lee at St. Paul, e.g. today, i.e. now. The U.S. Navy left.",
      body: "Done.",
    });
  });

  it("takes the first two sentences as the hook", () => {
    assert.deepEqual(splitHook("One two three four five. Six seven eight nine ten. Rest here."), {
      hook: "One two three four five. Six seven eight nine ten.",
      body: "Rest here.",
    });
  });

  it("leaves an empty body for a single sentence", () => {
    assert.deepEqual(splitHook("Only one sentence."), { hook: "Only one sentence.", body: "" });
  });
});

describe("chapterStamps", () => {
  const chapters = (...durations: number[]) => durations.map((durationSec, i) => ({ title: "ABC"[i] ?? "D", durationSec }));

  it("lists the start time of each chapter", () => {
    assert.equal(chapterStamps(chapters(70, 70, 70)), "0:00 A\n1:10 B\n2:20 C");
  });

  it("is empty with fewer than three chapters or one under ten seconds", () => {
    assert.equal(chapterStamps(chapters(70, 70)), "");
    assert.equal(chapterStamps(chapters(70, 9, 70)), "");
  });
});
