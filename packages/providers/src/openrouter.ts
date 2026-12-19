// Provider interfaces and injectable fetch type
import type {
  ChatProvider,
  ChatRequest,
  FetchLike,
  ImageProvider,
  ImageRequest,
  ProviderResult,
  SpeechProvider,
  SpeechRequest,
} from "@vf/providers/types";

const OPENROUTER_BASE = "https://openrouter.ai/api/v1";

// Build standard OpenRouter authorization and JSON headers
function authHeaders(apiKey: string, json = true): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

// Throw a concise error containing HTTP status when OpenRouter responds non-2xx
async function assertOk(res: Response, op: string): Promise<void> {
  if (res.ok) return;
  const text = await res.text();
  throw new Error(`OpenRouter ${op} failed (${res.status}): ${text.slice(0, 300)}`);
}

// OpenRouter chat completions adapter
export class OpenRouterChatProvider implements ChatProvider {
  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;

  constructor(apiKey: string, fetchFn: FetchLike = globalThis.fetch) {
    this.apiKey = apiKey;
    this.fetchFn = fetchFn;
  }

  async complete(req: ChatRequest): Promise<ProviderResult<string>> {
    const res = await this.fetchFn(`${OPENROUTER_BASE}/chat/completions`, {
      method: "POST",
      headers: authHeaders(this.apiKey),
      body: JSON.stringify({
        model: req.model,
        messages: req.messages,
        ...(req.json ? { response_format: { type: "json_object" } } : {}),
        ...(req.params ?? {}),
      }),
    });
    await assertOk(res, "chat");

    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
    };
    const content = body.choices?.[0]?.message?.content;
    if (typeof content !== "string") {
      throw new Error("OpenRouter chat response missing message content");
    }

    return {
      data: content,
      usage: {
        usd: body.usage?.cost,
        inputTokens: body.usage?.prompt_tokens,
        outputTokens: body.usage?.completion_tokens,
      },
    };
  }
}

// OpenRouter image generation adapter (reads base64 data URL from chat modalities response)
export class OpenRouterImageProvider implements ImageProvider {
  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;

  constructor(apiKey: string, fetchFn: FetchLike = globalThis.fetch) {
    this.apiKey = apiKey;
    this.fetchFn = fetchFn;
  }

  async generate(req: ImageRequest): Promise<ProviderResult<Uint8Array>> {
    const res = await this.fetchFn(`${OPENROUTER_BASE}/chat/completions`, {
      method: "POST",
      headers: authHeaders(this.apiKey),
      body: JSON.stringify({
        model: req.model,
        modalities: ["image", "text"],
        messages: [{ role: "user", content: req.prompt }],
        image_config: { size: req.size },
        ...(req.params ?? {}),
      }),
    });
    await assertOk(res, "image");

    const body = (await res.json()) as {
      choices?: Array<{
        message?: {
          images?: Array<{ image_url?: { url?: string } }>;
        };
      }>;
      usage?: { cost?: number };
    };
    const dataUrl = body.choices?.[0]?.message?.images?.[0]?.image_url?.url;
    if (!dataUrl || !dataUrl.includes(",")) {
      throw new Error("OpenRouter image response missing base64 image data");
    }
    const base64 = dataUrl.slice(dataUrl.indexOf(",") + 1);
    return {
      data: new Uint8Array(Buffer.from(base64, "base64")),
      usage: {
        usd: body.usage?.cost,
        images: 1,
      },
    };
  }
}

// OpenRouter speech synthesis adapter returning raw audio bytes
export class OpenRouterSpeechProvider implements SpeechProvider {
  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;

  constructor(apiKey: string, fetchFn: FetchLike = globalThis.fetch) {
    this.apiKey = apiKey;
    this.fetchFn = fetchFn;
  }

  async synthesize(req: SpeechRequest): Promise<ProviderResult<Uint8Array>> {
    const res = await this.fetchFn(`${OPENROUTER_BASE}/audio/speech`, {
      method: "POST",
      headers: authHeaders(this.apiKey),
      body: JSON.stringify({
        model: req.model,
        voice: req.voice,
        input: req.text,
        response_format: "mp3",
        ...(req.params ?? {}),
      }),
    });
    await assertOk(res, "speech");

    const bytes = new Uint8Array(await res.arrayBuffer());
    return {
      data: bytes,
      usage: {
        chars: req.text.length,
      },
    };
  }
}
