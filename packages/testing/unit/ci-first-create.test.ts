import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { buildDeployStatements } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";

// Reads the AWS provider makes when it creates a bucket or SNS subscription from scratch
const BUCKET_READS = ["GetBucketAcl", "GetBucketCORS", "GetBucketWebsite", "GetAccelerateConfiguration", "GetBucketRequestPayment",
  "GetBucketLogging", "GetReplicationConfiguration", "GetBucketObjectLockConfiguration", "GetBucketOwnershipControls"];

describe("first-time create permissions", () => {
  for (const stage of ["dev", "live"] as const) {
    const actionsOf = (sid: string): string[] =>
      [buildDeployStatements("111122223333", "eu-west-1", stage).find((s) => s.Sid === sid)?.Action ?? []].flat();

    it(`allows bucket and subscription reads in ${stage}`, () => {
      for (const action of BUCKET_READS) assert.ok(actionsOf("ScopedS3Buckets").includes(`s3:${action}`), action);
      assert.deepEqual(actionsOf("UnscopedSnsSubscriptionReads"), ["sns:GetSubscriptionAttributes"]);
    });
  }

  for (const stage of ["dev", "live"] as const) {
    it(`allows tagging API Gateway resources in ${stage}`, () => {
      const stmt = buildDeployStatements("111122223333", "eu-west-1", stage).find((s) => s.Sid === "ScopedApiGatewayV2");
      for (const action of ["apigateway:TagResource", "apigateway:UntagResource"]) assert.ok([stmt?.Action ?? []].flat().includes(action), action);
    });
  }

  it("documents the unscoped statement", () => {
    const doc = readFileSync(join(process.cwd(), "docs/CI-IAM.md"), "utf8");
    assert.match(doc, /\| `UnscopedSnsSubscriptionReads` \|/);
  });
});
