// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Insights DTO contracts
import { MetricsQuerySchema, VideoMetricDtoSchema } from "@vf/insights/domain/insights.contract";

const VideoMetricDtoListSchema = z.array(VideoMetricDtoSchema);

// GET /videos/:videoId/metrics — list metrics for a video
export const videoMetricsGetRoute: RouteDefinition = {
  method: "GET",
  path: "/videos/:videoId/metrics",
  async handler({ params, query, invoker, ctx }) {
    const queryDto = parseInputDto(
      MetricsQuerySchema,
      {
        ...(query.channelId !== undefined ? { channelId: query.channelId } : {}),
        ...(query.from !== undefined ? { from: query.from } : {}),
        ...(query.to !== undefined ? { to: query.to } : {}),
      },
      "MetricsQuery",
    );
    if (!queryDto.ok) return layerErrorToHttp(queryDto);

    const res = await invoker.call(
      "application",
      "insights.query.videoMetrics",
      { videoId: params.videoId, ...queryDto.data },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      VideoMetricDtoListSchema,
      res.data as z.input<typeof VideoMetricDtoListSchema>,
      "VideoMetricDto[]",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Video metrics retrieved", out.data);
  },
};
