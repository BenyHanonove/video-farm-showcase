// Runtime route definition type
import type { RouteDefinition } from "@vf/runtime";

// Individual ai HTTP routes
import { listCatalogGetRoute } from "@vf/ai/api/routes/src/catalog.get";
import { saveCatalogPostRoute } from "@vf/ai/api/routes/src/catalog.post";
import { setChannelModelPutRoute } from "@vf/ai/api/routes/src/channelModel.put";
import { listChannelModelsGetRoute } from "@vf/ai/api/routes/src/channelModels.get";
import { healthGetRoute } from "@vf/ai/api/routes/src/health.get";
import { listModelsGetRoute } from "@vf/ai/api/routes/src/models.get";
import { resetPromptDeleteRoute } from "@vf/ai/api/routes/src/prompt.delete";
import { savePromptPutRoute } from "@vf/ai/api/routes/src/prompt.put";
import { listPromptsGetRoute } from "@vf/ai/api/routes/src/prompts.get";
import { getUserModelsGetRoute } from "@vf/ai/api/routes/src/userModels.get";
import { selectUserModelsPutRoute } from "@vf/ai/api/routes/src/userModels.put";

// Ordered list of all HTTP routes for the ai service
export const aiRoutes: readonly RouteDefinition[] = [
  healthGetRoute,
  listModelsGetRoute,
  listCatalogGetRoute,
  saveCatalogPostRoute,
  getUserModelsGetRoute,
  selectUserModelsPutRoute,
  listPromptsGetRoute,
  savePromptPutRoute,
  resetPromptDeleteRoute,
  listChannelModelsGetRoute,
  setChannelModelPutRoute,
];
