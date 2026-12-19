import * as aws from "@pulumi/aws";
import type { Stage } from "@vf/shared";

export function createStorageInfrastructure(stage: Stage, isLive: boolean, accountId: string) {
  const bucketName = `vf-${stage}-assets-${accountId}`;
  const workingFileDays = isLive ? 14 : 3;

  const bucket = new aws.s3.BucketV2("AssetsBucket", {
    bucket: bucketName,
    forceDestroy: !isLive,
  });

  new aws.s3.BucketPublicAccessBlock("AssetsPublicAccessBlock", {
    bucket: bucket.id,
    blockPublicAcls: true,
    blockPublicPolicy: true,
    ignorePublicAcls: true,
    restrictPublicBuckets: true,
  });

  new aws.s3.BucketServerSideEncryptionConfigurationV2("AssetsEncryption", {
    bucket: bucket.id,
    rules: [{ applyServerSideEncryptionByDefault: { sseAlgorithm: "AES256" } }],
  });

  if (isLive) {
    new aws.s3.BucketVersioningV2("AssetsVersioning", {
      bucket: bucket.id,
      versioningConfiguration: { status: "Enabled" },
    });
  }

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

  new aws.ssm.Parameter("SsmAssetsBucket", {
    name: `/vf/${stage}/assets/bucket`,
    type: "String",
    value: bucket.bucket,
    overwrite: true,
  });

  return { bucket };
}
