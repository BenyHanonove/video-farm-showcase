// External HTTP status codes and Zod
import { StatusCodes } from "http-status-codes";
import { z } from "zod";

// Shared DTO validation helpers
import { validateOutputDto } from "@vf/shared";

// Runtime HTTP helpers
import { layerErrorToHttp, toHttpResponse, type RouteDefinition } from "@vf/runtime";

// Channels DTO contracts
import { ChannelDtoSchema } from "@vf/channels/domain/channel/channel.schema";

const ChannelDtoListSchema = z.array(ChannelDtoSchema);

// GET /channels — list channels; ?archived=true lists the archived ones instead
export const listChannelsGetRoute: RouteDefinition = {
  method: "GET",
  path: "/channels",
  async handler({ query, invoker, ctx }) {
    const res = await invoker.call("application", "channels.query.list", { archived: query.archived === "true" }, ctx!);
    if (!res.ok) return layerErrorToHttp(res);

    const out = validateOutputDto(
      ChannelDtoListSchema,
      res.data as z.input<typeof ChannelDtoListSchema>,
      "ChannelDto[]",
    );
    if (!out.ok) return layerErrorToHttp(out);

    return toHttpResponse(StatusCodes.OK, "Channels retrieved", out.data);
  },
};
