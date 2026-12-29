// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Shared error and contract helpers
import { ConfigError, ok, type JsonObject, type RequestContext } from "@vf/shared";

// New render service handlers and worker policy under test
import { handleRenderRequest, type RenderRequestDeps } from "@vf/render/request/request.handler";
import { buildWorkerPolicy } from "@vf/render/infra/workerPolicy.infrastructure";

// New videos internal render handler under test
import { createSigningClient, handleVideosRenderOp, signUploadUrl, type VideosRenderDeps } from "@vf/videos/internal/render.handler";

const CH = "01J00000000000000000000001";
const VID = "01J00000000000000000000002";
const JOB = "01J00000000000000000000003";
const MANIFEST_KEY = `work/${CH}/${VID}/manifest.json`;

const ctx: RequestContext = {
  requestId: "req-render-1",
  ownerId: "owner-1",
  stage: "dev",
};

describe("render.request handler", () => {
  it("puts the job (overwriting on repeat with new token), sends queue message, and starts machine", async () => {
    const jobs = new Map<string, JsonObject>();
    const sent: JsonObject[] = [];
    let starts = 0;

    const deps: RenderRequestDeps = {
      putJob: async (item) => {
        jobs.set(String(item.id), item);
      },
      sendQueueMessage: async (body) => {
        sent.push(body);
      },
      startMachine: async () => {
        starts += 1;
        return { action: "start" };
      },
      now: () => 1_700_000_000_000,
    };

    const first = await handleRenderRequest(
      {
        jobId: JOB,
        videoId: VID,
        channelId: CH,
        ownerId: "owner-1",
        attempt: 1,
        manifestKey: MANIFEST_KEY,
        taskToken: "tok-old",
      },
      deps,
    );
    assert.equal(first.ok, true);
    assert.equal(jobs.get(JOB)?.taskToken, "tok-old");
    assert.equal(jobs.get(JOB)?.status, "queued");
    assert.equal(sent.length, 1);
    assert.equal(sent[0]?.taskToken, "tok-old");
    assert.equal(starts, 1);

    // Repeat with new token overwrites old job row
    const second = await handleRenderRequest(
      {
        jobId: JOB,
        videoId: VID,
        channelId: CH,
        ownerId: "owner-1",
        attempt: 1,
        manifestKey: MANIFEST_KEY,
        taskToken: "tok-new",
      },
      deps,
    );
    assert.equal(second.ok, true);
    assert.equal(jobs.size, 1);
    assert.equal(jobs.get(JOB)?.taskToken, "tok-new");
    assert.equal(sent.length, 2);
    assert.equal(sent[1]?.taskToken, "tok-new");
    assert.equal(starts, 2);
  });

  it("throws when starting the machine fails so Step Functions retries", async () => {
    const deps: RenderRequestDeps = {
      putJob: async () => {},
      sendQueueMessage: async () => {},
      startMachine: async () => {
        throw new ConfigError("Render worker AMI is not configured", ["render-ami-id"]);
      },
      now: () => 1_700_000_000_000,
    };

    await assert.rejects(
      () =>
        handleRenderRequest(
          {
            jobId: JOB,
            videoId: VID,
            channelId: CH,
            ownerId: "owner-1",
            attempt: 1,
            manifestKey: MANIFEST_KEY,
            taskToken: "tok-1",
          },
          deps,
        ),
      (err) => err instanceof ConfigError && err.name === "ConfigError",
    );
  });

  it("throws on invalid manifestKey outside work/<channelId>/<videoId>/ so waitForTaskToken does not hang", async () => {
    const deps: RenderRequestDeps = {
      putJob: async () => {
        throw new Error("should not write job");
      },
      sendQueueMessage: async () => {
        throw new Error("should not send queue message");
      },
      startMachine: async () => ({ action: "none" }),
      now: () => 1_700_000_000_000,
    };

    await assert.rejects(
      () =>
        handleRenderRequest(
          {
            jobId: JOB,
            videoId: VID,
            channelId: CH,
            ownerId: "owner-1",
            attempt: 1,
            manifestKey: "work/other-channel/other-video/manifest.json",
            taskToken: "tok-1",
          },
          deps,
        ),
      (err) => err instanceof Error && err.name === "ValidationError",
    );
  });

  it("throws on invalid RenderRequest payload so waitForTaskToken fails immediately", async () => {
    const deps: RenderRequestDeps = {
      putJob: async () => {
        throw new Error("should not write job");
      },
      sendQueueMessage: async () => {
        throw new Error("should not send queue message");
      },
      startMachine: async () => ({ action: "none" }),
      now: () => 1_700_000_000_000,
    };

    await assert.rejects(
      () => handleRenderRequest({ invalid: true }, deps),
      (err) => err instanceof Error && err.name === "ValidationError",
    );
  });
});

describe("videos-render internal handler", () => {
  it("render.inputs returns { stale: true } for an older attempt without reading manifest", async () => {
    let readManifestCalled = false;
    const deps: VideosRenderDeps = {
      getVideo: async () => ({ status: "rendering", attempt: 2 }),
      readManifest: async () => {
        readManifestCalled = true;
        return { channelId: CH, videoId: VID, scenes: [] };
      },
      signGet: async (key) => `https://signed.example/get/${encodeURIComponent(key)}`,
      signPut: async (key) => `https://signed.example/put/${encodeURIComponent(key)}`,
    };

    const res = await handleVideosRenderOp(
      "render.inputs",
      { channelId: CH, videoId: VID, attempt: 1, manifestKey: MANIFEST_KEY },
      ctx,
      deps,
    );
    assert.deepEqual(res, ok({ stale: true }));
    assert.equal(readManifestCalled, false);
  });

  it("render.inputs refuses asset keys outside work/<channelId>/<videoId>/", async () => {
    const deps: VideosRenderDeps = {
      getVideo: async () => ({ status: "rendering", attempt: 1 }),
      readManifest: async () => ({
        channelId: CH,
        videoId: VID,
        scenes: [
          {
            no: 1,
            visual: "image",
            imageKey: "work/OTHER/OTHER/assets/001-deadbeef.png",
            audioKey: `work/${CH}/${VID}/assets/001-deadbeef.mp3`,
          },
        ],
      }),
      signGet: async (key) => `https://signed.example/get/${encodeURIComponent(key)}`,
      signPut: async (key) => `https://signed.example/put/${encodeURIComponent(key)}`,
    };

    const res = await handleVideosRenderOp(
      "render.inputs",
      { channelId: CH, videoId: VID, attempt: 1, manifestKey: MANIFEST_KEY },
      ctx,
      deps,
    );
    assert.equal(res.ok, false);
    if (!res.ok) assert.equal(res.error.type, "Validation");
  });

  it("render.inputs returns presigned GET URLs for manifest and valid asset keys", async () => {
    const imgKey = `work/${CH}/${VID}/assets/001-deadbeef.png`;
    const audKey = `work/${CH}/${VID}/assets/001-deadbeef.mp3`;
    const deps: VideosRenderDeps = {
      getVideo: async () => ({ status: "rendering", attempt: 1 }),
      readManifest: async () => ({
        channelId: CH,
        videoId: VID,
        scenes: [{ no: 1, visual: "image", imageKey: imgKey, audioKey: audKey }],
      }),
      signGet: async (key) => `https://signed.example/get/${key}`,
      signPut: async (key) => `https://signed.example/put/${key}`,
    };

    const res = await handleVideosRenderOp(
      "render.inputs",
      { channelId: CH, videoId: VID, attempt: 1, manifestKey: MANIFEST_KEY },
      ctx,
      deps,
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.deepEqual(res.data, {
      stale: false,
      manifestUrl: `https://signed.example/get/${MANIFEST_KEY}`,
      assetUrls: {
        [imgKey]: `https://signed.example/get/${imgKey}`,
        [audKey]: `https://signed.example/get/${audKey}`,
      },
    });
  });

  it("signs an upload URL without the checksum of an empty body", async () => {
    const s3 = createSigningClient({ region: "eu-west-1", credentials: { accessKeyId: "test", secretAccessKey: "test" } });
    const url = await signUploadUrl(s3, "bucket", `videos/${CH}/${VID}/render/final.mp4`);
    assert.match(url, /X-Amz-Signature=/);
    assert.doesNotMatch(url, /x-amz-checksum-|x-amz-sdk-checksum/i);
  });

  it("render.outputUrl only signs keys under videos/<channelId>/<videoId>/render/", async () => {
    const deps: VideosRenderDeps = {
      getVideo: async () => ({ status: "rendering", attempt: 1 }),
      readManifest: async () => null,
      signGet: async (key) => `https://signed.example/get/${key}`,
      signPut: async (key) => `https://signed.example/put/${key}`,
    };

    const allowed = await handleVideosRenderOp(
      "render.outputUrl",
      { channelId: CH, videoId: VID, key: `videos/${CH}/${VID}/render/final.mp4` },
      ctx,
      deps,
    );
    assert.equal(allowed.ok, true);
    if (allowed.ok) {
      assert.deepEqual(allowed.data, {
        key: `videos/${CH}/${VID}/render/final.mp4`,
        url: `https://signed.example/put/videos/${CH}/${VID}/render/final.mp4`,
      });
    }

    const badPrefix = await handleVideosRenderOp(
      "render.outputUrl",
      { channelId: CH, videoId: VID, key: `videos/${CH}/${VID}/thumb.png` },
      ctx,
      deps,
    );
    assert.equal(badPrefix.ok, false);
    if (!badPrefix.ok) assert.equal(badPrefix.error.type, "Validation");

    const badTraversal = await handleVideosRenderOp(
      "render.outputUrl",
      { channelId: CH, videoId: VID, key: `videos/${CH}/${VID}/render/../thumb.png` },
      ctx,
      deps,
    );
    assert.equal(badTraversal.ok, false);
    if (!badTraversal.ok) assert.equal(badTraversal.error.type, "Validation");
  });
});

describe("render worker IAM policy", () => {
  it("allows DynamoDB only on Render-Job, denies videos bucket, and grants lambda:InvokeFunction on videos-render only", () => {
    const renderBucket = "vf-dev-render-assets-123456789012";
    const videosBucket = "vf-dev-videos-assets-123456789012";
    const queueArn = "arn:aws:sqs:eu-west-1:123456789012:vf-dev-render";
    const jobTableArn = "arn:aws:dynamodb:eu-west-1:123456789012:table/VF-Dev-Render-Job";
    const videosRenderFnArn = "arn:aws:lambda:eu-west-1:123456789012:function:vf-dev-videos-render";

    const policy = buildWorkerPolicy(renderBucket, queueArn, jobTableArn, videosRenderFnArn);
    const statements = policy.Statement;

    // DynamoDB only on Render-Job
    const ddbStatements = statements.filter((s) => s.Action.some((a) => a.startsWith("dynamodb:")));
    assert.ok(ddbStatements.length > 0);
    for (const s of ddbStatements) {
      const resources = Array.isArray(s.Resource) ? s.Resource : [s.Resource];
      assert.deepEqual(resources, [jobTableArn]);
    }

    // No reference to videos bucket or s3:PutObject
    const policyJson = JSON.stringify(policy);
    assert.equal(policyJson.includes(videosBucket), false);
    assert.equal(policyJson.includes("s3:PutObject"), false);
    assert.equal(policyJson.includes("/work/*"), false);
    assert.equal(policyJson.includes(`${renderBucket}/music/*`), true);

    // lambda:InvokeFunction on videos-render only
    const lambdaStatements = statements.filter((s) => s.Action.some((a) => a.startsWith("lambda:")));
    assert.equal(lambdaStatements.length, 1);
    assert.deepEqual(lambdaStatements[0]?.Action, ["lambda:InvokeFunction"]);
    const lambdaResources = Array.isArray(lambdaStatements[0]?.Resource)
      ? lambdaStatements[0]?.Resource
      : [lambdaStatements[0]?.Resource];
    assert.deepEqual(lambdaResources, [videosRenderFnArn]);
  });
});
