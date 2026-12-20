// Node built-in test runner, assertions, and filesystem helpers
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

// Core S3 storage policy builders under test
import {
  buildBucketPolicy,
  buildLifecycleRules,
} from "@vf/core/infra/storagePolicy.infrastructure";

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..", "..", "..");

describe("core storage lifecycle rules", () => {
  it("no rule expires videos/ objects", () => {
    for (const isLive of [false, true]) {
      const rules = buildLifecycleRules(isLive);
      const expiring = rules.filter((r) => r.expiration !== undefined);
      assert.ok(expiring.length > 0, "expected at least one expiring rule");

      for (const rule of expiring) {
        const prefix = rule.filter.prefix;
        assert.notEqual(prefix, "", `expiring rule ${rule.id} must not have empty prefix`);
        assert.equal(
          prefix.startsWith("videos/"),
          false,
          `expiring rule ${rule.id} must not target videos/`,
        );
        assert.equal(
          "videos/x/y/render/final.mp4".startsWith(prefix),
          false,
          `expiring rule ${rule.id} must not match final video objects`,
        );
      }
    }
  });

  it("working files expire in 3 days on dev and 14 on live", () => {
    const devRule = buildLifecycleRules(false).find((r) => r.id === "expire-working-files");
    const liveRule = buildLifecycleRules(true).find((r) => r.id === "expire-working-files");

    assert.ok(devRule, "dev should define expire-working-files");
    assert.equal(devRule.filter.prefix, "work/");
    assert.equal(devRule.expiration?.days, 3);

    assert.ok(liveRule, "live should define expire-working-files");
    assert.equal(liveRule.filter.prefix, "work/");
    assert.equal(liveRule.expiration?.days, 14);

    const pitchRule = buildLifecycleRules(true).find((r) => r.id === "expire-pitch-concepts");
    assert.ok(pitchRule, "should define expire-pitch-concepts");
    assert.equal(pitchRule.filter.prefix, "pitches/");
    assert.equal(pitchRule.expiration?.days, 30);
  });

  it("multipart uploads are aborted after 7 days", () => {
    for (const isLive of [false, true]) {
      const rule = buildLifecycleRules(isLive).find((r) => r.id === "abort-multipart");
      assert.ok(rule, `abort-multipart missing for isLive=${String(isLive)}`);
      assert.equal(rule.status, "Enabled");
      assert.equal(rule.filter.prefix, "");
      assert.equal(rule.abortIncompleteMultipartUpload?.daysAfterInitiation, 7);
      assert.equal(rule.expiration, undefined);
    }
  });

  it("noncurrent versions expire only on live", () => {
    const devRule = buildLifecycleRules(false).find((r) => r.id === "expire-noncurrent");
    const liveRule = buildLifecycleRules(true).find((r) => r.id === "expire-noncurrent");

    assert.equal(devRule, undefined);
    assert.ok(liveRule, "live should define expire-noncurrent");
    assert.equal(liveRule.status, "Enabled");
    assert.equal(liveRule.filter.prefix, "");
    assert.equal(liveRule.noncurrentVersionExpiration?.noncurrentDays, 30);
    assert.equal(liveRule.expiration, undefined);
  });
});

describe("core storage bucket policy", () => {
  it("bucket policy denies insecure transport on bucket and objects", () => {
    const arn = "arn:aws:s3:::vf-live-assets-111122223333";
    const doc = buildBucketPolicy(arn);

    assert.equal(doc.Version, "2012-10-17");
    assert.equal(doc.Statement.length, 1);

    const stmt = doc.Statement[0]!;
    assert.equal(stmt.Effect, "Deny");
    assert.equal(stmt.Principal, "*");
    assert.equal(stmt.Action, "s3:*");
    assert.deepEqual(stmt.Resource, [arn, `${arn}/*`]);
    assert.deepEqual(stmt.Condition, {
      Bool: { "aws:SecureTransport": "false" },
    });
  });

  it("storage.infrastructure.ts wires buildLifecycleRules and AssetsPolicy", () => {
    const src = readFileSync(
      join(REPO_ROOT, "services/core/infra/storage.infrastructure.ts"),
      "utf8",
    );
    assert.match(src, /buildLifecycleRules\(isLive\)/);
    assert.match(src, /new aws\.s3\.BucketPolicy\(\s*"AssetsPolicy"/);
    assert.match(src, /buildBucketPolicy\(arn\)/);
    assert.match(src, /dependsOn:/);
  });
});
