// Shared types
import type { Invoker, LayerRegistry } from "@vf/shared";

// Query handlers
import { driveStatusQuery } from "@vf/account/application/queries/drive/drive.status";
import { keyStatusQuery } from "@vf/account/application/queries/user/user.keyStatus";

// Register all account query handlers
export function accountQueries(invoker: Invoker): LayerRegistry {
  return {
    "account.query.keyStatus": (_payload, ctx) => keyStatusQuery(invoker, ctx),
    "account.query.driveStatus": (_payload, ctx) => driveStatusQuery(invoker, ctx),
  };
}
