// Node hashing and randomness for PKCE
import { createHash, randomBytes } from "node:crypto";

// External schema validation library
import { z } from "zod";

// Shared response helpers
import { err, logger, ok, type LayerResponse } from "@vf/shared";

const CONSENT_URL = "https://accounts.google.com/o/oauth2/v2/auth";
export const TOKEN_URL = "https://oauth2.googleapis.com/token";
const REVOKE_URL = "https://oauth2.googleapis.com/revoke";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

// Both fit in the 28 seconds an API call has
const EXCHANGE_TIMEOUT_MS = 15_000;
const REVOKE_TIMEOUT_MS = 5_000;

const TokenReplySchema = z.object({ refresh_token: z.string().min(1), scope: z.string().optional() });

// One-time verifier and its S256 challenge
export function createPkce(): { verifier: string; challenge: string } {
  const verifier = randomBytes(32).toString("base64url");
  return { verifier, challenge: createHash("sha256").update(verifier).digest("base64url") };
}

// Consent page asking for a refresh token
export function buildConsentUrl(input: { clientId: string; redirectUri: string; state: string; codeChallenge: string }): string {
  const params = new URLSearchParams({
    client_id: input.clientId,
    redirect_uri: input.redirectUri,
    response_type: "code",
    scope: DRIVE_SCOPE,
    access_type: "offline",
    prompt: "consent",
    state: input.state,
    code_challenge: input.codeChallenge,
    code_challenge_method: "S256",
  });
  return `${CONSENT_URL}?${params}`;
}

// Swap the code for a refresh token; errors carry no reply body and no cause, which can hold secrets
export async function exchangeConsentCode(
  fetchFn: typeof fetch,
  input: { clientId: string; clientSecret: string; code: string; codeVerifier: string; redirectUri: string },
): Promise<LayerResponse<string>> {
  let res: Response;
  try {
    res = await fetchFn(TOKEN_URL, {
      method: "POST",
      body: new URLSearchParams({
        grant_type: "authorization_code",
        client_id: input.clientId,
        client_secret: input.clientSecret,
        code: input.code,
        code_verifier: input.codeVerifier,
        redirect_uri: input.redirectUri,
      }),
      signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
    });
  } catch {
    return err("Upstream", "Google did not answer. Connect again.");
  }
  if (res.status >= 500) return err("Upstream", `Google could not finish the link (${res.status}). Connect again.`);
  if (!res.ok) return err("Validation", `Google refused the link (${res.status}). Check the client id and secret, then connect again.`);
  const reply = TokenReplySchema.safeParse(await res.json().catch(() => null));
  if (!reply.success) return err("Upstream", "Google did not return a refresh token. Connect again.");
  if (reply.data.scope !== undefined && !reply.data.scope.split(" ").includes(DRIVE_SCOPE)) {
    return err("Validation", "Access to Google Drive was not granted. Connect again and allow it.");
  }
  return ok(reply.data.refresh_token);
}

// Ask Google to forget the grant; the link is removed here whatever Google answers
export async function revokeGrant(fetchFn: typeof fetch, refreshToken: string): Promise<void> {
  try {
    const res = await fetchFn(REVOKE_URL, {
      method: "POST",
      body: new URLSearchParams({ token: refreshToken }),
      signal: AbortSignal.timeout(REVOKE_TIMEOUT_MS),
    });
    if (!res.ok) logger.warn("Google did not revoke the Drive grant", { status: res.status });
  } catch (error) {
    // The name only, because the message can quote the request
    logger.warn("Google did not revoke the Drive grant", { reason: error instanceof Error ? error.name : "unknown error" });
  }
}
