// Node hashing and randomness for PKCE
import { createHash, randomBytes } from "node:crypto";

// External schema validation library
import { z } from "zod";

// The secret format the archive operation reads
import { DriveCredentialsSchema, type DriveCredentials } from "@vf/production/infrastructure/drive/driveClient.ops";

const CONSENT_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const DRIVE_SCOPE = "https://www.googleapis.com/auth/drive.file";

const TokenReplySchema = z.object({ refresh_token: z.string().min(1) });

// What the browser brought back to the loopback listener
export type ConsentCallback = { kind: "code"; code: string } | { kind: "denied"; reason: string } | { kind: "ignore" };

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

// Anything without the expected state is ignored, so a forged request cannot end the flow
export function parseConsentCallback(requestUrl: string, expectedState: string): ConsentCallback {
  // A target like "//" is not a URL; any local process can send one
  if (!URL.canParse(requestUrl, "http://127.0.0.1")) return { kind: "ignore" };
  const params = new URL(requestUrl, "http://127.0.0.1").searchParams;
  if (params.get("state") !== expectedState) return { kind: "ignore" };
  const reason = params.get("error");
  if (reason) return { kind: "denied", reason };
  const code = params.get("code");
  return code ? { kind: "code", code } : { kind: "ignore" };
}

// Swap the code for a refresh token; errors carry no reply body, which can hold secrets
export async function exchangeConsentCode(
  fetchFn: typeof fetch,
  input: { clientId: string; clientSecret: string; code: string; codeVerifier: string; redirectUri: string },
): Promise<string> {
  const res = await fetchFn(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: input.clientId,
      client_secret: input.clientSecret,
      code: input.code,
      code_verifier: input.codeVerifier,
      redirect_uri: input.redirectUri,
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`Google refused the code exchange (${res.status}). Check the client id and secret.`);
  const reply = TokenReplySchema.safeParse(await res.json().catch(() => null));
  if (!reply.success) throw new Error("Google did not return a refresh token; run linkDrive again.");
  return reply.data.refresh_token;
}

// The JSON stored in Secrets Manager
export function buildDriveSecret(credentials: DriveCredentials): string {
  return JSON.stringify(DriveCredentialsSchema.parse(credentials));
}
