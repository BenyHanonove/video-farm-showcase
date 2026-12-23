// Node built-in crypto for idempotency keys
import { createHash } from "node:crypto";

// Shared typed errors, strict JSON types, and retry/timeout primitives (no AWS imports)
import { DomainException, logger, type JsonObject } from "@vf/shared";
import { TimeoutError, withRetry } from "@vf/runtime/retry/index";

// Provider interfaces, param sanitiser, injectable fetch type, and OpenRouter constants/types
import {
  CHAT_TIMEOUT_MS,
  COST_LOOKUP_DELAYS_MS,
  COST_LOOKUP_TIMEOUT_MS,
  DEFAULT_ATTEMPT_TIMEOUT_MS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_MAX_DELAY_MS,
  IMAGE_TIMEOUT_MS,
  MAX_PROVIDER_ERROR_CHARS,
  MAX_RESPONSE_BYTES,
  MAX_VIDEO_BYTES,
  NETWORK_ERROR_CODES,
  OPENROUTER_BASE,
  VIDEO_DOWNLOAD_TIMEOUT_MS,
} from "@vf/providers/clients/src/consts/openrouter.consts";
import { applyParams } from "@vf/providers/clients/src/modelParams.helper";
import type { OpenRouterResilienceOptions } from "@vf/providers/clients/src/types/openrouter.types";
import type {
  ChatProvider,
  ChatRequest,
  FetchLike,
  ImageProvider,
  ImageRequest,
  ProviderResult,
  SpeechProvider,
  SpeechRequest,
  VideoJobState,
  VideoProvider,
  VideoRequest,
} from "@vf/providers/clients/src/types/providers.types";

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
function isRetryableOpenRouterError(error: Error & { code?: string }): boolean {
  if (error instanceof DomainException) return false;
  if (error instanceof OpenRouterHttpError) return error.retryable;
  if (error instanceof TimeoutError) return true;
  if (error instanceof TypeError) return true;
  if (
    error.name === "TimeoutError" ||
    error.name === "AbortError" ||
    error.name === "FetchError"
  ) {
    return true;
  }
  if (typeof error.code === "string" && NETWORK_ERROR_CODES.has(error.code)) {
    return true;
  }
  return false;
}

// A timed-out request may still be generated and billed, so paid generations are never repeated after one
function isTimeoutError(error: Error): boolean {
  return error.name === "TimeoutError" || error.name === "AbortError";
}

// Every provider failure leaves as a typed error whose text is safe to show: no keys, bounded length
function providerFailure(error: Error, op: string): DomainException {
  if (error instanceof DomainException) return error;
  const text = isTimeoutError(error)
    ? `OpenRouter ${op} timed out`
    : error instanceof OpenRouterHttpError
      ? error.message
      : `OpenRouter ${op} request failed: ${error.message}`;
  return new DomainException("Upstream", text.replace(/sk-[\w-]+/g, "[key]").slice(0, MAX_PROVIDER_ERROR_CHARS));
}

// Build standard OpenRouter authorization and JSON headers
function authHeaders(apiKey: string, json = true): Record<string, string> {
  return {
    Authorization: `Bearer ${apiKey}`,
    ...(json ? { "Content-Type": "application/json" } : {}),
  };
}

// PNG (8-byte) and JPEG (3-byte) magic signatures
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

// Verify an 8-byte PNG magic header
export function isPng(bytes: Uint8Array): boolean {
  if (bytes.length < PNG_MAGIC.length) return false;
  for (let i = 0; i < PNG_MAGIC.length; i += 1) {
    if (bytes[i] !== PNG_MAGIC[i]) return false;
  }
  return true;
}

// Verify a JPEG SOI/marker magic prefix
function isJpeg(bytes: Uint8Array): boolean {
  return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
}

// Content type of a generated image (only PNG and JPEG pass the adapter)
export function imageContentType(bytes: Uint8Array): "image/png" | "image/jpeg" {
  return isJpeg(bytes) ? "image/jpeg" : "image/png";
}

// Reject oversized responses declared via Content-Length with a typed Upstream error
function assertMaxContentLength(res: Response, op: string, maxBytes = MAX_RESPONSE_BYTES): void {
  const raw = res.headers.get("content-length");
  if (!raw) return;
  const bytes = Number(raw);
  if (Number.isFinite(bytes) && bytes > maxBytes) {
    throw new DomainException(
      "Upstream",
      `OpenRouter ${op} response too large (${bytes} bytes exceeds ${maxBytes} byte limit)`,
    );
  }
}

// Stream response bytes while enforcing a hard byte cap even for chunked responses
async function readCappedBytes(
  res: Response,
  op: string,
  maxBytes = MAX_RESPONSE_BYTES,
): Promise<Uint8Array> {
  if (!res.body) {
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > maxBytes) {
      throw new DomainException(
        "Upstream",
        `OpenRouter ${op} response too large (${buf.byteLength} bytes exceeds ${maxBytes} byte limit)`,
      );
    }
    return buf;
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new DomainException(
          "Upstream",
          `OpenRouter ${op} streamed response too large (${total} bytes exceeds ${maxBytes} byte limit)`,
        );
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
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

// Execute a single OpenRouter HTTP call (POST with a body, otherwise GET) with per-attempt timeout, retries, Retry-After, and size limit
async function fetchWithRetry(
  fetchFn: FetchLike,
  url: string,
  apiKey: string,
  body: JsonObject | null,
  op: string,
  options: OpenRouterResilienceOptions,
  deadline?: AbortSignal,
  extraHeaders: Record<string, string> = {},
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
        method: body ? "POST" : "GET",
        headers: { ...authHeaders(apiKey, body !== null), ...extraHeaders },
        ...(body ? { body: JSON.stringify(body) } : {}),
        signal: deadline ? AbortSignal.any([signal, deadline]) : signal,
      });
      if (!res.ok) {
        const retryAfterMs = parseRetryAfterMs(res.headers.get("retry-after"));
        pendingRetryAfterMs = retryAfterMs;
        await assertOk(res, op);
      }
      assertMaxContentLength(res, op, options.maxResponseBytes);
      return res;
    },
    {
      maxAttempts,
      baseDelayMs,
      maxDelayMs,
      attemptTimeoutMs,
      isRetryable: (error) => !(deadline && isTimeoutError(error)) && isRetryableOpenRouterError(error),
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
  buildBody: (model: string) => JsonObject,
  options: OpenRouterResilienceOptions,
  deadline?: AbortSignal,
): Promise<Response> {
  try {
    return await fetchWithRetry(fetchFn, url, apiKey, buildBody(primaryModel), op, options, deadline);
  } catch (primaryError) {
    if (
      !(primaryError instanceof DomainException) &&
      !(deadline && primaryError instanceof Error && isTimeoutError(primaryError)) &&
      fallbackModel &&
      fallbackModel !== primaryModel
    ) {
      return await fetchWithRetry(fetchFn, url, apiKey, buildBody(fallbackModel), op, {
        ...options,
        maxAttempts: 1,
      }, deadline);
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
    return this.requestCompletion(req).catch((error: Error) => {
      throw providerFailure(error, "chat");
    });
  }

  private async requestCompletion(req: ChatRequest): Promise<ProviderResult<string>> {
    const timeoutMs = this.options.attemptTimeoutMs ?? CHAT_TIMEOUT_MS;
    const res = await fetchWithFallback(
      this.fetchFn,
      `${OPENROUTER_BASE}/chat/completions`,
      this.apiKey,
      "chat",
      req.model,
      req.fallbackModel ?? this.options.fallbackModel,
      (model) =>
        applyParams(
          {
            model,
            messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
            // Reasoning tokens count against max_tokens, so keep them few
            reasoning: { effort: "low" },
            ...(req.json ? { response_format: { type: "json_object" } } : {}),
          },
          req.params,
          "chat",
        ),
      { ...this.options, attemptTimeoutMs: timeoutMs },
      AbortSignal.timeout(timeoutMs),
    );

    const body = (await res.json()) as {
      choices?: Array<{ message?: { content?: string }; finish_reason?: string }>;
      usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number };
    };
    const truncated = body.choices?.[0]?.finish_reason === "length";
    const content = body.choices?.[0]?.message?.content ?? (truncated ? "" : undefined);
    if (typeof content !== "string") {
      throw new Error("OpenRouter chat response missing message content");
    }

    return {
      data: content,
      ...(truncated ? { truncated } : {}),
      usage: {
        usd: body.usage?.cost,
        inputTokens: body.usage?.prompt_tokens,
        outputTokens: body.usage?.completion_tokens,
      },
    };
  }
}

// OpenRouter image generation adapter (images endpoint, base64 response)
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
    return this.requestImage(req).catch((error: Error) => {
      throw providerFailure(error, "image");
    });
  }

  private async requestImage(req: ImageRequest): Promise<ProviderResult<Uint8Array>> {
    const attemptTimeoutMs = this.options.attemptTimeoutMs ?? IMAGE_TIMEOUT_MS;
    const res = await fetchWithFallback(
      this.fetchFn,
      `${OPENROUTER_BASE}/images`,
      this.apiKey,
      "image",
      req.model,
      req.fallbackModel ?? this.options.fallbackModel,
      (model) => ({ model, prompt: req.prompt, aspect_ratio: "16:9", n: 1 }),
      { ...this.options, attemptTimeoutMs },
      AbortSignal.timeout(attemptTimeoutMs),
    );

    const rawBytes = await readCappedBytes(res, "image");
    let body: {
      data?: Array<{ b64_json?: string }>;
      usage?: { cost?: number };
    };
    try {
      body = JSON.parse(new TextDecoder().decode(rawBytes)) as typeof body;
    } catch {
      throw new DomainException("Upstream", "OpenRouter image response is not valid JSON");
    }

    const base64 = body.data?.[0]?.b64_json;
    if (!base64) {
      throw new DomainException("Upstream", "OpenRouter image response missing base64 image data");
    }
    const decoded = new Uint8Array(Buffer.from(base64, "base64"));
    if (decoded.byteLength > MAX_RESPONSE_BYTES) {
      throw new DomainException(
        "Upstream",
        `OpenRouter decoded image too large (${decoded.byteLength} bytes exceeds ${MAX_RESPONSE_BYTES} byte limit)`,
      );
    }
    if (!isPng(decoded) && !isJpeg(decoded)) {
      throw new DomainException("Upstream", "OpenRouter image response is not a valid PNG or JPEG");
    }
    return {
      data: decoded,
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
    return this.requestSpeech(req).catch((error: Error) => {
      throw providerFailure(error, "speech");
    });
  }

  private async requestSpeech(req: SpeechRequest): Promise<ProviderResult<Uint8Array>> {
    const res = await fetchWithFallback(
      this.fetchFn,
      `${OPENROUTER_BASE}/audio/speech`,
      this.apiKey,
      "speech",
      req.model,
      req.fallbackModel ?? this.options.fallbackModel,
      (model) =>
        applyParams(
          {
            model,
            voice: req.voice,
            input: req.text,
            response_format: "mp3",
          },
          req.params,
          "speech",
        ),
      this.options,
      AbortSignal.timeout(this.options.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS),
    );

    const bytes = await readCappedBytes(res, "speech");
    return {
      data: bytes,
      usage: {
        usd: await this.generationCost(res.headers.get("x-generation-id")),
        chars: req.text.length,
      },
    };
  }

  // The audio response carries no cost, so it is read by generation id; a failed lookup never loses the audio
  private async generationCost(id: string | null): Promise<number | undefined> {
    const sleep = this.options.sleep ?? ((ms: number) => new Promise((resolve) => setTimeout(resolve, ms)));
    let reason = "the response has no generation id";
    try {
      for (let attempt = 0; id; attempt += 1) {
        const res = await this.fetchFn(`${OPENROUTER_BASE}/generation?id=${encodeURIComponent(id)}`, {
          headers: authHeaders(this.apiKey, false),
          signal: AbortSignal.timeout(COST_LOOKUP_TIMEOUT_MS),
        });
        const delayMs = COST_LOOKUP_DELAYS_MS[attempt];
        if (res.status === 404 && delayMs !== undefined) {
          await sleep(delayMs);
          continue;
        }
        if (res.ok) {
          const body = (await res.json()) as { data?: { total_cost?: number } };
          if (typeof body.data?.total_cost === "number") return body.data.total_cost;
        }
        reason = `status ${res.status} without a cost`;
        break;
      }
    } catch (error) {
      reason = error instanceof Error ? error.message : "lookup failed";
    }
    logger.warn("OpenRouter speech cost unknown, an estimate is recorded", { generationId: id, reason });
    return undefined;
  }
}

// Fields of GET /videos/models that decide what a request may contain (null or absent = not advertised)
interface VideoModelInfo {
  id: string;
  supported_durations?: number[] | null;
  supported_resolutions?: string[] | null;
  supported_aspect_ratios?: string[] | null;
  required_input_modalities?: string[] | null;
  output_modalities?: Array<{ supported_parameters?: { generate_audio?: JsonObject } }>;
}

// OpenRouter video generation adapter (asynchronous text to video jobs)
export class OpenRouterVideoProvider implements VideoProvider {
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

  async checkModel(model: string): Promise<void> {
    const info = await this.modelInfo(model).catch((error: Error) => {
      throw providerFailure(error, "video models");
    });
    const extra = (info.required_input_modalities ?? []).filter((m) => m !== "text");
    if (extra.length > 0) {
      throw new DomainException("Validation", `Video model "${model}" needs ${extra.join(" and ")} input; select a text-to-video model`);
    }
  }

  async submit(req: VideoRequest): Promise<{ jobId: string }> {
    return this.requestSubmit(req).catch((error: Error) => {
      throw providerFailure(error, "video");
    });
  }

  async check(jobId: string): Promise<VideoJobState> {
    return this.requestCheck(jobId).catch((error: Error): VideoJobState => {
      // 409: completed but not downloadable yet. 404 and 410: the job or its clip is gone for good
      if (error instanceof OpenRouterHttpError && error.status === 409) return { status: "running" };
      if (error instanceof OpenRouterHttpError && [404, 410].includes(error.status)) {
        return { status: "failed", message: error.message, usage: {} };
      }
      // The job was paid for; a poll that fails for a passing reason is tried again later
      if (isRetryableOpenRouterError(error)) return { status: "running", unreachable: true };
      throw providerFailure(error, "video");
    });
  }

  private async requestSubmit(req: VideoRequest): Promise<{ jobId: string }> {
    const body = await this.buildBody(req);
    // The idempotency key makes a repeated submit return the first job, so retries never pay twice
    const key = createHash("sha256").update(req.requestKey).update(JSON.stringify(body)).digest("hex");
    const res = await fetchWithRetry(
      this.fetchFn,
      `${OPENROUTER_BASE}/videos`,
      this.apiKey,
      body,
      "video",
      this.options,
      AbortSignal.timeout(this.options.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS),
      { "Idempotency-Key": key },
    );
    const job = (await res.json()) as { id?: string };
    if (!job.id) throw new DomainException("Upstream", "OpenRouter video response is missing the job id");
    return { jobId: job.id };
  }

  private async modelInfo(id: string): Promise<VideoModelInfo> {
    const res = await fetchWithRetry(this.fetchFn, `${OPENROUTER_BASE}/videos/models`, this.apiKey, null, "video models", this.options);
    const { data } = (await res.json()) as { data?: VideoModelInfo[] };
    const model = data?.find((m) => m.id === id);
    if (!model) throw new DomainException("Upstream", `OpenRouter has no video model "${id}"`);
    return model;
  }

  // Only parameters the model lists are sent; the shortest duration that covers the narration, else the longest
  private async buildBody(req: VideoRequest): Promise<JsonObject> {
    const model = await this.modelInfo(req.model);
    const durations = (model.supported_durations ?? []).filter((d) => d > 0).sort((a, b) => a - b);
    const duration = durations.find((d) => d >= req.minSeconds) ?? durations.at(-1);
    return {
      model: req.model,
      prompt: req.prompt,
      ...(duration ? { duration } : {}),
      ...(model.supported_resolutions?.includes("720p") ? { resolution: "720p" } : {}),
      ...(model.supported_aspect_ratios?.includes("16:9") ? { aspect_ratio: "16:9" } : {}),
      ...(model.output_modalities?.some((o) => o.supported_parameters?.generate_audio) ? { generate_audio: false } : {}),
    };
  }

  private async requestCheck(jobId: string): Promise<VideoJobState> {
    const url = `${OPENROUTER_BASE}/videos/${encodeURIComponent(jobId)}`;
    const res = await fetchWithRetry(this.fetchFn, url, this.apiKey, null, "video", this.options);
    const job = (await res.json()) as { status?: string; error?: string; unsigned_urls?: string[]; usage?: { cost?: number } };
    const usage = { usd: job.usage?.cost };
    if (job.status === "failed" || job.status === "cancelled" || job.status === "expired") {
      return { status: "failed", message: `${job.status}: ${job.error ?? "no reason given"}`, usage };
    }
    if (job.status !== "completed") return { status: "running" };

    const clipUrl = job.unsigned_urls?.[0];
    if (!clipUrl) return { status: "failed", message: "completed without a video", usage };
    // The key goes to OpenRouter only
    if (!clipUrl.startsWith(`${OPENROUTER_BASE}/videos/`)) {
      throw new DomainException("Upstream", "OpenRouter returned an unexpected video address");
    }
    try {
      const clip = await fetchWithRetry(
        this.fetchFn,
        clipUrl,
        this.apiKey,
        null,
        "video download",
        { ...this.options, attemptTimeoutMs: VIDEO_DOWNLOAD_TIMEOUT_MS, maxResponseBytes: MAX_VIDEO_BYTES },
        AbortSignal.timeout(VIDEO_DOWNLOAD_TIMEOUT_MS),
      );
      return { status: "completed", clip: await readCappedBytes(clip, "video download", MAX_VIDEO_BYTES), usage };
    } catch (error) {
      // The clip of a billed job is gone: fail it, but keep what it cost
      if (error instanceof OpenRouterHttpError && [404, 410].includes(error.status)) {
        return { status: "failed", message: error.message, usage };
      }
      throw error;
    }
  }
}
