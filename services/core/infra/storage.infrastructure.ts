// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision private S3 assets bucket, encryption, lifecycle rules, and SSM param
export function createStorageInfrastructure(stage: Stage, isLive: boolean, accountId: string) {
  const bucketName = `vf-${stage}-assets-${accountId}`;
  const workingFileDays = isLive ? 14 : 3;

  // Main working assets bucket (retained on live, destroyed on dev teardown)
  const bucket = new aws.s3.BucketV2("AssetsBucket", {
    bucket: bucketName,
    forceDestroy: !isLive,
  });

  // Block all public access to working media and artifacts
  new aws.s3.BucketPublicAccessBlock("AssetsPublicAccessBlock", {
    bucket: bucket.id,
    blockPublicAcls: true,
    blockPublicPolicy: true,
    ignorePublicAcls: true,
    restrictPublicBuckets: true,
  });

  // Default server-side encryption (SSE-S3)
  new aws.s3.BucketServerSideEncryptionConfigurationV2("AssetsEncryption", {
    bucket: bucket.id,
    rules: [{ applyServerSideEncryptionByDefault: { sseAlgorithm: "AES256" } }],
  });

  // Enable object versioning on live for recovery
  if (isLive) {
    new aws.s3.BucketVersioningV2("AssetsVersioning", {
      bucket: bucket.id,
      versioningConfiguration: { status: "Enabled" },
    });
  }

  // Auto-expire pitch concepts and working video files
  new aws.s3.BucketLifecycleConfigurationV2("AssetsLifecycle", {
    bucket: bucket.id,
    rules: [
      {
        id: "expire-pitch-concepts",
        status: "Enabled",
        filter: { prefix: "pitches/" },
        expiration: { days: 30 },
      },
      {
        id: "expire-working-video-images",
        status: "Enabled",
        filter: { prefix: "videos/" },
        expiration: { days: workingFileDays },
      },
    ],
  });

  // Publish bucket name to SSM for downstream services
  new aws.ssm.Parameter("SsmAssetsBucket", {
    name: `/vf/${stage}/assets/bucket`,
    type: "String",
    value: bucket.bucket,
    overwrite: true,
  });

  return { bucket };
}
