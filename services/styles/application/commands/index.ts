// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Domain input types
import type { CreateArtStyleRequest, UpdateArtStyleInput } from "@vf/styles/domain/artStyle/artStyle.schema";

// Command handlers
import { createArtStyleCommand } from "@vf/styles/application/commands/artStyle/artStyle.create";
import { deleteArtStyleCommand } from "@vf/styles/application/commands/artStyle/artStyle.delete";
import { updateArtStyleCommand } from "@vf/styles/application/commands/artStyle/artStyle.update";

// Register all styles command handlers
export function stylesCommands(invoker: Invoker): LayerRegistry {
  return {
    "styles.command.createArtStyle": (payload, ctx) =>
      createArtStyleCommand(invoker, payload as CreateArtStyleRequest, ctx),
    "styles.command.updateArtStyle": (payload, ctx) =>
      updateArtStyleCommand(invoker, payload as UpdateArtStyleInput, ctx),
    "styles.command.deleteArtStyle": (payload, ctx) =>
      deleteArtStyleCommand(invoker, payload as { id: string }, ctx),
  };
}
