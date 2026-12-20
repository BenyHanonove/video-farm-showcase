// Pure S3 lifecycle and bucket policy builders for the core assets bucket

// Lifecycle rule shape accepted by aws.s3.BucketLifecycleConfigurationV2
export interface LifecycleRuleSpec {
  id: string;
  status: "Enabled";
  filter: { prefix: string };
  expiration?: { days: number };
  noncurrentVersionExpiration?: { noncurrentDays: number };
  abortIncompleteMultipartUpload?: { daysAfterInitiation: number };
}

// IAM policy statement shape for S3 bucket policies
export interface BucketPolicyStatement {
  Sid: string;
  Effect: "Deny" | "Allow";
  Principal: "*" | { Service: string };
  Action: string | string[];
  Resource: string | string[];
  Condition?: Record<string, Record<string, string>>;
}

// IAM policy document shape for S3 bucket policies
export interface BucketPolicyDocument {
  Version: "2012-10-17";
  Statement: BucketPolicyStatement[];
}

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

// Build TLS-only bucket policy denying plain-HTTP requests on both bucket and objects
export function buildBucketPolicy(bucketArn: string): BucketPolicyDocument {
  return {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: "DenyInsecureTransport",
        Effect: "Deny",
        Principal: "*",
        Action: "s3:*",
        Resource: [bucketArn, `${bucketArn}/*`],
        Condition: {
          Bool: { "aws:SecureTransport": "false" },
        },
      },
    ],
  };
}
