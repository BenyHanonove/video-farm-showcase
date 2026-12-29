// Runtime route definition type
import type { RouteDefinition } from "@vf/runtime";

// Individual channels HTTP routes
import { deleteArtStyleRoute } from "@vf/channels/api/routes/src/artStyle.delete";
import { updateArtStylePatchRoute } from "@vf/channels/api/routes/src/artStyle.patch";
import { createArtStylePostRoute } from "@vf/channels/api/routes/src/artStyle.post";
import { listArtStylesGetRoute } from "@vf/channels/api/routes/src/artStyles.get";
import { approveBiblePostRoute } from "@vf/channels/api/routes/src/bibleApprove.post";
import { commentBiblePostRoute } from "@vf/channels/api/routes/src/bibleComment.post";
import { generateBiblePostRoute } from "@vf/channels/api/routes/src/bibleGenerate.post";
import { updateBiblePutRoute } from "@vf/channels/api/routes/src/bible.put";
import { createChannelPostRoute } from "@vf/channels/api/routes/src/channel.post";
import { getChannelGetRoute } from "@vf/channels/api/routes/src/channel.get";
import { listChannelsGetRoute } from "@vf/channels/api/routes/src/channels.get";
import { healthGetRoute } from "@vf/channels/api/routes/src/health.get";

import { updateChannelPatchRoute } from "@vf/channels/api/routes/src/channel.patch";
import { pauseChannelPostRoute } from "@vf/channels/api/routes/src/channelPause.post";
import { resumeChannelPostRoute } from "@vf/channels/api/routes/src/channelResume.post";
import { archiveChannelPostRoute } from "@vf/channels/api/routes/src/channelArchive.post";
import { unarchiveChannelPostRoute } from "@vf/channels/api/routes/src/channelUnarchive.post";

// Ordered list of all HTTP routes for the channels service
export const channelsRoutes: readonly RouteDefinition[] = [
  healthGetRoute,
  createChannelPostRoute,
  listChannelsGetRoute,
  getChannelGetRoute,
  updateChannelPatchRoute,
  pauseChannelPostRoute,
  resumeChannelPostRoute,
  archiveChannelPostRoute,
  unarchiveChannelPostRoute,
  generateBiblePostRoute,
  commentBiblePostRoute,
  updateBiblePutRoute,
  approveBiblePostRoute,
  createArtStylePostRoute,
  listArtStylesGetRoute,
  updateArtStylePatchRoute,
  deleteArtStyleRoute,
];
