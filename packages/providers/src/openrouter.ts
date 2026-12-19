// Shared typed errors and retry/timeout primitives (no AWS imports)
import { DomainException } from "@vf/shared";
import { TimeoutError, withRetry } from "@vf/runtime/retry";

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
const MAX_RESPONSE_BYTES = 25 * 1024 * 1024;
const DEFAULT_MAX_ATTEMPTS = 3;
const DEFAULT_BASE_DELAY_MS = 500;
const DEFAULT_MAX_DELAY_MS = 8_000;
const DEFAULT_ATTEMPT_TIMEOUT_MS = 60_000;

const NETWORK_ERROR_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "ECONNREFUSED",
  "EAI_AGAIN",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

export interface OpenRouterResilienceOptions {
  maxAttempts?: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  attemptTimeoutMs?: number;
  fallbackModel?: string;
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

class OpenRouterHttpError extends Error {
  readonly status: number;
  readonly retryAfterMs?: number;
  readonly retryable: boolean;

  constructor(message: string, status: number, retryAfterMs?: number) {
    super(message);
    this.name = "OpenRouterHttpError";
    this.status = status;
    this.retryAfterMs = retryAfterMs;
    this.retryable = status === 429 || (status >= 500 && status < 600);
  }
}

// Parse Retry-After header as either delay-seconds or HTTP-date
function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) return undefined;
  const trimmed = headerValue.trim();
  if (trimmed === "") return undefined;

  const seconds = Number(trimmed);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.round(seconds * 1000);
  }

  const parsedDate = Date.parse(trimmed);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }

  return undefined;
}

// Classify errors eligible for retry (HTTP 429/5xx, network errors, TimeoutError)
function isRetryableOpenRouterError(error: unknown): boolean {
  if (error instanceof DomainException) return false;
  if (error instanceof OpenRouterHttpError) return error.retryable;
  if (error instanceof TimeoutError) return true;
  if (error instanceof TypeError) return true;
  if (typeof error === "object" && error !== null) {
    const candidate = error as { name?: unknown; code?: unknown };
    if (
      candidate.name === "TimeoutError" ||
      candidate.name === "AbortError" ||
      candidate.name === "FetchError"
    ) {
      return true;
    }
    if (typeof candidate.code === "string" && NETWORK_ERROR_CODES.has(candidate.code)) {
      return true;
    }
  }
  return false;
}

// Build standard OpenRouter authorization and JSON headers
function authHeaders(apiKey: string, json = true): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

// Reject oversized responses declared via Content-Length with a typed Upstream error
function assertMaxContentLength(res: Response, op: string): void {
  const raw = res.headers.get("content-length");
  if (!raw) return;
  const bytes = Number(raw);
  if (Number.isFinite(bytes) && bytes > MAX_RESPONSE_BYTES) {
    throw new DomainException(
      "Upstream",
      `OpenRouter ${op} response too large (${bytes} bytes exceeds ${MAX_RESPONSE_BYTES} byte limit)`,
    );
  }
}

// Throw a concise error containing HTTP status when OpenRouter responds non-2xx
async function assertOk(res: Response, op: string): Promise<void> {
  if (res.ok) return;
  const text = await res.text();
  const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
  throw new OpenRouterHttpError(
    `OpenRouter ${op} failed (${res.status}): ${text.slice(0, 300)}`,
    res.status,
    retryAfterMs,
  );
}

// Execute a single OpenRouter HTTP call with per-attempt timeout, retries, Retry-After, and size limit
async function fetchWithRetry(
  fetchFn: FetchLike,
  url: string,
  apiKey: string,
  body: Record<string, unknown>,
  op: string,
  options: OpenRouterResilienceOptions,
): Promise<Response> {
  const maxAttempts = options.maxAttempts ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelayMs = options.baseDelayMs ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs = options.maxDelayMs ?? DEFAULT_MAX_DELAY_MS;
  const attemptTimeoutMs = options.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS;
  const sleepFn = options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));

  let pendingRetryAfterMs: number | undefined;
  const retrySleep = async (backoffMs: number): Promise<void> => {
    const delay =
      pendingRetryAfterMs !== undefined
        ? Math.min(maxDelayMs, pendingRetryAfterMs)
        : backoffMs;
    pendingRetryAfterMs = undefined;
    await sleepFn(delay);
  };

  return withRetry(
    async (_attempt, signal) => {
      const res = await fetchFn(url, {
        method: "POST",
        headers: authHeaders(apiKey),
        body: JSON.stringify(body),
        signal,
      });
      if (!res.ok) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
        pendingRetryAfterMs = retryAfterMs;
        await assertOk(res, op);
      }
      assertMaxContentLength(res, op);
      return res;
    },
    {
      maxAttempts,
      baseDelayMs,
      maxDelayMs,
      attemptTimeoutMs,
      isRetryable: isRetryableOpenRouterError,
      sleep: retrySleep,
      random: options.random,
    },
  );
}

// Retry the primary model, then try fallbackModel once if configured
async function fetchWithFallback(
  fetchFn: FetchLike,
  url: string,
  apiKey: string,
  op: string,
  primaryModel: string,
  fallbackModel: string | undefined,
  buildBody: (model: string) => Record<string, unknown>,
  options: OpenRouterResilienceOptions,
): Promise<Response> {
  try {
    return await fetchWithRetry(fetchFn, url, apiKey, buildBody(primaryModel), op, options);
  } catch (primaryError) {
    if (
      !(primaryError instanceof DomainException) &&
      fallbackModel &&
      fallbackModel !== primaryModel
    ) {
      return await fetchWithRetry(fetchFn, url, apiKey, buildBody(fallbackModel), op, {
        ...options,
        maxAttempts: 1,
      });
    }
    throw primaryError;
  }
}

// OpenRouter chat completions adapter
export class OpenRouterChatProvider implements ChatProvider {
  private readonly apiKey: string;
  private readonly fetchFn: FetchLike;
  private readonly options: OpenRouterResilienceOptions;

  constructor(
    apiKey: string,
    fetchFn: FetchLike = globalThis.fetch,
    options: OpenRouterResilienceOptions = {},
  ) {
    this.apiKey = apiKey;
    this.fetchFn = fetchFn;
    this.options = options;
  }

  async complete(req: ChatRequest): Promise<ProviderResult<string>> {
    const res = await fetchWithFallback(
      this.fetchFn,
      `${OPENROUTER_BASE}/chat/completions`,
      this.apiKey,
      "chat",
      req.model,
      req.fallbackModel ?? this.options.fallbackModel,
      (model) => ({
        model,
        messages: req.messages,
        ...(req.json ? { response_format: { type: "json_object" } } : {}),
        ...(req.params ?? {}),
      }),
      this.options,
    );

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
  private readonly options: OpenRouterResilienceOptions;

  constructor(
    apiKey: string,
    fetchFn: FetchLike = globalThis.fetch,
    options: OpenRouterResilienceOptions = {},
  ) {
    this.apiKey = apiKey;
    this.fetchFn = fetchFn;
    this.options = options;
  }

  async generate(req: ImageRequest): Promise<ProviderResult<Uint8Array>> {
    const res = await fetchWithFallback(
      this.fetchFn,
      `${OPENROUTER_BASE}/chat/completions`,
      this.apiKey,
      "image",
      req.model,
      req.fallbackModel ?? this.options.fallbackModel,
      (model) => ({
        model,
        modalities: ["image", "text"],
        messages: [{ role: "user", content: req.prompt }],
        image_config: { size: req.size },
        ...(req.params ?? {}),
      }),
      this.options,
    );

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
  private readonly options: OpenRouterResilienceOptions;

  constructor(
    apiKey: string,
    fetchFn: FetchLike = globalThis.fetch,
    options: OpenRouterResilienceOptions = {},
  ) {
    this.apiKey = apiKey;
    this.fetchFn = fetchFn;
    this.options = options;
  }

  async synthesize(req: SpeechRequest): Promise<ProviderResult<Uint8Array>> {
    const res = await fetchWithFallback(
      this.fetchFn,
      `${OPENROUTER_BASE}/audio/speech`,
      this.apiKey,
      "speech",
      req.model,
      req.fallbackModel ?? this.options.fallbackModel,
      (model) => ({
        model,
        voice: req.voice,
        input: req.text,
        response_format: "mp3",
        ...(req.params ?? {}),
      }),
      this.options,
    );

    const bytes = new Uint8Array(await res.arrayBuffer());
    return {
      data: bytes,
      usage: {
        chars: req.text.length,
      },
    };
  }
}
