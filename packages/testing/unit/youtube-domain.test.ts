// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Domain functions and contracts under test
import {
  buildYoutubeConsentUrl,
  summarizeInsights,
} from "@vf/youtube/domain/metrics.domain";
import {
  ChannelMetricDailyTableSchema,
  ChannelMetricDtoSchema,
  InsightsSummaryDtoSchema,
  MetricsQuerySchema,
  OAuthStateTableSchema,
  SummaryQuerySchema,
  VideoMetricDailyTableSchema,
  VideoMetricDtoSchema,
  YoutubeLinkTableSchema,
} from "@vf/youtube/domain/insights.contract";

describe("insights domain", () => {
  it("builds Google OAuth consent URL with required offline scopes and S256 PKCE challenge", () => {
    const url = buildYoutubeConsentUrl({
      clientId: "cid-123",
      redirectUri: "https://api.example.com/youtube/oauth/callback",
      state: "st-abc",
      codeChallenge: "pkce-challenge-xyz",
    });
    assert.match(url, /access_type=offline/);
    assert.match(url, /prompt=consent/);
    assert.match(url, /state=st-abc/);
    assert.match(url, /yt-analytics\.readonly/);
    assert.match(url, /code_challenge=pkce-challenge-xyz/);
    assert.match(url, /code_challenge_method=S256/);
  });

  it("summarizes channel totals and sorts video leaderboard by views descending", () => {
    const summary = summarizeInsights({
      channelRows: [
        { channelId: "c1", date: "2026-12-18", views: 100, estimatedMinutesWatched: 300, subscribersGained: 5, subscribersLost: 1, impressions: 1000, impressionsCtr: 0.05, estimatedRevenueUsd: null },
        { channelId: "c1", date: "2026-12-19", views: 250, estimatedMinutesWatched: 700, subscribersGained: 10, subscribersLost: 2, impressions: 2000, impressionsCtr: 0.06, estimatedRevenueUsd: 4.5 },
      ],
      videoRows: [
        { channelVideo: "c1#v1", date: "2026-12-19", views: 50, averageViewDurationSec: 120, averageViewPercentage: 40, likes: 3, comments: 1, impressions: 500, impressionsCtr: 0.04, estimatedRevenueUsd: null },
        { channelVideo: "c1#v2", date: "2026-12-19", views: 200, averageViewDurationSec: 210, averageViewPercentage: 65, likes: 20, comments: 4, impressions: 1500, impressionsCtr: 0.08, estimatedRevenueUsd: 3.2 },
      ],
    });

    assert.equal(summary.channels.c1!.views, 350);
    assert.equal(summary.channels.c1!.netSubscribers, 12);
    assert.equal(summary.channels.c1!.estimatedRevenueUsd, 4.5);
    assert.equal(summary.leaderboard[0]!.videoId, "v2");
    assert.equal(summary.leaderboard[0]!.views, 200);
    assert.equal(InsightsSummaryDtoSchema.safeParse(summary).success, true);
  });

  it("declares all 4 table schemas with expected keys, TTL, and GSIs", () => {
    assert.equal(YoutubeLinkTableSchema.logicalName, "YoutubeLink");
    assert.equal(YoutubeLinkTableSchema.hashKey, "channelId");
    assert.deepEqual(YoutubeLinkTableSchema.gsis, [{ name: "byOwner", hashKey: "owner" }]);

    assert.equal(OAuthStateTableSchema.logicalName, "OAuthState");
    assert.equal(OAuthStateTableSchema.hashKey, "state");
    assert.equal(OAuthStateTableSchema.ttlAttribute, "expiresAt");

    assert.equal(ChannelMetricDailyTableSchema.logicalName, "ChannelMetricDaily");
    assert.equal(ChannelMetricDailyTableSchema.hashKey, "channelId");
    assert.equal(ChannelMetricDailyTableSchema.rangeKey, "date");

    assert.equal(VideoMetricDailyTableSchema.logicalName, "VideoMetricDaily");
    assert.equal(VideoMetricDailyTableSchema.hashKey, "channelVideo");
    assert.equal(VideoMetricDailyTableSchema.rangeKey, "date");
    assert.deepEqual(VideoMetricDailyTableSchema.gsis, [
      { name: "byVideoDate", hashKey: "videoId", rangeKey: "date" },
      { name: "byChannelDate", hashKey: "channelId", rangeKey: "date" },
    ]);
  });

  it("validates query DTOs and rejects storage-only keys on strict outbound DTOs", () => {
    assert.equal(MetricsQuerySchema.safeParse({ from: "2026-12-01", to: "2026-12-10" }).success, true);
    assert.equal(MetricsQuerySchema.safeParse({ from: "2026-13-01" }).success, false);
    assert.equal(MetricsQuerySchema.safeParse({ from: "12-01-2026" }).success, false);

    const validUlid = "01J123456789ABCDEFGHJKMNPQ";
    assert.equal(SummaryQuerySchema.safeParse({ days: 28, channelIds: [validUlid] }).success, true);
    assert.equal(SummaryQuerySchema.safeParse({ days: 28, channelIds: ["not-a-ulid"] }).success, false);
    assert.equal(
      SummaryQuerySchema.safeParse({
        days: 28,
        channelIds: Array.from({ length: 51 }, () => validUlid),
      }).success,
      false,
    );
    assert.equal(SummaryQuerySchema.safeParse({ days: 0 }).success, false);
    assert.equal(SummaryQuerySchema.safeParse({ days: 366 }).success, false);
    assert.equal(SummaryQuerySchema.safeParse({ channelIds: [""] }).success, false);

    assert.equal(
      ChannelMetricDtoSchema.safeParse({
        channelId: "c1",
        date: "2026-12-19",
        views: 10,
        estimatedMinutesWatched: 20,
        subscribersGained: 1,
        subscribersLost: 0,
        impressions: 100,
        impressionsCtr: 0.1,
        estimatedRevenueUsd: null,
        channelVideo: "c1#v1",
      }).success,
      false,
    );

    assert.equal(
      VideoMetricDtoSchema.safeParse({
        channelVideo: "c1#v1",
        channelId: "c1",
        videoId: "v1",
        date: "2026-12-19",
        views: 10,
        averageViewDurationSec: 60,
        averageViewPercentage: 50,
        likes: 2,
        comments: 1,
        impressions: 100,
        impressionsCtr: 0.1,
        estimatedRevenueUsd: null,
      }).success,
      false,
    );
  });
});
