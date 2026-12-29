// Node built-in test runner, assertions, HTTP server and files
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

// Worker transfers under test
import { URL_MAX_AGE_MS, createAssetSource, uploadVideo } from "@vf/render/worker/renderInputs.helper";

const KEY = "work/c/v/assets/1.png";
const signal = new AbortController().signal;

// Presigned URLs numbered by the load that made them
function source(answer: (url: string, signal: AbortSignal) => Promise<Response>, over: { timeoutMs?: number; signal?: AbortSignal } = {}) {
  const clock = { now: 0 };
  const fetched: string[] = [];
  let loads = 0;
  const assets = createAssetSource(
    async () => {
      loads += 1;
      return { manifestUrl: `https://s3/manifest?${loads}`, assetUrls: { [KEY]: `https://s3/image?${loads}` } };
    },
    {
      signal,
      retryDelayMs: 1,
      now: () => clock.now,
      fetchFn: (async (url: string, init: RequestInit) => {
        fetched.push(url);
        return answer(url, init.signal!);
      }) as typeof fetch,
      ...over,
    },
  );
  return { assets, clock, fetched, loads: () => loads };
}

describe("render asset downloads", () => {
  it("reuses the URLs while they are young and asks for new ones when they are old", async () => {
    const s = source(async () => new Response("x"));
    assert.equal(await s.assets.manifest(), "x");
    s.clock.now = URL_MAX_AGE_MS - 1;
    await s.assets.media(KEY, 10, "image");
    assert.equal(s.loads(), 1);
    s.clock.now = URL_MAX_AGE_MS;
    await s.assets.media(KEY, 10, "image");
    assert.deepEqual(s.fetched, ["https://s3/manifest?1", "https://s3/image?1", "https://s3/image?2"]);
  });

  it("asks for new URLs once when one is refused with 403", async () => {
    const s = source(async (url) => new Response("x", { status: url.endsWith("?1") ? 403 : 200 }));
    assert.equal((await s.assets.media(KEY, 10, "image")).byteLength, 1);
    assert.equal(s.loads(), 2);

    const refused = source(async () => new Response("", { status: 403 }));
    await assert.rejects(() => refused.assets.media(KEY, 10, "image"), /Failed to download image: HTTP 403/);
    assert.equal(refused.fetched.length, 2);
  });

  it("times a silent download out and tries again", async () => {
    let calls = 0;
    const s = source(
      (_url, abort) => {
        calls += 1;
        if (calls > 1) return Promise.resolve(new Response("x"));
        return new Promise((_resolve, reject) => abort.addEventListener("abort", () => reject(abort.reason as Error)));
      },
      { timeoutMs: 20 },
    );
    assert.equal((await s.assets.media(KEY, 10, "image")).byteLength, 1);
    assert.equal(calls, 2);
  });

  it("does not retry a missing or oversized file, or an aborted render", async () => {
    const missing = source(async () => new Response("", { status: 404 }));
    await assert.rejects(() => missing.assets.media(KEY, 10, "image"), /HTTP 404/);
    assert.equal(missing.fetched.length, 1);
    await assert.rejects(() => missing.assets.media("other", 10, "image"), /missing presigned URL/);

    const big = source(async () => new Response("0123456789+"));
    await assert.rejects(() => big.assets.media(KEY, 10, "image"), /Validation: image exceeds 10 bytes/);
    assert.equal(big.fetched.length, 1);

    const aborted = source(async () => new Response("x"), { signal: AbortSignal.abort(new Error("shutdown")) });
    await assert.rejects(() => aborted.assets.media(KEY, 10, "image"), /shutdown/);
    assert.equal(aborted.fetched.length, 0);
  });
});

describe("render upload", () => {
  it("sends the file with its length and type, and again after a server error", async () => {
    const dir = mkdtempSync(join(tmpdir(), "vf-upload-"));
    const path = join(dir, "final.mp4");
    const content = Buffer.alloc(300_000, 7);
    writeFileSync(path, content);
    const seen: Array<{ length?: string; type?: string; encoding?: string; same: boolean }> = [];
    const server = createServer((req, res) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        const { "content-length": length, "content-type": type, "transfer-encoding": encoding } = req.headers;
        seen.push({ length, type, encoding, same: Buffer.concat(chunks).equals(content) });
        res.writeHead(seen.length === 1 ? 503 : 200).end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      await uploadVideo(`http://127.0.0.1:${(server.address() as AddressInfo).port}/final.mp4`, path, { signal, retryDelayMs: 1 });
      // S3 refuses a chunked body, so the length must be known
      const sent = { length: "300000", type: "video/mp4", encoding: undefined, same: true };
      assert.deepEqual(seen, [sent, sent]);
    } finally {
      server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
