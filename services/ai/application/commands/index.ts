// Shared types
import type { Invoker, JsonObject, LayerRegistry, PromptKey } from "@vf/shared";

// Domain input types
import type { SavePromptInput } from "@vf/ai/domain/prompt/prompt.schema";

// Command handlers
import { saveCatalogModelCommand } from "@vf/ai/application/commands/catalog/catalog.save";
import { setModelCommand } from "@vf/ai/application/commands/model/model.set";
import { resetPromptCommand } from "@vf/ai/application/commands/prompt/prompt.reset";
import { savePromptCommand } from "@vf/ai/application/commands/prompt/prompt.save";
import { selectModelsCommand } from "@vf/ai/application/commands/user/user.selectModels";

// Register all ai command handlers
export function aiCommands(invoker: Invoker): LayerRegistry {
  return {
    "ai.command.saveCatalogModel": (payload, ctx) => saveCatalogModelCommand(invoker, payload as JsonObject, ctx),
    "ai.command.selectModels": (payload, ctx) => selectModelsCommand(invoker, payload as JsonObject, ctx),
    "ai.command.setModel": (payload, ctx) =>
      setModelCommand(invoker, payload as { channelId: string; step: string }, ctx),
    "ai.command.savePrompt": (payload, ctx) => savePromptCommand(invoker, payload as SavePromptInput, ctx),
    "ai.command.resetPrompt": (payload, ctx) => resetPromptCommand(invoker, payload as { key: PromptKey }, ctx),
  };
}
