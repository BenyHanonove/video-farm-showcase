// External schema validation library
import { z } from "zod";

// Shared response helpers and the reply contract
import { err, logger, ok, type DriveTokenContract, type LayerResponse, type RequestContext, type Stage } from "@vf/shared";

// Runtime secret reader, Drive parameter name and credentials
import { isSafeUserId, parseDriveCredentials, userDriveParam, type DriveCredentials, type SecureReader } from "@vf/runtime";

// Google token address
import { TOKEN_URL } from "@vf/account/infrastructure/drive/googleConsent.ops";

const REQUEST_TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_000;
const DRIVE_LINK_EXPIRED = "Google Drive link expired. Connect it again in the dashboard Settings.";

const TokenReplySchema = z.object({ access_token: z.string().min(1), expires_in: z.number().int().positive() });
const TokenErrorSchema = z.object({ error: z.string() });

export interface DriveTokenDeps {
  // Uncached, so a link that was just replaced or removed counts at once
  read: SecureReader;
  stage: Stage;
  fetch: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
}

// One request; undefined after a temporary failure or without an answer
async function requestToken(deps: DriveTokenDeps, credentials: DriveCredentials): Promise<Response | undefined> {
  try {
    const res = await deps.fetch(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "refresh_token",
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        refresh_token: credentials.refreshToken,
      }),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    return res.status === 429 || res.status >= 500 ? undefined : res;
  } catch {
    return undefined;
  }
}

// Swap the refresh token for an access token; errors carry no reply body and no cause, which can hold secrets
async function refreshAccessToken(deps: DriveTokenDeps, credentials: DriveCredentials): Promise<LayerResponse<DriveTokenContract>> {
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    if (attempt > 1) await sleep(RETRY_DELAY_MS * 2 ** (attempt - 2));
    // Counted from before the request, so the token never outlives its stated expiry
    const requestedAt = now();
    const res = await requestToken(deps, credentials);
    if (!res) continue;

    const body = await res.json().catch(() => null);
    if (!res.ok) {
      const failure = TokenErrorSchema.safeParse(body);
      if (failure.success && failure.data.error === "invalid_grant") return err("Upstream", DRIVE_LINK_EXPIRED);
      return err("Upstream", `Google refused the Drive credentials (${res.status})`);
    }
    const reply = TokenReplySchema.safeParse(body);
    if (!reply.success) return err("Upstream", "Google sent an unexpected reply");
    return ok({ connected: true, accessToken: reply.data.access_token, expiresAt: requestedAt + reply.data.expires_in * 1000 });
  }
  return err("Upstream", "Google is not answering, try again later");
}

// A short-lived Drive access token for the owner, or not connected; the stored credentials never leave this service
export async function getDriveAccessToken(deps: DriveTokenDeps, ctx: RequestContext): Promise<LayerResponse<DriveTokenContract>> {
  if (!isSafeUserId(ctx.ownerId)) return err("Validation", "Invalid owner id");
  let raw: string | undefined;
  try {
    raw = await deps.read(userDriveParam(deps.stage, ctx.ownerId));
  } catch (error) {
    // The name only, because a message could quote the value
    const reason = error instanceof Error ? error.name : "unknown error";
    logger.error(new Error(`Reading the Drive link failed: ${reason}`), { requestId: ctx.requestId });
    return err("Upstream", "Could not read the Google Drive link");
  }
  const credentials = parseDriveCredentials(raw);
  if (!credentials) return ok({ connected: false });
  return refreshAccessToken(deps, credentials);
}
