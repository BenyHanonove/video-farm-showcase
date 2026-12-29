// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared service and stage types
import type { ServiceName, Stage } from "@vf/shared";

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

// Provision a service's private assets bucket: SSE-S3, TLS only, versioned on live
export function createServiceAssetsBucket(
  stage: Stage,
  isLive: boolean,
  accountId: string,
  service: ServiceName,
  lifecycle: LifecycleRuleSpec[],
) {
  const prefix = `${service.charAt(0).toUpperCase()}${service.slice(1)}Assets`;

  // Retained on live, destroyed on dev teardown
  const bucket = new aws.s3.BucketV2(`${prefix}Bucket`, {
    bucket: `vf-${stage}-${service}-assets-${accountId}`,
    forceDestroy: !isLive,
  });

  const publicAccessBlock = new aws.s3.BucketPublicAccessBlock(`${prefix}PublicAccessBlock`, {
    bucket: bucket.id,
    blockPublicAcls: true,
    blockPublicPolicy: true,
    ignorePublicAcls: true,
    restrictPublicBuckets: true,
  });

  new aws.s3.BucketPolicy(
    `${prefix}Policy`,
    {
      bucket: bucket.id,
      policy: bucket.arn.apply((arn) => JSON.stringify(buildBucketPolicy(arn))),
    },
    { dependsOn: [publicAccessBlock] },
  );

  new aws.s3.BucketServerSideEncryptionConfigurationV2(`${prefix}Encryption`, {
    bucket: bucket.id,
    rules: [{ applyServerSideEncryptionByDefault: { sseAlgorithm: "AES256" } }],
  });

  if (isLive) {
    new aws.s3.BucketVersioningV2(`${prefix}Versioning`, {
      bucket: bucket.id,
      versioningConfiguration: { status: "Enabled" },
    });
  }

  // AWS rejects a lifecycle configuration without rules
  if (lifecycle.length > 0) {
    new aws.s3.BucketLifecycleConfigurationV2(`${prefix}Lifecycle`, { bucket: bucket.id, rules: lifecycle });
  }

  new aws.ssm.Parameter(`${prefix}BucketParam`, {
    name: `/vf/${stage}/${service}/assets/bucket`,
    type: "String",
    value: bucket.bucket,
    overwrite: true,
  });

  return { bucket };
}
