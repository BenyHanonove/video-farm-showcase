// Node randomness and constant-time comparison
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

// External AWS SSM commands and Zod
import { DeleteParameterCommand, PutParameterCommand } from "@aws-sdk/client-ssm";
import { z } from "zod";

// Shared response helpers, JSON parsing and types
import { err, logger, ok, parseJsonValue, type LayerResponse, type RequestContext, type Stage } from "@vf/shared";

// Runtime secret reader, Drive parameter names and credentials
import { parseDriveCredentials, userDriveParam, userDrivePendingParam, type DriveCredentials, type SecureReader } from "@vf/runtime";

// Validated inputs
import type { AuthorizeDriveInput, CompleteDriveInput, DriveConsentDto, DriveDisconnectedDto } from "@vf/channels/domain/drive/drive.schema";

// SSM write client and Google consent calls
import type { SsmPutClient } from "@vf/channels/infrastructure/key/key.ops";
import { buildConsentUrl, createPkce, exchangeConsentCode, revokeGrant } from "@vf/channels/infrastructure/drive/googleConsent.ops";

const PENDING_TTL_MS = 10 * 60_000;
const START_AGAIN = "This Google Drive link was already used or has expired. Connect again.";

export interface DriveLinkDeps {
  ssm: SsmPutClient;
  // Uncached, so a link that was just started or replaced is the one read
  read: SecureReader;
  stage: Stage;
  fetch: typeof fetch;
  now?: () => number;
}

const PendingLinkSchema = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  state: z.string().min(1),
  codeVerifier: z.string().min(1),
  redirectUri: z.string().min(1),
  expiresAt: z.number(),
});
type PendingLink = z.infer<typeof PendingLinkSchema>;

function parsePending(raw: string | undefined): PendingLink | undefined {
  if (!raw) return undefined;
  try {
    return PendingLinkSchema.safeParse(parseJsonValue(raw)).data;
  } catch {
    return undefined;
  }
}

// Digests have one length, so the comparison time says nothing about the state
function sameState(a: string, b: string): boolean {
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(a), digest(b));
}

// Log the error name only, because SSM messages can quote the rejected value
function logFailure(action: string, error: Error | undefined, ctx: RequestContext): void {
  logger.error(new Error(`${action} failed: ${error?.name ?? "unknown error"}`), { requestId: ctx.requestId });
}

async function storeSecret(deps: DriveLinkDeps, name: string, value: DriveCredentials | PendingLink, ctx: RequestContext): Promise<LayerResponse<null>> {
  try {
    await deps.ssm.send(new PutParameterCommand({ Name: name, Value: JSON.stringify(value), Type: "SecureString", Overwrite: true }));
    return ok(null);
  } catch (error) {
    logFailure("Saving the Drive link", error instanceof Error ? error : undefined, ctx);
    return err("Upstream", "Could not store the Google Drive link");
  }
}

// `removed` is false when there was nothing to delete, which happens to all but one of several callers
async function removeSecret(deps: DriveLinkDeps, name: string, ctx: RequestContext): Promise<LayerResponse<{ removed: boolean }>> {
  try {
    await deps.ssm.send(new DeleteParameterCommand({ Name: name }));
    return ok({ removed: true });
  } catch (error) {
    if (error instanceof Error && error.name === "ParameterNotFound") return ok({ removed: false });
    logFailure("Deleting the Drive link", error instanceof Error ? error : undefined, ctx);
    return err("Upstream", "Could not delete the Google Drive link");
  }
}

// Start a link; working credentials stay in place until the new consent succeeds
export async function authorizeDrive(deps: DriveLinkDeps, input: AuthorizeDriveInput, ctx: RequestContext): Promise<LayerResponse<DriveConsentDto>> {
  const { clientId, clientSecret, redirectUri } = input;
  const client = clientId && clientSecret
    ? { clientId, clientSecret }
    : parseDriveCredentials(await deps.read(userDriveParam(deps.stage, ctx.ownerId)));
  if (!client) return err("Validation", "Enter the Google client id and client secret");

  const state = randomBytes(32).toString("base64url");
  const pkce = createPkce();
  const pending: PendingLink = {
    clientId: client.clientId,
    clientSecret: client.clientSecret,
    state,
    codeVerifier: pkce.verifier,
    redirectUri,
    expiresAt: (deps.now ?? Date.now)() + PENDING_TTL_MS,
  };
  const stored = await storeSecret(deps, userDrivePendingParam(deps.stage, ctx.ownerId), pending, ctx);
  if (!stored.ok) return stored;
  return ok({ consentUrl: buildConsentUrl({ clientId: client.clientId, redirectUri, state, codeChallenge: pkce.challenge }) });
}

// Finish the link that this user started
export async function completeDrive(deps: DriveLinkDeps, input: CompleteDriveInput, ctx: RequestContext): Promise<LayerResponse<{ linkedAt: number }>> {
  const now = deps.now ?? Date.now;
  const name = userDrivePendingParam(deps.stage, ctx.ownerId);
  const pending = parsePending(await deps.read(name));
  // A wrong state leaves the pending link alone, so a forged callback cannot cancel it
  if (!pending || !sameState(pending.state, input.state)) return err("Validation", START_AGAIN);

  // Removed before use: only the caller whose delete succeeded goes on
  const removed = await removeSecret(deps, name, ctx);
  if (!removed.ok) return removed;
  if (!removed.data.removed || pending.expiresAt <= now()) return err("Validation", START_AGAIN);

  const { clientId, clientSecret, codeVerifier, redirectUri } = pending;
  const refreshToken = await exchangeConsentCode(deps.fetch, { clientId, clientSecret, code: input.code, codeVerifier, redirectUri });
  if (!refreshToken.ok) return refreshToken;

  // The replaced token is not revoked: Google drops the whole grant of a client, the new token included
  const stored = await storeSecret(deps, userDriveParam(deps.stage, ctx.ownerId), { clientId, clientSecret, refreshToken: refreshToken.data }, ctx);
  if (!stored.ok) return stored;
  return ok({ linkedAt: now() });
}

// Remove the link and anything half started
export async function disconnectDrive(deps: DriveLinkDeps, ctx: RequestContext): Promise<LayerResponse<DriveDisconnectedDto>> {
  const name = userDriveParam(deps.stage, ctx.ownerId);
  const credentials = parseDriveCredentials(await deps.read(name));
  if (credentials) await revokeGrant(deps.fetch, credentials.refreshToken);
  for (const param of [name, userDrivePendingParam(deps.stage, ctx.ownerId)]) {
    const removed = await removeSecret(deps, param, ctx);
    if (!removed.ok) return removed;
  }
  return ok({ connected: false });
}

// Whether usable credentials are stored
export async function getDriveLink(deps: DriveLinkDeps, ctx: RequestContext): Promise<LayerResponse<{ linked: boolean }>> {
  return ok({ linked: parseDriveCredentials(await deps.read(userDriveParam(deps.stage, ctx.ownerId))) !== undefined });
}
