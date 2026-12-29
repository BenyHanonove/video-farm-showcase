// External Pulumi AWS types
import type * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision the function other services call: it can read a pitch and its picture, never write them
export function createPitchesInternal(stage: Stage, pitchTable: aws.dynamodb.Table, bucket: aws.s3.BucketV2) {
  // pitch.get, invoked by videos; its picture link is signed with this role
  const internalFn = new sst.aws.Function("PitchesInternal", {
    handler: "internal/internal.handler.handler",
    timeout: "15 seconds",
    memory: "256 MB",
    environment: { PITCHES_PITCH_TABLE_NAME: pitchTable.name, ASSETS_BUCKET: bucket.bucket, STAGE: stage },
    permissions: [
      { actions: ["dynamodb:GetItem"], resources: [pitchTable.arn] },
      { actions: ["s3:GetObject"], resources: [$interpolate`${bucket.arn}/pitches/*`] },
    ],
  });

  return { internalFn };
}
