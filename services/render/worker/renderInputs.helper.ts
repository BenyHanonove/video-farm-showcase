// Node file streaming for uploads
import { openAsBlob } from "node:fs";

// Runtime service client and retry helper
import { callService, withRetry, type LambdaSendClient } from "@vf/runtime";

// Shared reply contracts and types
import {
  RenderInputsContractSchema,
  RenderOutputContractSchema,
  type LayerResponse,
  type RenderInputsContract,
  type RenderOutputContract,
  type RequestContext,
  type Stage,
} from "@vf/shared";

const CALL_TIMEOUT_MS = 25_000;
const DOWNLOAD_TIMEOUT_MS = 2 * 60_000;
const UPLOAD_TIMEOUT_MS = 15 * 60_000;
const MAX_TRANSFER_ATTEMPTS = 3;
// The URLs are signed for an hour; ask for new ones well before that
export const URL_MAX_AGE_MS = 45 * 60_000;

// Fresh presigned GET URLs of one attempt, or stale when a newer attempt exists
export async function fetchRenderInputs(
  client: LambdaSendClient,
  stage: Stage,
  job: { channelId: string; videoId: string; attempt: number; manifestKey: string },
  ctx: RequestContext,
): Promise<LayerResponse<RenderInputsContract>> {
  const target = { owner: "videos", fn: "render", stage, attemptTimeoutMs: CALL_TIMEOUT_MS } as const;
  const { channelId, videoId, attempt, manifestKey } = job;
  return callService(client, target, "render.inputs", { channelId, videoId, attempt, manifestKey }, ctx, RenderInputsContractSchema);
}

// Fresh presigned PUT URL of the finished video
export async function fetchOutputUrl(
  client: LambdaSendClient,
  stage: Stage,
  video: { channelId: string; videoId: string; key?: string },
  ctx: RequestContext,
): Promise<LayerResponse<RenderOutputContract>> {
  const target = { owner: "videos", fn: "render", stage, attemptTimeoutMs: CALL_TIMEOUT_MS } as const;
  return callService(client, target, "render.outputUrl", { ...video }, ctx, RenderOutputContractSchema);
}

// A transfer the server answered with an error status
class HttpError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

// A refusal that another attempt cannot change
class RefusedError extends Error {}

interface TransferOptions {
  signal: AbortSignal;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  retryDelayMs?: number;
}

// Retry timeouts, dropped connections and server errors, but never once the render itself is aborted
async function transfer<T>(opts: TransferOptions, defaultTimeoutMs: number, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const timeoutMs = opts.timeoutMs ?? defaultTimeoutMs;
  return withRetry(
    (_attempt, timeout) => {
      opts.signal.throwIfAborted();
      return run(AbortSignal.any([opts.signal, timeout]));
    },
    {
      maxAttempts: MAX_TRANSFER_ATTEMPTS,
      baseDelayMs: opts.retryDelayMs ?? 1_000,
      maxDelayMs: 10_000,
      attemptTimeoutMs: timeoutMs,
      isRetryable: (err) => {
        if (opts.signal.aborted || err instanceof RefusedError) return false;
        return !(err instanceof HttpError) || err.status === 429 || err.status >= 500;
      },
    },
  );
}

export interface RenderUrls {
  manifestUrl: string;
  assetUrls: Record<string, string>;
}

// Downloads of one render; URLs are renewed when they grow old or are refused
export function createAssetSource(
  loadUrls: () => Promise<RenderUrls>,
  opts: TransferOptions & { now?: () => number },
) {
  const now = opts.now ?? Date.now;
  const fetchFn = opts.fetchFn ?? fetch;
  let urls: RenderUrls | undefined;
  let loadedAt = 0;

  const load = async (): Promise<RenderUrls> => {
    urls = await loadUrls();
    loadedAt = now();
    return urls;
  };
  const current = async () => (urls && now() - loadedAt < URL_MAX_AGE_MS ? urls : load());

  async function download<T>(pick: (from: RenderUrls) => string, label: string, read: (res: Response) => Promise<T>): Promise<T> {
    const get = (url: string) =>
      transfer(opts, DOWNLOAD_TIMEOUT_MS, async (signal) => {
        const res = await fetchFn(url, { signal });
        if (!res.ok) throw new HttpError(`Failed to download ${label}: HTTP ${res.status}`, res.status);
        return read(res);
      });
    try {
      return await get(pick(await current()));
    } catch (err) {
      // A URL can die before its hour, together with the session that signed it
      if (!(err instanceof HttpError) || err.status !== 403) throw err;
      return get(pick(await load()));
    }
  }

  return {
    manifest: () => download((from) => from.manifestUrl, "manifest", (res) => res.text()),

    // One manifest asset, refused when it is too big before and after reading
    media: (key: string, maxBytes: number, label: string): Promise<Uint8Array> =>
      download(
        (from) => {
          const url = from.assetUrls[key];
          if (!url) throw new Error(`Validation: missing presigned URL for ${label} (${key})`);
          return url;
        },
        label,
        async (res) => {
          const tooBig = `Validation: ${label} exceeds ${maxBytes} bytes`;
          const contentLength = res.headers.get("content-length");
          if (contentLength !== null && Number(contentLength) > maxBytes) throw new RefusedError(tooBig);
          const bytes = new Uint8Array(await res.arrayBuffer());
          if (bytes.byteLength > maxBytes) throw new RefusedError(tooBig);
          return bytes;
        },
      ),
  };
}

// Upload the finished video from disk without reading it into memory
export async function uploadVideo(url: string, path: string, opts: TransferOptions): Promise<void> {
  const fetchFn = opts.fetchFn ?? fetch;
  const body = await openAsBlob(path);
  await transfer(opts, UPLOAD_TIMEOUT_MS, async (signal) => {
    const res = await fetchFn(url, { method: "PUT", headers: { "Content-Type": "video/mp4" }, body, signal });
    if (!res.ok) throw new HttpError(`Failed to upload rendered video: HTTP ${res.status}`, res.status);
  });
}
