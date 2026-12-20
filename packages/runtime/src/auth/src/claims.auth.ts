// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Internal auth types
import type { AuthClaims } from "@vf/runtime/auth/src/types/auth.types";

// Parse Cognito group claims from array or serialized string forms
function parseGroups(raw: string | number | boolean | string[] | undefined): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === "string");
  }
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (trimmed.length === 0) return [];
  // Cognito HTTP API JWT claims sometimes serialize bracketed group strings (space- or comma-separated)
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed
      .slice(1, -1)
      .split(/[\s,]+/)
      .map((s) => s.replace(/^["']+|["']+$/g, "").trim())
      .filter((s) => s.length > 0);
  }
  return trimmed.split(",").map((s) => s.trim()).filter((s) => s.length > 0);
}

// Extract ownerId, email, and groups from API Gateway HTTP API v2 JWT event
export function parseClaims(
  event: APIGatewayProxyEventV2WithJWTAuthorizer,
): AuthClaims | null {
  const claims = event.requestContext?.authorizer?.jwt?.claims;
  if (!claims || typeof claims.sub !== "string" || claims.sub.length === 0) {
    return null;
  }

  // Reject non-access tokens (e.g. Cognito ID tokens) when token_use is present
  if (typeof claims.token_use === "string" && claims.token_use !== "access") {
    return null;
  }

  return {
    ownerId: claims.sub,
    email: typeof claims.email === "string" ? claims.email : undefined,
    groups: parseGroups(claims["cognito:groups"]),
  };
}
