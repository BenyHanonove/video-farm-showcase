// External AWS Lambda event types
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";

// Normalized caller identity extracted from JWT authorizer claims
export interface AuthClaims {
  ownerId: string;
  email?: string;
  groups: string[];
}

// Parse Cognito group claims from array or serialized string forms
function parseGroups(raw: string | number | boolean | string[] | undefined): string[] {
  if (Array.isArray(raw)) {
    return raw.filter((item): item is string => typeof item === "string");
  }
  if (typeof raw !== "string") return [];
  const trimmed = raw.trim();
  if (trimmed.length === 0) return [];
  // Cognito HTTP API JWT claims sometimes serialize bracketed group strings
  if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
    return trimmed
      .slice(1, -1)
      .split(",")
      .map((s) => s.trim().replace(/^["']|["']$/g, ""))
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

  return {
    ownerId: claims.sub,
    email: typeof claims.email === "string" ? claims.email : undefined,
    groups: parseGroups(claims["cognito:groups"]),
  };
}
