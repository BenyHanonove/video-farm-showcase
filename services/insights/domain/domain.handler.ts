// Shared response helper
import { ok } from "@vf/shared";

// Runtime layer handler wrapper
import { createLayerHandler } from "@vf/runtime";

// Domain functions exposed over Lambda invoke
import {
  buildYoutubeConsentUrl,
  summarizeInsights,
  type ChannelMetricRow,
  type VideoMetricRow,
} from "@vf/insights/domain/metrics.domain";

// Composition root for vf-[dev-]insights-domain (no AWS permissions)
export const handler = createLayerHandler({
  "insights.buildConsentUrl": async (payload) =>
    ok(
      buildYoutubeConsentUrl(
        payload as { clientId: string; redirectUri: string; state: string; codeChallenge: string },
      ),
    ),
  "insights.summarize": async (payload) =>
    ok(summarizeInsights(payload as { channelRows: ChannelMetricRow[]; videoRows: VideoMetricRow[] })),
});
