// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Insights DTO contracts
import { ChannelMetricDtoSchema, MetricsQuerySchema } from "@vf/insights/domain/insights.contract";

const ChannelMetricDtoListSchema = z.array(ChannelMetricDtoSchema);

// GET /channels/:channelId/metrics — list metrics for a channel
export const channelMetricsGetRoute: RouteDefinition = {
  method: "GET",
  path: "/channels/:channelId/metrics",
  async handler({ params, query, invoker, ctx }) {
    const queryDto = parseInputDto(
      MetricsQuerySchema,
      {
        ...(query.from !== undefined ? { from: query.from } : {}),
        ...(query.to !== undefined ? { to: query.to } : {}),
      },
      "MetricsQuery",
    );
    if (!queryDto.ok) return layerErrorToHttp(queryDto);

    const res = await invoker.call(
      "application",
      "insights.query.channelMetrics",
      { channelId: params.channelId, ...queryDto.data },
      ctx!,
    );
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      ChannelMetricDtoListSchema,
      res.data as z.input<typeof ChannelMetricDtoListSchema>,
      "ChannelMetricDto[]",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Channel metrics retrieved", out.data);
  },
};
