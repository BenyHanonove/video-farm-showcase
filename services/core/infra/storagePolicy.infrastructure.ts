// Pure S3 lifecycle rules for the core assets bucket; the TLS-only policy is shared with the service buckets
import { buildBucketPolicy, type LifecycleRuleSpec } from "@vf/runtime/infra/assetsBucket.infra";

export { buildBucketPolicy };

// Build S3 lifecycle rules that expire pitch/work files, abort stale multiparts, and never expire videos/
export function buildLifecycleRules(isLive: boolean): LifecycleRuleSpec[] {
  const workingFileDays = isLive ? 14 : 3;

  const rules: LifecycleRuleSpec[] = [
    {
      id: "expire-pitch-concepts",
      status: "Enabled",
      filter: { prefix: "pitches/" },
      expiration: { days: 30 },
    },
    {
      id: "expire-working-files",
      status: "Enabled",
      filter: { prefix: "work/" },
      expiration: { days: workingFileDays },
    },
    {
      id: "abort-multipart",
      status: "Enabled",
      filter: { prefix: "" },
      abortIncompleteMultipartUpload: { daysAfterInitiation: 7 },
    },
  ];

  // Clean up noncurrent object versions only on versioned live buckets
  if (isLive) {
    rules.push({
      id: "expire-noncurrent",
      status: "Enabled",
      filter: { prefix: "" },
      noncurrentVersionExpiration: { noncurrentDays: 30 },
    });
  }

  return rules;
}
