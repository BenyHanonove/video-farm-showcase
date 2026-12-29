// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Query handlers
import { listArtStylesQuery } from "@vf/styles/application/queries/artStyle/artStyle.list";

// Register all styles query handlers
export function stylesQueries(invoker: Invoker): LayerRegistry {
  return {
    "styles.query.artStyles": (_payload, ctx) => listArtStylesQuery(invoker, ctx),
  };
}
