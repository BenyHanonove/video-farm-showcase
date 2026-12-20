// Shared strict JSON types (no unknown/any)
import type { JsonValue } from "@vf/shared/json/index";

// Provider interfaces for deterministic mock implementations
import type {
  ChatProvider,
  ChatRequest,
  ImageProvider,
  ImageRequest,
  ProviderResult,
  SpeechProvider,
  SpeechRequest,
} from "@vf/providers/clients/src/types/providers.types";

// Minimal valid 1x1 transparent PNG fixture
const TINY_PNG = new Uint8Array(
  Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
    "base64",
  ),
);

// Minimal silent MPEG frame fixture for deterministic TTS tests
const TINY_MP3 = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);

// Deterministic mock chat provider (zero cost, safe for automated tests)
export class MockChatProvider implements ChatProvider {
  async complete(req: ChatRequest): Promise<ProviderResult<string>> {
    const prompt = req.messages.map((m) => m.content).join(" ").toLowerCase();
    let payload: JsonValue = { mock: true, echo: prompt.slice(0, 60) };

    if (prompt.includes("bible")) {
      payload = {
        niche: "Space history and lost probes",
        angle: "Forensic mission storytelling",
        audience: "Curious science viewers",
        tone: "Calm and suspenseful",
        artStyle: {
          name: "Retro Space Oil",
          description: "Muted painterly sci-fi scenes",
          basePrompt: "cinematic retro oil painting of deep space",
          negativePrompt: "text, watermark, blurry",
          palette: ["#0b132b", "#1c2541", "#e0fbfc"],
          aspectRatio: "16:9",
        },
        motifs: [],
        narrator: { voiceId: "onyx", style: "measured documentary", pace: "normal" },
        hookPatterns: ["What happened to...", "The last signal...", "Nobody noticed...", "Forty years ago...", "The mystery of..."],
        titleRules: ["Keep under 70 characters"],
        thumbnailRules: ["Max 5 words"],
        bannedTopics: ["conspiracy theories"],
        length: { minMinutes: 8, maxMinutes: 12 },
      };
    } else if (prompt.includes("pitch")) {
      payload = {
        candidates: [
          {
            title: "The Last Signal From Mars Polar Lander",
            topic: "mars polar lander disappearance 1999",
            brief: {
              hook: "Minutes before touchdown, NASA lost contact forever.",
              story: "Engineers traced the silence back to a single software flaw.",
              angle: "Forensic timeline of the final descent.",
              ending: "The lessons shaped every Mars landing since.",
            },
          },
        ],
      };
    } else if (prompt.includes("scenes") && prompt.includes("imageprompt")) {
      payload = {
        scenes: [
          { no: 1, narration: "Minutes before touchdown, contact vanished.", overlayText: "1999", imagePrompt: "space probe descending over red planet", estSeconds: 8 },
          { no: 2, narration: "Teams searched for the faintest carrier wave.", overlayText: "SILENCE", imagePrompt: "radio telescope dish under starry sky", estSeconds: 10 },
        ],
      };
    } else if (prompt.includes("write script")) {
      payload = {
        hook: "Minutes before touchdown, every radio channel went silent.",
        body: "Mission engineers examined the final telemetry frame. ".repeat(12).trim(),
      };
    } else if (prompt.includes("thumbtext") && prompt.includes("ai-assisted disclosure")) {
      payload = {
        title: "The Last Signal From Mars Polar Lander",
        description: "A forensic look at a lost mission.\n\nThis content is AI-assisted.",
        tags: ["space", "history"],
        thumbText: "FINAL SIGNAL",
      };
    }

    const data = req.json ? JSON.stringify(payload) : JSON.stringify(payload);
    return {
      data,
      usage: { usd: 0, inputTokens: 10, outputTokens: 20 },
    };
  }
}

// Deterministic mock image provider returning a valid 1x1 PNG
export class MockImageProvider implements ImageProvider {
  async generate(_req: ImageRequest): Promise<ProviderResult<Uint8Array>> {
    return {
      data: new Uint8Array(TINY_PNG),
      usage: { usd: 0, images: 1 },
    };
  }
}

// Deterministic mock speech provider returning a tiny silent MP3 frame
export class MockSpeechProvider implements SpeechProvider {
  async synthesize(req: SpeechRequest): Promise<ProviderResult<Uint8Array>> {
    return {
      data: new Uint8Array(TINY_MP3),
      usage: { usd: 0, chars: req.text.length },
    };
  }
}
