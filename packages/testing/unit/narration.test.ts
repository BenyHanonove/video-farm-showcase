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
      assert.ok(segments.every((s) => countWords(s) <= 28));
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

  it("returns nothing for blank text", () => {
    assert.deepEqual(splitNarration("  \n "), []);
  });
});

describe("splitHook", () => {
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
