// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Audio mix helpers under test
import { buildMeasureArgs, measureAudio, parseLoudness } from "@vf/production/worker/audioMix.helper";
import { pickMusicKey } from "@vf/production/worker/music.helper";
import { buildJoinArgs } from "@vf/production/worker/ffmpegArgs.helper";

const LOUDNESS = { inputI: -23.5, inputTp: -6.2, inputLra: 3.1, inputThresh: -33.7, targetOffset: 0.2 };

// What ffmpeg prints at info level after the first pass
const report = (inputI: string) => `[Parsed_loudnorm_3 @ 0x1]
{
	"input_i" : "${inputI}",
	"input_tp" : "-6.20",
	"input_lra" : "3.10",
	"input_thresh" : "-33.70",
	"output_i" : "-14.01",
	"normalization_type" : "linear",
	"target_offset" : "0.20"
}
[out#0/null @ 0x2] video:0kB audio:100kB
`;

const valueOf = (args: string[], flag: string) => (args.includes(flag) ? (args[args.indexOf(flag) + 1] ?? "") : "");
const inputsOf = (args: string[]) => args.filter((_, i) => args[i - 1] === "-i");

describe("pickMusicKey", () => {
  const keys = ["music/b.mp3", "music/a.MP3", "music/notes.txt", "music/", "music/sub/c.mp3", "work/d.mp3", "music/e.wav"];

  it("picks only MP3 files directly under music/", () => {
    const picked = new Set(Array.from({ length: 40 }, (_, i) => pickMusicKey(keys, `video-${i}`)));
    assert.deepEqual([...picked].sort(), ["music/a.MP3", "music/b.mp3"]);
  });

  it("is stable per video whatever the listing order", () => {
    assert.equal(pickMusicKey(keys, "v1"), pickMusicKey([...keys].reverse(), "v1"));
  });

  it("returns nothing without music", () => {
    assert.equal(pickMusicKey([], "v1"), undefined);
    assert.equal(pickMusicKey(["music/notes.txt"], "v1"), undefined);
  });
});

describe("buildMeasureArgs", () => {
  it("measures the narration alone as audio only, with a JSON report", () => {
    const args = buildMeasureArgs({ concatPath: "/tmp/vf/concat.txt", totalSec: 10 });
    assert.deepEqual(inputsOf(args), ["/tmp/vf/concat.txt"]);
    assert.equal(valueOf(args, "-loglevel"), "info");
    assert.match(valueOf(args, "-filter_complex"), /^\[0:a\]loudnorm=I=-14:TP=-1\.5:LRA=11:print_format=json\[a\]$/);
    assert.deepEqual(args.slice(-3), ["-f", "null", "-"]);
    assert.equal(args.includes("0:v:0"), false);
  });

  it("mixes looped, quiet, faded music under the narration", () => {
    const args = buildMeasureArgs({ concatPath: "/tmp/vf/concat.txt", musicPath: "/tmp/vf/music.mp3", totalSec: 10 });
    assert.deepEqual(inputsOf(args), ["/tmp/vf/concat.txt", "/tmp/vf/music.mp3"]);
    assert.equal(valueOf(args, "-stream_loop"), "-1");
    assert.equal(args.filter((a) => a === "-protocol_whitelist").length, 2);
    const graph = valueOf(args, "-filter_complex");
    assert.match(graph, /\[1:a\]loudnorm=I=-34/);
    assert.match(graph, /atrim=duration=10[,[]/);
    assert.match(graph, /afade=t=out:st=7:d=3/);
    assert.match(graph, /amix=inputs=2:duration=first:normalize=0/);
  });
});

describe("parseLoudness", () => {
  it("reads the measured values", () => {
    assert.deepEqual(parseLoudness(report("-23.50")), LOUDNESS);
  });

  it("rejects silence, missing values and values ffmpeg would refuse", () => {
    for (const bad of [report("-inf"), report("nan"), report("3.00"), report("-120.00"), "", report("-23.50").replace('"input_tp"', '"tp"')]) {
      assert.equal(parseLoudness(bad), undefined);
    }
  });
});

describe("buildJoinArgs audio", () => {
  const base = { concatPath: "/tmp/vf/concat.txt", outputPath: "/tmp/vf/final.mp4", totalSec: 2, scenes: [] };

  it("normalizes in one pass without a measurement and always returns to 48 kHz", () => {
    const { args } = buildJoinArgs(base);
    assert.deepEqual(inputsOf(args), ["/tmp/vf/concat.txt"]);
    assert.equal(valueOf(args, "-filter_complex"), "[0:a]loudnorm=I=-14:TP=-2.5:LRA=11,aresample=48000[a]");
    assert.deepEqual(args.filter((_, i) => args[i - 1] === "-map"), ["0:v:0", "[a]"]);
    assert.equal(valueOf(args, "-ar"), "48000");
    assert.equal(valueOf(args, "-b:a"), "192k");
  });

  it("runs the linear second pass with a measurement", () => {
    const graph = valueOf(buildJoinArgs({ ...base, loudness: LOUDNESS }).args, "-filter_complex");
    assert.ok(
      graph.includes("measured_I=-23.5:measured_TP=-6.2:measured_LRA=3.1:measured_thresh=-33.7:offset=0.2:linear=true,aresample=48000"),
      graph,
    );
  });

  it("adds the music input only when there is music, with a short fade for a short video", () => {
    const { args } = buildJoinArgs({ ...base, musicPath: "/tmp/vf/music.mp3" });
    assert.deepEqual(inputsOf(args), ["/tmp/vf/concat.txt", "/tmp/vf/music.mp3"]);
    assert.match(valueOf(args, "-filter_complex"), /afade=t=out:st=0:d=2/);
  });
});

describe("measureAudio", () => {
  const input = { concatPath: "/tmp/vf/concat.txt", musicPath: "/tmp/vf/music.mp3", totalSec: 10 };
  const signal = new AbortController().signal;

  it("keeps the music and returns the measurement", async () => {
    const result = await measureAudio(input, async () => report("-23.50"), signal);
    assert.deepEqual(result, { musicPath: input.musicPath, loudness: LOUDNESS });
  });

  it("drops music that ffmpeg cannot read and measures the narration alone", async () => {
    const result = await measureAudio(
      input,
      async (args) => {
        if (args.includes(input.musicPath)) throw new Error("Invalid data found when processing input");
        return report("-23.50");
      },
      signal,
    );
    assert.deepEqual(result, { loudness: LOUDNESS });
  });

  it("goes on without a measurement when nothing usable comes back", async () => {
    const failed = await measureAudio(input, async () => Promise.reject(new Error("boom")), signal);
    assert.deepEqual(failed, {});
    const silent = await measureAudio({ ...input, musicPath: undefined }, async () => report("-inf"), signal);
    assert.deepEqual(silent, {});
  });

  it("does not swallow an aborted render", async () => {
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(() => measureAudio(input, async () => Promise.reject(new Error("aborted")), controller.signal), /aborted/);
  });
});
