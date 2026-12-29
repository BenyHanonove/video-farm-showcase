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
import { listChannelModelsGetRoute } from "@vf/channels/api/routes/src/channelModels.get";
import { listChannelsGetRoute } from "@vf/channels/api/routes/src/channels.get";
import { healthGetRoute } from "@vf/channels/api/routes/src/health.get";
import { listModelsGetRoute } from "@vf/channels/api/routes/src/models.get";
import { setChannelModelPutRoute } from "@vf/channels/api/routes/src/channelModel.put";

import { updateChannelPatchRoute } from "@vf/channels/api/routes/src/channel.patch";
import { pauseChannelPostRoute } from "@vf/channels/api/routes/src/channelPause.post";
import { resumeChannelPostRoute } from "@vf/channels/api/routes/src/channelResume.post";
import { archiveChannelPostRoute } from "@vf/channels/api/routes/src/channelArchive.post";
import { unarchiveChannelPostRoute } from "@vf/channels/api/routes/src/channelUnarchive.post";

import { listCatalogGetRoute } from "@vf/channels/api/routes/src/catalog.get";
import { saveCatalogPostRoute } from "@vf/channels/api/routes/src/catalog.post";
import { deleteDriveRoute } from "@vf/channels/api/routes/src/drive.delete";
import { getDriveGetRoute } from "@vf/channels/api/routes/src/drive.get";
import { authorizeDrivePostRoute } from "@vf/channels/api/routes/src/driveAuthorize.post";
import { completeDrivePostRoute } from "@vf/channels/api/routes/src/driveComplete.post";
import { resetPromptDeleteRoute } from "@vf/channels/api/routes/src/prompt.delete";
import { savePromptPutRoute } from "@vf/channels/api/routes/src/prompt.put";
import { listPromptsGetRoute } from "@vf/channels/api/routes/src/prompts.get";
import { deleteUserKeyRoute } from "@vf/channels/api/routes/src/userKey.delete";
import { getUserKeyGetRoute } from "@vf/channels/api/routes/src/userKey.get";
import { saveUserKeyPutRoute } from "@vf/channels/api/routes/src/userKey.put";
import { getUserModelsGetRoute } from "@vf/channels/api/routes/src/userModels.get";
import { selectUserModelsPutRoute } from "@vf/channels/api/routes/src/userModels.put";

// Ordered list of all HTTP routes for the channels service
export const channelsRoutes: readonly RouteDefinition[] = [
  healthGetRoute,
  createChannelPostRoute,
  listChannelsGetRoute,
  listModelsGetRoute,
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
  setChannelModelPutRoute,
  listChannelModelsGetRoute,
  createArtStylePostRoute,
  listArtStylesGetRoute,
  updateArtStylePatchRoute,
  deleteArtStyleRoute,
  listPromptsGetRoute,
  savePromptPutRoute,
  resetPromptDeleteRoute,
  listCatalogGetRoute,
  saveCatalogPostRoute,
  getUserModelsGetRoute,
  selectUserModelsPutRoute,
  getUserKeyGetRoute,
  saveUserKeyPutRoute,
  deleteUserKeyRoute,
  getDriveGetRoute,
  authorizeDrivePostRoute,
  completeDrivePostRoute,
  deleteDriveRoute,
];
