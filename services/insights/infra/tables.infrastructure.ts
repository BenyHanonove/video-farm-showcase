// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision YoutubeLink, OAuthState (TTL), ChannelMetricDaily, and VideoMetricDaily tables
export function createInsightsTables(stage: Stage, isLive: boolean) {
  const prefix = isLive ? "VF" : "VF-Dev";

  const youtubeLinkTable = new aws.dynamodb.Table("YoutubeLinkTable", {
    name: `${prefix}-YoutubeLink`,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "channelId",
    attributes: [{ name: "channelId", type: "S" }],
    deletionProtectionEnabled: isLive,
    pointInTimeRecovery: { enabled: isLive },
  });

  const oauthStateTable = new aws.dynamodb.Table("OAuthStateTable", {
    name: `${prefix}-OAuthState`,
    billingMode: "PAY_PER_REQUEST",
    hashKey: "state",
    attributes: [{ name: "state", type: "S" }],
    ttl: { attributeName: "expiresAt", enabled: true },
  });

  const channelMetricTable = new aws.dynamodb.Table("ChannelMetricDailyTable", {
    name: `${prefix}-ChannelMetricDaily`,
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
    name: `${prefix}-VideoMetricDaily`,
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
    "SsmInsightsSyncCron",
    {
      name: `/vf/${stage}/insights/sync-cron`,
      type: "String",
      value: "cron(0 5 * * ? *)",
      overwrite: true,
    },
    { ignoreChanges: ["value"] },
  );

  return { youtubeLinkTable, oauthStateTable, channelMetricTable, videoMetricTable };
}
