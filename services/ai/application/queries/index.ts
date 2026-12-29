// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Query handlers
import { listCatalogQuery } from "@vf/ai/application/queries/catalog/catalog.list";
import { getChannelModelsQuery } from "@vf/ai/application/queries/model/model.get";
import { listModelsQuery } from "@vf/ai/application/queries/model/models.list";
import { listPromptsQuery } from "@vf/ai/application/queries/prompt/prompt.list";
import { userModelsQuery } from "@vf/ai/application/queries/user/user.models";

// Register all ai query handlers
export function aiQueries(invoker: Invoker): LayerRegistry {
  return {
    "ai.query.listModels": (payload, ctx) => listModelsQuery(invoker, payload as { output?: string }, ctx),
    "ai.query.catalog": (_payload, ctx) => listCatalogQuery(invoker, ctx),
    "ai.query.userModels": (_payload, ctx) => userModelsQuery(invoker, ctx),
    "ai.query.models": (payload, ctx) => getChannelModelsQuery(invoker, payload as { channelId: string }, ctx),
    "ai.query.prompts": (_payload, ctx) => listPromptsQuery(invoker, ctx),
  };
}
