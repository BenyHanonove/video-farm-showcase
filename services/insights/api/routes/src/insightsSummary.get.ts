// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import type { z } from "zod";

// Shared DTO validation helpers
import { parseInputDto, validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Insights DTO contracts
import { InsightsSummaryDtoSchema, SummaryQuerySchema } from "@vf/insights/domain/insights.contract";

// GET /insights/summary — retrieve aggregated insights summary
export const insightsSummaryGetRoute: RouteDefinition = {
  method: "GET",
  path: "/insights/summary",
  async handler({ query, invoker, ctx }) {
    const queryDto = parseInputDto(
      SummaryQuerySchema,
      {
        ...(query.days !== undefined ? { days: Number(query.days) } : {}),
        ...(query.channelIds !== undefined
          ? { channelIds: query.channelIds.split(",").map((id) => id.trim()) }
          : {}),
      },
      "SummaryQuery",
    );
    if (!queryDto.ok) return layerErrorToHttp(queryDto);

    const res = await invoker.call("application", "insights.query.summary", queryDto.data, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      InsightsSummaryDtoSchema,
      res.data as z.input<typeof InsightsSummaryDtoSchema>,
      "InsightsSummaryDto",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Insights summary retrieved", out.data);
  },
};
