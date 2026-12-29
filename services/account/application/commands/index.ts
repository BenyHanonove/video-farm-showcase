// Shared types
import type { Invoker, JsonObject, LayerRegistry } from "@vf/shared";

// Command handlers
import { authorizeDriveCommand } from "@vf/account/application/commands/drive/drive.authorize";
import { completeDriveCommand } from "@vf/account/application/commands/drive/drive.complete";
import { disconnectDriveCommand } from "@vf/account/application/commands/drive/drive.disconnect";
import { deleteKeyCommand } from "@vf/account/application/commands/user/user.deleteKey";
import { saveKeyCommand } from "@vf/account/application/commands/user/user.saveKey";

// Register all account command handlers
export function accountCommands(invoker: Invoker): LayerRegistry {
  return {
    "account.command.saveKey": (payload, ctx) => saveKeyCommand(invoker, payload as JsonObject, ctx),
    "account.command.deleteKey": (_payload, ctx) => deleteKeyCommand(invoker, ctx),
    "account.command.authorizeDrive": (payload, ctx) => authorizeDriveCommand(invoker, payload as JsonObject, ctx),
    "account.command.completeDrive": (payload, ctx) => completeDriveCommand(invoker, payload as JsonObject, ctx),
    "account.command.disconnectDrive": (_payload, ctx) => disconnectDriveCommand(invoker, ctx),
  };
}
