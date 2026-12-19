// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// Domain functions under test
import {
  buildYoutubeConsentUrl,
  summarizeInsights,
} from "@vf/insights/domain/metrics";

describe("insights domain", () => {
  it("builds Google OAuth consent URL with required offline scopes", () => {
    const url = buildYoutubeConsentUrl({
      clientId: "cid-123",
      redirectUri: "https://api.example.com/youtube/oauth/callback",
      state: "st-abc",
    });
    assert.match(url, /access_type=offline/);
    assert.match(url, /prompt=consent/);
    assert.match(url, /state=st-abc/);
    assert.match(url, /yt-analytics\.readonly/);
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
  });
});
