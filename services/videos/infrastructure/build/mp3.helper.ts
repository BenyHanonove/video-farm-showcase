// Layer III bitrates in kbps by header index: MPEG-1, then MPEG-2 and 2.5
const BITRATES_V1 = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
const BITRATES_V2 = [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
const SAMPLE_RATES_V1 = [44_100, 48_000, 32_000];

// Narration length read from the MP3 frame headers, so it holds for any bitrate; undefined when there are no frames
export function mp3DurationSec(bytes: Uint8Array): number | undefined {
  let seconds = 0;
  let at = 0;
  while (at + 4 <= bytes.length) {
    const head = bytes[at + 1]!;
    const rates = bytes[at + 2]!;
    // Version bits: 3 = MPEG-1, 2 = MPEG-2, 0 = MPEG-2.5; layer bits: 1 = Layer III
    const version = (head >> 3) & 3;
    const kbps = (version === 3 ? BITRATES_V1 : BITRATES_V2)[rates >> 4];
    const baseRate = SAMPLE_RATES_V1[(rates >> 2) & 3];
    const isFrame = bytes[at] === 0xff && head >= 0xe0 && ((head >> 1) & 3) === 1 && version !== 1;
    if (!isFrame || !kbps || !baseRate) {
      at += 1;
      continue;
    }
    const sampleRate = version === 3 ? baseRate : version === 2 ? baseRate / 2 : baseRate / 4;
    const samples = version === 3 ? 1152 : 576;
    seconds += samples / sampleRate;
    at += Math.floor((samples * kbps * 125) / sampleRate) + ((rates >> 1) & 1);
  }
  return seconds > 0 ? seconds : undefined;
}
