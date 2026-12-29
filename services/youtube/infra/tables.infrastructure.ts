// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision YoutubeLink (byOwner GSI), OAuthState (TTL), ChannelMetricDaily, and VideoMetricDaily tables
export function createYoutubeTables(stage: Stage, isLive: boolean) {
  const prefix = isLive ? "VF" : "VF-Dev";

  const youtubeLinkTable = new aws.dynamodb.Table("YoutubeLinkTable", {
    name: `${prefix}-Youtube-Link`,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "channelId",
    attributes: [
      { name: "channelId", type: "S" },
      { name: "owner", type: "S" },
    ],
    globalSecondaryIndexes: [
      {
        name: "byOwner",
        hashKey: "owner",
        projectionType: "ALL",
      },
    ],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  const oauthStateTable = new aws.dynamodb.Table("OAuthStateTable", {
    name: `${prefix}-Youtube-OAuthState`,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "state",
    attributes: [{ name: "state", type: "S" }],
    ttl: { attributeName: "expiresAt", enabled: true },
  });

  const channelMetricTable = new aws.dynamodb.Table("ChannelMetricDailyTable", {
    name: `${prefix}-Youtube-ChannelMetric`,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "channelId",
    rangeKey: "date",
    attributes: [
      { name: "channelId", type: "S" },
      { name: "date", type: "S" },
    ],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  const videoMetricTable = new aws.dynamodb.Table("VideoMetricDailyTable", {
    name: `${prefix}-Youtube-VideoMetric`,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "channelVideo",
    rangeKey: "date",
    attributes: [
      { name: "channelVideo", type: "S" },
      { name: "date", type: "S" },
      { name: "channelId", type: "S" },
      { name: "videoId", type: "S" },
    ],
    globalSecondaryIndexes: [
      {
        name: "byVideoDate",
        hashKey: "videoId",
        rangeKey: "date",
        projectionType: "ALL",
      },
      {
        name: "byChannelDate",
        hashKey: "channelId",
        rangeKey: "date",
        projectionType: "ALL",
      },
    ],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  // Publish sync schedule cron default to SSM
  new aws.ssm.Parameter(
    "SsmYoutubeSyncCron",
    {
      name: `/vf/${stage}/youtube/sync-cron`,
      type: "String",
      value: "cron(0 5 * * ? *)",
      overwrite: true,
    },
    { ignoreChanges: ["value"] },
  );

  return { youtubeLinkTable, oauthStateTable, channelMetricTable, videoMetricTable };
}
