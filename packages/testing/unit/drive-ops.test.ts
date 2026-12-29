// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// AWS SDK commands recognised by the in-memory fakes
import { InvokeCommand } from "@aws-sdk/client-lambda";
import { GetObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";
import { GetCommand, UpdateCommand } from "@aws-sdk/lib-dynamodb";

// Shared JSON types and helpers
import { err, ok, type JsonObject, type JsonValue } from "@vf/shared";

// Archive operation and helpers under test
import { toVideoDto, type VideoRecord } from "@vf/videos/domain/video.domain";
import { sceneAssetKey } from "@vf/videos/infrastructure/build/assetKeys.helper";
import { archiveVideo, DRIVE_CHUNK_BYTES, type DriveDeps } from "@vf/videos/infrastructure/drive/drive.ops";

const CHANNEL = "01ARZ3NDEKTSV4RRFFQ69G5FAV";
const VIDEO = "01ARZ3NDEKTSV4RRFFQ69G5FB0";
const FINAL_KEY = `videos/${CHANNEL}/${VIDEO}/render/final.mp4`;
const THUMB_KEY = `videos/${CHANNEL}/${VIDEO}/thumb.png`;
const SCRIPT_KEY = `work/${CHANNEL}/${VIDEO}/script.json`;
const SCENES_KEY = `work/${CHANNEL}/${VIDEO}/scenes.json`;
const HIDDEN = ["TOP-SECRET", "REFRESH-TOKEN", "ACCESS-TOKEN", "upload_id"];

interface DriveFile {
  id: string;
  name: string;
  parent: string;
  folder: boolean;
  size: number;
  trashed?: boolean;
}

interface Reply {
  status: number;
  headers?: Record<string, string>;
  body?: JsonValue;
}

const queryValue = (query: string, pattern: RegExp) => pattern.exec(query)?.[1]?.replace(/\\(.)/g, "$1");

// In-memory S3, Video row and Google Drive that keeps resumable sessions
function makeWorld(options: { objects?: Record<string, string | Buffer>; channelName?: string; status?: string; secret?: string | undefined } = {}) {
  const objects = new Map<string, { body: Buffer; etag: string }>();
  const put = (key: string, body: string | Buffer, etag: string) => objects.set(key, { body: Buffer.from(body), etag });
  for (const [key, body] of Object.entries(options.objects ?? { [FINAL_KEY]: "final video" })) put(key, body, `"etag-${key}"`);

  const row: JsonObject = {
    owner: "owner-1", channelId: CHANNEL, id: VIDEO, pitchId: VIDEO, status: options.status ?? "awaiting_approval",
    steps: {}, costs: {}, reviewComments: [], createdAt: 1, timestamp: 77, lastEditor: "workflow",
  };
  const files: DriveFile[] = [];
  const sessions = new Map<string, { fileId?: string; name: string; parent: string; received: number; done?: string }>();
  const ranges: string[] = [];
  const requests: string[] = [];
  const clock = { now: 1_000 };
  // One-off replies served before the normal behaviour, by request kind
  const script: { put: Reply[]; token: Reply[]; start: Reply[] } = { put: [], token: [], start: [] };
  // Answer lost after the folder was created
  const lost = { creates: 0 };
  const sleeps: number[] = [];

  const notFound = () => Object.assign(new Error("missing"), { name: "NotFound", $metadata: { httpStatusCode: 404 } });
  const s3 = {
    async send(cmd: object) {
      if (cmd instanceof HeadObjectCommand) {
        const found = objects.get(cmd.input.Key ?? "");
        if (!found) throw notFound();
        return { ETag: found.etag, ContentLength: found.body.length, ContentType: "application/octet-stream" };
      }
      if (cmd instanceof GetObjectCommand) {
        const found = objects.get(cmd.input.Key ?? "");
        if (!found) throw notFound();
        const range = /bytes=(\d+)-(\d+)/.exec(cmd.input.Range ?? "");
        const body = range ? found.body.subarray(Number(range[1]), Number(range[2]) + 1) : found.body;
        return { Body: { transformToString: async () => body.toString(), transformToByteArray: async () => new Uint8Array(body) } };
      }
      throw new Error("unexpected S3 command");
    },
  };

  const conflict = () => Object.assign(new Error("conditional"), { name: "ConditionalCheckFailedException" });
  const doc = {
    async send(cmd: object) {
      if (cmd instanceof GetCommand && cmd.input.TableName === "videos") return { Item: structuredClone(row) };
      if (cmd instanceof GetCommand) return { Item: { owner: "owner-1", id: CHANNEL, name: options.channelName ?? "Space" } };
      if (!(cmd instanceof UpdateCommand)) throw new Error("unexpected DynamoDB command");
      const values = (cmd.input.ExpressionAttributeValues ?? {}) as JsonObject;
      const lease = Number(row.driveLeaseUntil ?? 0);
      if (":until" in values) {
        const allowed = Object.entries(values).some(([name, value]) => name.startsWith(":s") && value === row.status);
        if (!allowed || lease > Number(values[":now"])) throw conflict();
        row.driveLeaseUntil = values[":until"]!;
      } else {
        if (lease !== values[":mine"]) throw conflict();
        if (":upload" in values) row.driveUpload = structuredClone(values[":upload"]!);
        if (":drive" in values) row.drive = structuredClone(values[":drive"]!);
        if (cmd.input.UpdateExpression?.includes("REMOVE driveLeaseUntil")) delete row.driveLeaseUntil;
      }
      return { Attributes: structuredClone(row) };
    },
  };

  const respond = ({ status, headers, body }: Reply) =>
    new Response(body === undefined || status === 308 ? null : JSON.stringify(body), { status, headers });

  const finish = (session: { fileId?: string; name: string; parent: string; done?: string }, size: number): Reply => {
    let file = files.find((f) => f.id === session.fileId);
    if (file) file.size = size;
    else files.push((file = { id: `file-${files.length + 1}`, name: session.name, parent: session.parent, folder: false, size }));
    session.done = file.id;
    return { status: 200, body: { id: file.id } };
  };

  const fakeFetch = async (target: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(String(target));
    const method = init.method ?? "GET";
    const headers = new Headers(init.headers);
    requests.push(`${method} ${url.pathname}`);
    if (url.host === "oauth2.googleapis.com") {
      return respond(script.token.shift() ?? { status: 200, body: { access_token: "ACCESS-TOKEN", expires_in: 3600 } });
    }
    const sessionId = url.searchParams.get("upload_id");
    if (method === "PUT" && sessionId) {
      const contentRange = headers.get("content-range") ?? "";
      ranges.push(contentRange);
      const forced = script.put.shift();
      if (forced) return respond(forced);
      const session = sessions.get(sessionId);
      if (!session) return respond({ status: 404 });
      const total = Number(contentRange.split("/")[1]);
      const sent = /bytes (\d+)-(\d+)\//.exec(contentRange);
      if (session.done) return respond({ status: 200, body: { id: session.done } });
      if (sent) {
        assert.equal(Number(sent[1]), session.received, "chunk must start where Drive stopped");
        session.received = Number(sent[2]) + 1;
      }
      if (session.received === total) return respond(finish(session, total));
      return respond({ status: 308, ...(session.received > 0 ? { headers: { range: `bytes=0-${session.received - 1}` } } : {}) });
    }
    assert.equal(headers.get("authorization"), "Bearer ACCESS-TOKEN");
    if (url.pathname.startsWith("/upload/drive/v3/files")) {
      const forced = script.start.shift();
      if (forced) return respond(forced);
      const fileId = url.pathname.split("/")[5];
      if (fileId && !files.some((f) => f.id === fileId)) return respond({ status: 404 });
      const meta = JSON.parse(String(init.body)) as { name: string; parents?: string[] };
      const id = `s${sessions.size + 1}`;
      sessions.set(id, { ...(fileId ? { fileId } : {}), name: meta.name, parent: meta.parents?.[0] ?? "", received: 0 });
      return respond({ status: 200, headers: { location: `https://www.googleapis.com/upload/drive/v3/files?upload_id=${id}` } });
    }
    if (method === "POST") {
      const meta = JSON.parse(String(init.body)) as { name: string; parents?: string[] };
      const folder = { id: `folder-${files.length + 1}`, name: meta.name, parent: meta.parents?.[0] ?? "", folder: true, size: 0 };
      files.push(folder);
      if (lost.creates-- > 0) throw new Error("socket closed");
      return respond({ status: 200, body: { id: folder.id } });
    }
    const query = url.searchParams.get("q");
    if (query !== null) {
      const name = queryValue(query, /name = '((?:\\.|[^'\\])*)'/);
      const parent = queryValue(query, /'([^']+)' in parents/);
      const hits = files.filter((f) => f.folder && !f.trashed && f.name === name && (parent === undefined || f.parent === parent));
      return respond({ status: 200, body: { files: hits.map((f) => ({ id: f.id })) } });
    }
    const file = files.find((f) => f.id === url.pathname.split("/").at(-1));
    return respond(file ? { status: 200, body: { id: file.id, trashed: file.trashed ?? false } } : { status: 404 });
  };

  const lambda = {
    async send(cmd: object) {
      if (!(cmd instanceof InvokeCommand)) throw new Error("unexpected lambda command");
      const body = JSON.parse(Buffer.from(cmd.input.Payload as Uint8Array).toString("utf8")) as { op: string };
      const respond = (res: object) => ({ Payload: Buffer.from(JSON.stringify(res), "utf8") });
      if (body.op === "secret.driveAccessToken") {
        if ("secret" in options && options.secret === undefined) return respond(ok({ connected: false }));
        if ("secret" in options && options.secret !== undefined) {
          return respond(err("Upstream", "Google Drive credentials invalid"));
        }
        return respond(ok({ connected: true, accessToken: "ACCESS-TOKEN", expiresAt: clock.now + 3_600_000 }));
      }
      if (body.op === "channel.get") {
        return respond(
          ok({
            id: CHANNEL,
            name: options.channelName ?? "Space",
            language: "en",
            status: "active",
            bibleStatus: "approved",
            artStyleId: "01HZX3K5N8Q2R4T6V8W0Y1Z3C7",
          }),
        );
      }
      return respond(err("Upstream", `unexpected op ${body.op}`));
    },
  };

  const deps: DriveDeps = {
    doc: doc as never,
    s3: s3 as never,
    videoTable: "videos",
    assetsBucket: "bucket",
    fetch: fakeFetch as typeof fetch,
    stage: "dev",
    lambda,
    now: () => clock.now,
    sleep: async (ms) => void sleeps.push(ms),
  };
  const run = () => archiveVideo(deps, { channelId: CHANNEL, videoId: VIDEO });
  const uploaded = () => files.filter((f) => !f.folder);
  return { deps, run, row, files, uploaded, sessions, ranges, requests, script, lost, sleeps, clock, put, objects };
}

const bigVideo = () => ({ [FINAL_KEY]: Buffer.alloc(DRIVE_CHUNK_BYTES * 2 + 500, 1) });
const SIZE = DRIVE_CHUNK_BYTES * 2 + 500;
const RATE_LIMITED: Reply = { status: 403, body: { error: { errors: [{ reason: "userRateLimitExceeded" }] } } };

describe("Drive archive upload", () => {
  it("sends a 3-chunk file with correct ranges and saves the link", async () => {
    const w = makeWorld({ objects: bigVideo() });
    assert.deepEqual(await w.run(), { ok: true, data: { pending: false } });
    assert.equal(DRIVE_CHUNK_BYTES % (256 * 1024), 0);
    assert.deepEqual(w.ranges, [
      `bytes 0-${DRIVE_CHUNK_BYTES - 1}/${SIZE}`,
      `bytes ${DRIVE_CHUNK_BYTES}-${DRIVE_CHUNK_BYTES * 2 - 1}/${SIZE}`,
      `bytes ${DRIVE_CHUNK_BYTES * 2}-${SIZE - 1}/${SIZE}`,
    ]);
    const [file] = w.uploaded();
    const folder = w.files.find((f) => f.name === VIDEO);
    assert.equal(file?.size, SIZE);
    assert.equal(file?.parent, folder?.id);
    assert.deepEqual(w.row.drive, { fileId: file?.id, folderId: folder?.id, webViewLink: `https://drive.google.com/file/d/${file?.id}/view` });
  });

  it("continues from what Drive reports after a 308 that kept only part of a chunk", async () => {
    const w = makeWorld({ objects: bigVideo() });
    const kept = 256 * 1024;
    w.script.put.push({ status: 308, headers: { range: `bytes=0-${kept - 1}` } });
    const original = w.sessions.set.bind(w.sessions);
    w.sessions.set = (id, session) => original(id, { ...session, received: kept });
    assert.equal((await w.run()).ok, true);
    assert.equal(w.ranges[1], `bytes ${kept}-${kept + DRIVE_CHUNK_BYTES - 1}/${SIZE}`);
    assert.equal(w.uploaded()[0]?.size, SIZE);
  });

  it("stops when the call budget is used and resumes the saved session on the next call", async () => {
    const w = makeWorld({ objects: bigVideo() });
    w.deps.now = () => (w.clock.now += 150_000);
    assert.deepEqual(await w.run(), { ok: true, data: { pending: true } });
    assert.equal(w.row.drive, undefined);
    assert.equal(w.row.driveLeaseUntil, undefined);
    let calls = 1;
    for (let pending = true; pending; calls += 1) {
      assert.ok(calls < 10);
      const res = await w.run();
      assert.ok(res.ok);
      pending = res.data.pending;
    }
    assert.equal(w.sessions.size, 1);
    assert.ok(w.ranges.includes(`bytes */${SIZE}`), "the next call asks Drive for the offset");
    assert.equal(w.uploaded().length, 1);
  });

  it("asks for the offset again after a server error", async () => {
    const w = makeWorld({ objects: bigVideo() });
    w.script.put.push({ status: 503 });
    assert.equal((await w.run()).ok, true);
    assert.equal(w.ranges[1], `bytes */${SIZE}`);
    assert.equal(w.uploaded().length, 1);
  });

  it("gives up when no chunk is ever accepted, although Drive keeps answering offset queries", async () => {
    const w = makeWorld({ objects: bigVideo() });
    w.script.put.push(...Array.from({ length: 40 }, (_, i) => ({ status: i % 2 === 0 ? 503 : 308 })));
    const res = await w.run();
    assert.equal(!res.ok && res.error.type, "Upstream");
    assert.equal(w.row.driveLeaseUntil, undefined);
  });

  for (const status of [400, 403, 404, 410]) {
    it(`starts a new session when the old one answers ${status}`, async () => {
      const w = makeWorld({ objects: bigVideo() });
      w.script.put.push({ status });
      assert.deepEqual(await w.run(), { ok: true, data: { pending: false } });
      assert.equal(w.sessions.size, 2);
      assert.equal(w.uploaded().length, 1);
    });
  }

  it("replaces a saved session that Drive rejects", async () => {
    const w = makeWorld();
    w.script.put.push(...Array.from({ length: 3 }, () => ({ status: 400 })));
    assert.equal((await w.run()).ok, false);
    assert.ok((w.row.driveUpload as JsonObject).session);
    w.script.put.push({ status: 400 });
    assert.deepEqual(await w.run(), { ok: true, data: { pending: false } });
    assert.equal(w.uploaded().length, 1);
  });

  for (const [name, reply] of [["429", { status: 429 }], ["a rate-limit 403", RATE_LIMITED]] as const) {
    it(`waits and keeps the session after ${name}`, async () => {
      const w = makeWorld({ objects: bigVideo() });
      w.script.put.push(reply);
      assert.equal((await w.run()).ok, true);
      assert.equal(w.sessions.size, 1);
      assert.equal(w.sleeps.length, 1);
      assert.equal(w.ranges[1], `bytes */${SIZE}`);
    });
  }

  it("gives up on a session that keeps expiring", async () => {
    const w = makeWorld();
    w.script.put.push(...Array.from({ length: 20 }, () => ({ status: 404 })));
    const res = await w.run();
    assert.equal(!res.ok && res.error.type, "Upstream");
  });
});

describe("Drive archive contents", () => {
  const scenes = [
    { no: 1, visual: "image", visualPrompt: "a", speech: "one" },
    { no: 2, visual: "video", visualPrompt: "b", speech: "two" },
  ] as const;
  const objects = {
    [FINAL_KEY]: "final",
    [THUMB_KEY]: "thumb",
    [SCRIPT_KEY]: "{}",
    [SCENES_KEY]: JSON.stringify(scenes),
    [sceneAssetKey(CHANNEL, VIDEO, scenes[0], "image")]: "picture",
    [sceneAssetKey(CHANNEL, VIDEO, scenes[0], "tts")]: "voice",
    [sceneAssetKey(CHANNEL, VIDEO, scenes[1], "video")]: "clip",
  };

  it("uploads video, thumbnail, script, scene visuals and audio, and skips an expired asset", async () => {
    const w = makeWorld({ objects });
    assert.equal((await w.run()).ok, true);
    assert.deepEqual(
      w.uploaded().map((f) => f.name),
      ["final.mp4", "thumb.png", "script.json", "scene-001.png", "scene-001.mp3", "scene-002.mp4"],
    );
  });

  it("uploads the thumbnail the package points at", async () => {
    const chatThumb = `videos/${CHANNEL}/${VIDEO}/thumb-01J00000000000000000000009.png`;
    const w = makeWorld({ objects: { [FINAL_KEY]: "final", [THUMB_KEY]: "old", [chatThumb]: "a new one" } });
    w.row.package = { title: "t", description: "d", tags: [], thumbKey: chatThumb, thumbText: "" };
    assert.equal((await w.run()).ok, true);
    assert.equal(w.files.find((f) => f.name === "t - thumbnail.png")?.size, "a new one".length);
  });

  it("names the folder, the video and the thumbnail after the title", async () => {
    const w = makeWorld({ objects: { [FINAL_KEY]: "final", [THUMB_KEY]: "thumb" } });
    w.row.package = { title: "A Nickel: Out of Place", description: "d", tags: [], thumbKey: THUMB_KEY, thumbText: "" };
    w.row.createdAt = Date.UTC(2026, 11, 29, 12);
    assert.equal((await w.run()).ok, true);
    assert.deepEqual(w.files.filter((f) => f.folder).map((f) => f.name), ["Video Farm", "Space", "A Nickel Out of Place (2026-12-29)"]);
    assert.deepEqual(w.uploaded().map((f) => f.name), ["A Nickel Out of Place.mp4", "A Nickel Out of Place - thumbnail.png"]);
    // A rebuilt video replaces the same Drive file
    w.put(FINAL_KEY, "a longer final video", '"rebuilt"');
    await w.run();
    assert.equal(w.uploaded().length, 2);
  });

  it("archives the kept files when all of work/ has expired", async () => {
    const w = makeWorld({ objects: { [FINAL_KEY]: "final", [THUMB_KEY]: "thumb" } });
    assert.equal((await w.run()).ok, true);
    assert.deepEqual(w.uploaded().map((f) => f.name), ["final.mp4", "thumb.png"]);
  });

  it("a second run changes nothing; a changed ETag replaces the same Drive file", async () => {
    const w = makeWorld({ objects });
    await w.run();
    const before = structuredClone(w.files);
    const sent = w.ranges.length;
    await w.run();
    assert.deepEqual(w.files, before);
    assert.equal(w.ranges.length, sent);

    w.put(FINAL_KEY, "a longer final video", '"rebuilt"');
    await w.run();
    assert.equal(w.ranges.length, sent + 1);
    assert.equal(w.files.length, before.length);
    assert.equal(w.uploaded().find((f) => f.name === "final.mp4")?.size, 20);
  });

  it("creates the file again when the owner deleted it from Drive", async () => {
    const w = makeWorld();
    await w.run();
    w.files.splice(w.files.findIndex((f) => !f.folder), 1);
    w.put(FINAL_KEY, "new", '"new"');
    assert.equal((await w.run()).ok, true);
    assert.equal(w.uploaded().length, 1);
  });

  it("uploads everything again into a new folder when the old one was trashed", async () => {
    const w = makeWorld();
    await w.run();
    w.files.find((f) => f.name === VIDEO)!.trashed = true;
    await w.run();
    const fresh = w.files.find((f) => f.name === VIDEO && !f.trashed);
    assert.equal((w.row.drive as JsonObject).folderId, fresh?.id);
    assert.equal(w.uploaded().at(-1)?.parent, fresh?.id);
  });
});

describe("Drive archive folders", () => {
  it("reuses folders that already exist", async () => {
    const w = makeWorld();
    w.files.push(
      { id: "root", name: "Video Farm", parent: "", folder: true, size: 0 },
      { id: "channel", name: "Space", parent: "root", folder: true, size: 0 },
    );
    assert.equal((await w.run()).ok, true);
    assert.deepEqual(w.files.filter((f) => f.folder).map((f) => f.name), ["Video Farm", "Space", VIDEO]);
    assert.equal(w.files.find((f) => f.name === VIDEO)?.parent, "channel");
  });

  it("escapes quotes and backslashes and replaces slashes in the channel name", async () => {
    const w = makeWorld({ channelName: "It's a\\b/c" });
    assert.equal((await w.run()).ok, true);
    assert.ok(w.files.some((f) => f.folder && f.name === "It's a\\b-c"));
    delete w.row.driveUpload;
    await w.run();
    assert.equal(w.files.filter((f) => f.folder).length, 3);
  });
});

describe("Drive request retries", () => {
  it("retries the session start after temporary failures", async () => {
    const w = makeWorld();
    w.script.start.push({ status: 429 }, RATE_LIMITED);
    assert.deepEqual(await w.run(), { ok: true, data: { pending: false } });
    assert.equal(w.sleeps.length, 2);
    assert.equal(w.uploaded().length, 1);
  });

  it("gives up after a few attempts, and at once on a real refusal", async () => {
    const down = makeWorld();
    down.script.start.push(...Array.from({ length: 20 }, () => ({ status: 503 })));
    assert.equal((await down.run()).ok, false);
    assert.equal(down.script.start.length, 17);
    const refused = makeWorld();
    refused.script.start.push({ status: 403, body: { error: { errors: [{ reason: "storageQuotaExceeded" }] } } });
    assert.equal((await refused.run()).ok, false);
    assert.equal(refused.sleeps.length, 0);
  });

  it("searches again before it repeats a folder creation whose answer was lost", async () => {
    const w = makeWorld();
    w.lost.creates = 1;
    assert.equal((await w.run()).ok, true);
    assert.deepEqual(w.files.filter((f) => f.folder).map((f) => f.name), ["Video Farm", "Space", VIDEO]);
  });
});

describe("Drive credentials", () => {
  it("requests a short-lived access token from account for the video's owner", async () => {
    const w = makeWorld();
    const calls: Array<{ op: string; ownerId: string }> = [];
    const orig = w.deps.lambda!.send.bind(w.deps.lambda);
    w.deps.lambda = {
      async send(cmd: object) {
        if (cmd instanceof InvokeCommand) {
          const body = JSON.parse(Buffer.from(cmd.input.Payload as Uint8Array).toString("utf8")) as { op: string; ctx: { ownerId: string } };
          calls.push({ op: body.op, ownerId: body.ctx.ownerId });
        }
        return orig(cmd as InvokeCommand);
      },
    };
    assert.equal((await w.run()).ok, true);
    assert.equal(calls[0]?.op, "secret.driveAccessToken");
    assert.equal(calls[0]?.ownerId, "owner-1");
  });

  it("a failed token fetch skips archive so the video still succeeds", async () => {
    const w = makeWorld();
    w.deps.lambda = {
      async send() {
        return { Payload: Buffer.from(JSON.stringify(err("Upstream", "denied")), "utf8") };
      },
    };
    const res = await w.run();
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.pending, false);
      assert.equal(res.data.skipped, true);
      assert.ok(res.data.reason);
    }
    assert.equal(w.row.driveLeaseUntil, undefined);
  });

  it("a missing video is skipped without calling account", async () => {
    const w = makeWorld();
    w.deps.lambda = { async send() { assert.fail("no token call without an owner"); } };
    w.deps.doc = { send: async () => ({}) } as never;
    const res = await w.run();
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.pending, false);
      assert.equal(res.data.skipped, true);
      assert.ok(res.data.reason);
    }
  });
});

describe("Drive archive guards", () => {
  for (const [name, secret] of [["no secret", undefined], ["a non-JSON secret", "raw-token"], ["an incomplete secret", "{}"]] as const) {
    it(`is skipped with ${name}`, async () => {
      const w = makeWorld({ secret });
      const res = await w.run();
      assert.equal(res.ok, true);
      if (res.ok) {
        assert.equal(res.data.pending, false);
        assert.equal(res.data.skipped, true);
        assert.ok(res.data.reason);
      }
      assert.deepEqual(w.requests, []);
    });
  }

  it("answers Conflict while another run holds the lease, and takes over an expired one", async () => {
    const w = makeWorld();
    w.row.driveLeaseUntil = w.clock.now + 1;
    const busy = await w.run();
    assert.equal(!busy.ok && busy.error.type, "Conflict");
    assert.deepEqual(w.requests, []);
    w.clock.now += 10;
    assert.deepEqual(await w.run(), { ok: true, data: { pending: false } });
  });

  it("is skipped while the video is being rebuilt", async () => {
    const w = makeWorld({ status: "preparing" });
    const res = await w.run();
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.pending, false);
      assert.equal(res.data.skipped, true);
      assert.ok(res.data.reason);
    }
  });

  it("rejects malformed ids and a video without a rendered file", async () => {
    const w = makeWorld({ objects: {} });
    const bad = await archiveVideo(w.deps, { channelId: "a/b", videoId: VIDEO });
    assert.equal(!bad.ok && bad.error.type, "Validation");
    const missing = await w.run();
    assert.equal(!missing.ok && missing.error.type, "Conflict");
    assert.equal(w.row.driveLeaseUntil, undefined);
  });

  it("skips archive and leaves the video alone when account reports invalid_grant", async () => {
    const w = makeWorld();
    const before = structuredClone(w.row);
    w.deps.lambda = {
      async send() {
        return { Payload: Buffer.from(JSON.stringify(err("Upstream", "Google Drive link expired. Connect it again in the dashboard Settings.")), "utf8") };
      },
    };
    const res = await w.run();
    assert.equal(res.ok, true);
    if (res.ok) {
      assert.equal(res.data.pending, false);
      assert.equal(res.data.skipped, true);
      assert.ok(res.data.reason?.includes("expired"));
    }
    assert.deepEqual(w.row, before);
  });

  it("never puts a secret or session address in an error", async () => {
    const failures: Array<(w: ReturnType<typeof makeWorld>) => void> = [
      (w) => w.script.start.push({ status: 403, body: { error: "REFRESH-TOKEN" } }),
      (w) => {
        w.deps.fetch = (async () => {
          throw new Error("fetch failed TOP-SECRET REFRESH-TOKEN upload_id");
        }) as typeof fetch;
      },
    ];
    for (const fail of failures) {
      const w = makeWorld();
      fail(w);
      const res = await w.run();
      assert.equal(res.ok, false);
      for (const hidden of HIDDEN) assert.equal(JSON.stringify(res).includes(hidden), false, hidden);
    }
  });

  it("keeps the review timestamp, and no upload state reaches the DTO", async () => {
    const w = makeWorld();
    await w.run();
    assert.equal(w.row.timestamp, 77);
    assert.equal(w.row.status, "awaiting_approval");
    const dto = JSON.stringify(toVideoDto({ ...w.row, driveUpload: { folderId: "x", files: {} }, driveLeaseUntil: 5 } as object as VideoRecord));
    assert.equal(dto.includes("driveUpload") || dto.includes("driveLease"), false);
  });
});
