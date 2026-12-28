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
  VideoJobState,
  VideoProvider,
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

// Valid 1 second 16x16 black MP4 fixture
const TINY_MP4 = new Uint8Array(
  Buffer.from(
    "AAAAHGZ0eXBpc29tAAACAGlzb21pc28ybXA0MQAAAwttb292AAAAbG12aGQAAAAAAAAAAAAAAAAAAAPoAAAD6AABAAABAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAACAAACWnRyYWsAAABcdGtoZAAAAAMAAAAAAAAAAAAAAAEAAAAAAAAD6AAAAAAAAAAAAAAAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAEAAAAAAAAAAAAAAAAAAEAAAAAAEAAAABAAAAAAACRlZHRzAAAAHGVsc3QAAAAAAAAAAQAAA+gAAAAAAAEAAAAAAdJtZGlhAAAAIG1kaGQAAAAAAAAAAAAAAAAAAEAAAABAAFXEAAAAAAAtaGRscgAAAAAAAAAAdmlkZQAAAAAAAAAAAAAAAFZpZGVvSGFuZGxlcgAAAAF9bWluZgAAABR2bWhkAAAAAQAAAAAAAAAAAAAAJGRpbmYAAAAcZHJlZgAAAAAAAAABAAAADHVybCAAAAABAAABPXN0YmwAAADZc3RzZAAAAAAAAAABAAAAyW1wNHYAAAAAAAAAAQAAAAAAAAAAAAAAAAAAAAAAEAAQAEgAAABIAAAAAAAAAAEKTGF2YyBtcGVnNAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAY//8AAABPZXNkcwAAAAADgICAPgABAASAgIAwIBEAAAAAAw1AAAAAiAWAgIAeAAABsAEAAAG1iRMAAAEAAAABIADEjYgADQCEAhRjBoCAgAECAAAAEHBhc3AAAAABAAAAAQAAABRidHJ0AAAAAAADDUAAAACIAAAAGHN0dHMAAAAAAAAAAQAAAAEAAEAAAAAAHHN0c2MAAAAAAAAAAQAAAAEAAAABAAAAAQAAABRzdHN6AAAAAAAAABEAAAABAAAAFHN0Y28AAAAAAAAAAQAAAzcAAAA9dWR0YQAAADVtZXRhAAAAAAAAACFoZGxyAAAAAAAAAABtZGlyYXBwbAAAAAAAAAAAAAAAAAhpbHN0AAAACGZyZWUAAAAZbWRhdAAAAbMAEAcAAAG2FgUYI9t+",
    "base64",
  ),
);

// Deterministic mock bible fixture
const MOCK_BIBLE: JsonValue = {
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

// Texts shared by every mock pitch
const MOCK_PITCH_TEXTS = {
  summary: "A space mission goes silent and engineers trace the cause. It ends with what the failure changed.",
  productionPrompt: "Open on the moment of silence. Follow the investigation step by step and end on the lesson.",
};

// Deterministic mock pitch candidates (6 distinct topics with valid title lengths)
const MOCK_PITCH_CANDIDATES: JsonValue = {
  candidates: [
    {
      title: "The Last Signal From Mars Polar Lander",
      topic: "mars polar lander disappearance 1999",
      ...MOCK_PITCH_TEXTS,
      brief: {
        hook: "Minutes before touchdown, NASA lost contact forever.",
        story: "Engineers traced the silence back to a single software flaw.",
        angle: "Forensic timeline of the final descent.",
        ending: "The lessons shaped every Mars landing since.",
      },
    },
    {
      title: "The Forgotten Moon Probe That Orbited Forever",
      topic: "lunar orbiter silent satellite",
      ...MOCK_PITCH_TEXTS,
      brief: {
        hook: "In deep space, silence can last for decades.",
        story: "Mission control traced the anomaly back to a single overlooked reading.",
        angle: "A forensic breakdown of the mission timeline.",
        ending: "The lessons shaped the next generation of explorers.",
      },
    },
    {
      title: "Why The Galileo Antenna Never Opened Fully",
      topic: "galileo high gain antenna failure",
      ...MOCK_PITCH_TEXTS,
      brief: {
        hook: "Halfway to Jupiter, the main dish jammed shut.",
        story: "Engineers reprogrammed a tiny backup antenna to save the mission.",
        angle: "How clever software rescued a billion-dollar probe.",
        ending: "Galileo still transformed our view of Jupiter's moons.",
      },
    },
    {
      title: "How Voyager Two Survived Neptune Radiation",
      topic: "voyager two neptune flyby",
      ...MOCK_PITCH_TEXTS,
      brief: {
        hook: "Four billion kilometers out, every watt counted.",
        story: "Aging hardware pushed through a fierce magnetic field.",
        angle: "A race against signal decay at the edge of the solar system.",
        ending: "The final planetary encounter remains unmatched.",
      },
    },
    {
      title: "The Soviet Venus Probe Built For Nine Minutes",
      topic: "venera lander extreme pressure",
      ...MOCK_PITCH_TEXTS,
      brief: {
        hook: "Crushing pressure and acid clouds awaited touchdown.",
        story: "Engineers sealed titanium hulls to capture the first surface views.",
        angle: "Surviving hell long enough to transmit one panorama.",
        ending: "Those brief frames remain our clearest look at Venus.",
      },
    },
    {
      title: "What Really Happened To Phobos Two Spacecraft",
      topic: "phobos two mars mission mystery",
      ...MOCK_PITCH_TEXTS,
      brief: {
        hook: "Just days before landing on Phobos, the carrier vanished.",
        story: "Telemetry pointed to an onboard computer reset during spin.",
        angle: "Separating engineering forensics from internet myths.",
        ending: "The failure reshaped autonomous fault recovery design.",
      },
    },
  ],
};

// Deterministic narration shared by the mock script and chapter replies
const MOCK_HOOK = "Minutes before touchdown, every radio channel went silent.";
const MOCK_NARRATION = "Mission engineers examined the final telemetry frame. ".repeat(12).trim();

// Deterministic mock chapter outline
const MOCK_OUTLINE: JsonValue = {
  promise: "Why the lander went silent minutes before touchdown.",
  chapters: [
    {
      title: "The silence",
      purpose: "Open on the lost signal.",
      facts: ["Telemetry stopped minutes before touchdown."],
      openQuestion: "What did the last frame show?",
    },
    {
      title: "The last frame",
      purpose: "Trace the silence to its cause.",
      facts: ["Engineers traced the silence to a software flaw."],
      openQuestion: "",
    },
  ],
};

// One mock scene per numbered segment in the prompt, never fewer than the two fixtures
function buildMockScenes(rawPrompt: string): JsonValue {
  const fixtures = [
    { overlayText: "1999", visualPrompt: "space probe descending over red planet" },
    { overlayText: "SILENCE", visualPrompt: "radio telescope dish under starry sky" },
  ];
  const count = Math.max(fixtures.length, rawPrompt.match(/"no":\d/g)?.length ?? 0);
  return {
    scenes: Array.from({ length: count }, (_, i) => ({ no: i + 1, visual: "image", ...fixtures[i % fixtures.length]! })),
  };
}

// Build a deterministic revised pitch payload from user prompt text
function buildMockPitchRevision(rawPrompt: string): JsonValue {
  const titleMatch = rawPrompt.match(/Title:\s*(?:<<<UNTRUSTED\n)?([^\n]+)/);
  const rawTitle = (titleMatch?.[1] ?? "The Last Signal From Mars Polar Lander").trim();
  const baseTitle = rawTitle.length >= 20 ? rawTitle : "The Last Signal From Mars Polar Lander";
  const revisedTitle = `${baseTitle.slice(0, 50)} (Revised)`.slice(0, 70);

  let brief: { hook: string; story: string; angle: string; ending: string } = {
    hook: "Minutes before touchdown, NASA lost contact forever.",
    story: "Engineers traced the silence back to a single software flaw.",
    angle: "Forensic timeline of the final descent.",
    ending: "The lessons shaped every Mars landing since.",
  };

  const briefMatch = rawPrompt.match(/Brief:\s*(?:<<<UNTRUSTED\n)?(\{[^\n]+\})/);
  if (briefMatch?.[1]) {
    try {
      const parsed = JSON.parse(briefMatch[1]) as Partial<typeof brief>;
      if (parsed.hook && parsed.story && parsed.angle && parsed.ending) {
        brief = {
          hook: parsed.hook,
          story: parsed.story,
          angle: parsed.angle,
          ending: parsed.ending,
        };
      }
    } catch {
      // Keep default mock brief
    }
  }

  return {
    title: revisedTitle,
    ...MOCK_PITCH_TEXTS,
    brief: { ...brief, angle: `${brief.angle} Updated per comment.` },
  };
}

// Answer a chat question, or propose a change to the first field on offer
function buildMockChat(messages: ChatRequest["messages"]): JsonValue {
  const field = messages[0]?.content.match(/^- "([^"]+)":/m)?.[1];
  const latest = messages.at(-1)?.content.split("Owner's new message:").at(-1) ?? "";
  if (!field || latest.includes("?")) return { reply: "This is a mock answer.", changes: {} };
  return { reply: `This is a mock change to ${field}.`, changes: { [field]: `Mock value for ${field}` } };
}

// Deterministic mock chat provider (zero cost, safe for automated tests)
export class MockChatProvider implements ChatProvider {
  async complete(req: ChatRequest): Promise<ProviderResult<string>> {
    const rawPrompt = req.messages.map((m) => m.content).join("\n");
    const prompt = rawPrompt.toLowerCase();
    let payload: JsonValue = { mock: true, echo: prompt.slice(0, 60) };

    if (req.task === "bible" || req.task === "bible-revision") {
      payload = MOCK_BIBLE;
    } else if (req.task === "pitch") {
      payload = MOCK_PITCH_CANDIDATES;
    } else if (req.task === "pitch-revision") {
      payload = buildMockPitchRevision(rawPrompt);
    } else if (req.task === "chat") {
      payload = buildMockChat(req.messages);
    } else if (req.task === "scenes") {
      payload = buildMockScenes(rawPrompt);
    } else if (req.task === "script") {
      payload = { hook: MOCK_HOOK, body: MOCK_NARRATION };
    } else if (req.task === "outline") {
      payload = MOCK_OUTLINE;
    } else if (req.task === "chapter") {
      payload = { text: `${MOCK_HOOK} ${MOCK_NARRATION}` };
    } else if (req.task === "review") {
      payload = { weak: [] };
    } else if (req.task === "metadata") {
      payload = {
        title: "The Last Signal From Mars Polar Lander",
        description: "A forensic look at a lost mission.\n\nThis content is AI-assisted.",
        tags: ["space", "history"],
        thumbText: "FINAL SIGNAL",
      };
    } else if (req.task === "research") {
      payload = {
        summary: "Forensic mission timeline and root-cause analysis.",
        facts: ["Telemetry stopped minutes before touchdown."],
        sources: [],
      };
    } else if (prompt.includes("bible")) {
      payload = MOCK_BIBLE;
    } else if (prompt.includes("pitch")) {
      payload = MOCK_PITCH_CANDIDATES;
    } else if (prompt.includes("scenes") && prompt.includes("visualprompt")) {
      payload = buildMockScenes(rawPrompt);
    } else if (prompt.includes("write script")) {
      payload = { hook: MOCK_HOOK, body: MOCK_NARRATION };
    } else if (prompt.includes("thumbtext") && prompt.includes("ai-assisted disclosure")) {
      payload = {
        title: "The Last Signal From Mars Polar Lander",
        description: "A forensic look at a lost mission.\n\nThis content is AI-assisted.",
        tags: ["space", "history"],
        thumbText: "FINAL SIGNAL",
      };
    }

    return {
      data: JSON.stringify(payload),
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

// Deterministic mock video provider whose job is complete at the first check
export class MockVideoProvider implements VideoProvider {
  async checkModel(_model: string): Promise<void> {}

  async submit(): Promise<{ jobId: string }> {
    return { jobId: "mock" };
  }

  async check(_jobId: string): Promise<VideoJobState> {
    return { status: "completed", clip: new Uint8Array(TINY_MP4), usage: { usd: 0 } };
  }
}
