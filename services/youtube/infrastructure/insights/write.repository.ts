// Node built-in crypto for single-use OAuth state tokens and PKCE
import { createHash, randomBytes } from "node:crypto";

// External AWS EventBridge and DynamoDB write commands
import { EventBridgeClient, PutEventsCommand } from "@aws-sdk/client-eventbridge";
import { DeleteCommand } from "@aws-sdk/lib-dynamodb";

// Shared helpers and config error
import {
  ConfigError,
  err,
  ok,
  type JsonValue,
  type LayerResponse,
  type RequestContext,
  type Stage,
} from "@vf/shared";

// Runtime strict CQRS write model, secret reader type, and client interfaces
import {
  DynamoWriteModel,
  type DynamoReadClient,
  type DynamoWriteClient,
  type SecureReader,
} from "@vf/runtime";

// Domain table schemas and metric row types
import {
  ChannelMetricDailyTableSchema,
  OAuthStateRecordSchema,
  OAuthStateTableSchema,
  VideoMetricDailyTableSchema,
  YoutubeLinkTableSchema,
} from "@vf/youtube/domain/insights.contract";
import type { ChannelMetricRow, VideoMetricRow } from "@vf/youtube/domain/metrics.domain";

// Write-side dependencies for insights mutations and event publishing
export interface InsightsWriteDeps {
  readDoc: DynamoReadClient;
  writeDoc: DynamoWriteClient;
  events: EventBridgeClient;
  youtubeLinkTable: string;
  oauthStateTable: string;
  channelMetricTable: string;
  videoMetricTable: string;
  busName: string;
  fixtureMode: boolean;
  readParam?: SecureReader;
}

// Canonical SSM parameter path for Google OAuth client ID
export function googleOAuthClientIdParam(stage: Stage): string {
  return `/vf/${stage}/google/oauth-client-id`;
}

// Detect DynamoDB ConditionalCheckFailedException across SDK errors and test doubles
function isConditionFailed(error: Error | { name?: string } | null | undefined): boolean {
  return Boolean(error && error.name === "ConditionalCheckFailedException");
}

// Create a single-use, owner-bound OAuth state item with PKCE verifier and 10-minute TTL
export async function createOAuthState(
  deps: Pick<InsightsWriteDeps, "writeDoc" | "oauthStateTable" | "fixtureMode" | "readParam">,
  input: { channelId: string; redirectUri: string },
  ctx: Pick<RequestContext, "ownerId" | "stage">,
): Promise<
  LayerResponse<{ state: string; clientId: string; redirectUri: string; codeChallenge: string }>
> {
  if (!input.redirectUri?.trim()) {
    return err("Validation", "redirectUri is required");
  }
  const stage: Stage = ctx.stage;
  const paramName = googleOAuthClientIdParam(stage);
  const rawClientId = deps.readParam ? await deps.readParam(paramName) : undefined;
  const clientId = rawClientId?.trim();
  if (!clientId) {
    if (!deps.fixtureMode) {
      return err("NotImplemented", "Google OAuth client id is not configured", {
        code: "NOT_IMPLEMENTED",
      });
    }
    const configErr = new ConfigError(
      `Missing Google OAuth client id parameter: ${paramName}`,
      [paramName],
    );
    return err("Upstream", configErr.message, { error: configErr.name, keys: configErr.keys });
  }

  const state = randomBytes(24).toString("base64url");
  const codeVerifier = randomBytes(32).toString("base64url");
  const codeChallenge = createHash("sha256").update(codeVerifier).digest("base64url");
  const expiresAt = Math.floor(Date.now() / 1000) + 600;

  const model = new DynamoWriteModel(deps.writeDoc, deps.oauthStateTable, OAuthStateTableSchema);
  const putRes = await model.put({
    state,
    ownerId: ctx.ownerId,
    channelId: input.channelId,
    codeVerifier,
    kind: "youtube",
    expiresAt,
  });
  if (!putRes.ok) return putRes;

  return ok({
    state,
    clientId,
    redirectUri: input.redirectUri,
    codeChallenge,
  });
}

// Atomically consume a single-use, unexpired OAuth state via one conditional DeleteCommand
export async function consumeOAuthState(
  deps: Pick<InsightsWriteDeps, "writeDoc" | "oauthStateTable" | "youtubeLinkTable" | "fixtureMode">,
  state: string,
  now = Math.floor(Date.now() / 1000),
): Promise<
  LayerResponse<{ ownerId: string; channelId: string; codeVerifier: string; source: "fixture" }>
> {
  if (!deps.fixtureMode) {
    return err("NotImplemented", "YouTube OAuth token exchange is not implemented", {
      code: "NOT_IMPLEMENTED",
    });
  }

  let deletedAttributes: object | undefined;
  try {
    const delRes = await deps.writeDoc.send(
      new DeleteCommand({
        TableName: deps.oauthStateTable,
        Key: { state },
        ConditionExpression: "attribute_exists(#s) AND expiresAt > :now",
        ExpressionAttributeNames: { "#s": "state" },
        ExpressionAttributeValues: { ":now": now },
        ReturnValues: "ALL_OLD",
      }),
    );
    deletedAttributes = delRes.Attributes;
  } catch (cause) {
    if (isConditionFailed(cause as Error | { name?: string } | null | undefined)) {
      return err("Validation", "Invalid or expired state");
    }
    throw cause;
  }

  const parsed = OAuthStateRecordSchema.safeParse(deletedAttributes);
  if (!parsed.success) {
    return err("Validation", "Invalid or expired state");
  }

  const linkModel = new DynamoWriteModel(deps.writeDoc, deps.youtubeLinkTable, YoutubeLinkTableSchema);
  const putRes = await linkModel.put({
    channelId: parsed.data.channelId,
    owner: parsed.data.ownerId,
    ytChannelId: `yt-${parsed.data.channelId}`,
    status: "linked",
    source: "fixture",
    linkedAt: Date.now(),
  });
  if (!putRes.ok) return putRes;

  return ok({
    ownerId: parsed.data.ownerId,
    channelId: parsed.data.channelId,
    codeVerifier: parsed.data.codeVerifier,
    source: "fixture",
  });
}

// Mark an existing YouTube channel link as revoked (returns NotFound if absent)
export async function unlinkYoutube(
  deps: Pick<InsightsWriteDeps, "writeDoc" | "youtubeLinkTable">,
  channelId: string,
): Promise<LayerResponse<{ unlinked: boolean }>> {
  const model = new DynamoWriteModel(deps.writeDoc, deps.youtubeLinkTable, YoutubeLinkTableSchema);
  const res = await model.update(
    { channelId },
    {
      UpdateExpression: "SET #st = :rev",
      ConditionExpression: "attribute_exists(channelId)",
      ExpressionAttributeNames: { "#st": "status" },
      ExpressionAttributeValues: { ":rev": "revoked" },
    },
  );
  if (!res.ok) {
    if (res.error.type === "Conflict") {
      return err("NotFound", `YouTube link for channel "${channelId}" not found`);
    }
    return res;
  }
  return ok({ unlinked: true });
}

// Sync daily metrics for a channel (fixture mode writes deterministic canned rows in dev)
export async function syncChannelMetrics(
  deps: Pick<InsightsWriteDeps, "writeDoc" | "channelMetricTable" | "videoMetricTable" | "fixtureMode">,
  channelId: string,
): Promise<LayerResponse<{ synced: boolean; rows: number }>> {
  if (!deps.fixtureMode) {
    return err("NotImplemented", "YouTube Analytics sync is not implemented", {
      code: "NOT_IMPLEMENTED",
    });
  }

  const today = new Date().toISOString().slice(0, 10);
  const chRow: ChannelMetricRow = {
    channelId,
    date: today,
    views: 420,
    estimatedMinutesWatched: 1680,
    subscribersGained: 14,
    subscribersLost: 2,
    impressions: 5200,
    impressionsCtr: 0.062,
    estimatedRevenueUsd: 6.4,
  };
  const chModel = new DynamoWriteModel(deps.writeDoc, deps.channelMetricTable, ChannelMetricDailyTableSchema);
  const chRes = await chModel.put(chRow);
  if (!chRes.ok) return chRes;

  const vRow: VideoMetricRow & { channelId: string; videoId: string } = {
    channelVideo: `${channelId}#fixture-video-1`,
    channelId,
    videoId: "fixture-video-1",
    date: today,
    views: 420,
    averageViewDurationSec: 240,
    averageViewPercentage: 58.4,
    likes: 31,
    comments: 7,
    impressions: 5200,
    impressionsCtr: 0.062,
    estimatedRevenueUsd: 6.4,
  };
  const vidModel = new DynamoWriteModel(deps.writeDoc, deps.videoMetricTable, VideoMetricDailyTableSchema);
  const vidRes = await vidModel.put(vRow);
  if (!vidRes.ok) return vidRes;

  return ok({ synced: true, rows: 2 });
}

// Publish an insights domain event to EventBridge and verify delivery acceptance
export async function publishInsightsEvent(
  events: EventBridgeClient,
  busName: string,
  detailType: string,
  detail: JsonValue | object,
): Promise<LayerResponse<{ published: boolean }>> {
  const res = await events.send(
    new PutEventsCommand({
      Entries: [
        {
          EventBusName: busName,
          Source: "vf.youtube",
          DetailType: detailType,
          Detail: JSON.stringify(detail),
        },
      ],
    }),
  );
  if (res.FailedEntryCount && res.FailedEntryCount > 0) {
    return err("Upstream", `EventBridge rejected ${detailType} event (${res.FailedEntryCount} failed)`);
  }
  return ok({ published: true });
}
