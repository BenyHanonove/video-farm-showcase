// External AWS SSM command
import { DeleteParameterCommand, PutParameterCommand } from "@aws-sdk/client-ssm";

// Shared errors, response helpers, and types
import { DomainException, err, logger, ok, type LayerResponse, type RequestContext, type Stage } from "@vf/shared";

// Runtime secret reader and user key path
import { userOpenRouterKeyParam, type SecureReader } from "@vf/runtime";

// OpenRouter key usage lookup
import { getOpenRouterKeyInfo, type FetchLike } from "@vf/providers";

// Public DTO type
import type { KeyStatusDto } from "@vf/channels/domain/user/user.schema";

// Minimal SSM write client interface for testability
export interface SsmPutClient {
  send(command: PutParameterCommand | DeleteParameterCommand): Promise<object>;
}

// Store the caller's key as an SSM SecureString, replacing any earlier one
export async function saveUserKey(
  client: SsmPutClient,
  stage: Stage,
  apiKey: string,
  ctx: RequestContext,
): Promise<LayerResponse<{ saved: true }>> {
  const name = userOpenRouterKeyParam(stage, ctx.ownerId);
  try {
    await client.send(
      new PutParameterCommand({ Name: name, Value: apiKey, Type: "SecureString", Overwrite: true }),
    );
  } catch (error) {
    // Log the error name only, because SSM messages can quote the rejected value
    const reason = error instanceof Error ? error.name : "unknown error";
    logger.error(new Error(`Saving the user OpenRouter key failed: ${reason}`), { requestId: ctx.requestId });
    return err("Upstream", "Could not store the OpenRouter key");
  }
  return ok({ saved: true });
}

// Remove the caller's own key; a key that is already gone is fine
export async function deleteUserKey(
  client: SsmPutClient,
  stage: Stage,
  ctx: RequestContext,
): Promise<LayerResponse<{ deleted: true }>> {
  const name = userOpenRouterKeyParam(stage, ctx.ownerId);
  try {
    await client.send(new DeleteParameterCommand({ Name: name }));
  } catch (error) {
    const reason = error instanceof Error ? error.name : "unknown error";
    if (reason !== "ParameterNotFound") {
      logger.error(new Error(`Deleting the user OpenRouter key failed: ${reason}`), { requestId: ctx.requestId });
      return err("Upstream", "Could not delete the OpenRouter key");
    }
  }
  return ok({ deleted: true });
}

// Report whether the caller has a key of their own and what is left on it (never the stage key)
export async function getUserKeyStatus(
  read: SecureReader,
  stage: Stage,
  ctx: RequestContext,
  fetchFn?: FetchLike,
): Promise<LayerResponse<KeyStatusDto>> {
  const apiKey = (await read(userOpenRouterKeyParam(stage, ctx.ownerId)))?.trim();
  if (!apiKey) return ok({ configured: false });
  try {
    return ok({ configured: true, ...(await getOpenRouterKeyInfo(apiKey, fetchFn)) });
  } catch (error) {
    if (error instanceof DomainException) return err(error.type, error.message);
    throw error;
  }
}
