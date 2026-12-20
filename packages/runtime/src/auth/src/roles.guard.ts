// External AWS Lambda types and HTTP status codes
import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { StatusCodes } from "http-status-codes";

// Internal runtime auth and response helpers
import { parseClaims, type AuthClaims } from "@vf/runtime/auth/src/claims.auth";
import type { RoleList } from "@vf/runtime/auth/src/roles.types";
import { toHttpResponse } from "@vf/runtime/http/index";

// Discriminated result returned by the role guard
export type GuardResult =
  | { ok: true; claims: AuthClaims }
  | { ok: false; response: APIGatewayProxyStructuredResultV2 };

// Enforce authenticated JWT claims and required Cognito groups
export function RolesGuard(allowedRoles: RoleList) {
  return (event: APIGatewayProxyEventV2WithJWTAuthorizer): GuardResult => {
    const claims = parseClaims(event);
    if (!claims) {
      return {
        ok: false,
        response: toHttpResponse(StatusCodes.UNAUTHORIZED, "Unauthorized", null),
      };
    }

    const hasRole = allowedRoles.some((role) => claims.groups.includes(role));
    if (!hasRole) {
      return {
        ok: false,
        response: toHttpResponse(StatusCodes.FORBIDDEN, "Forbidden", null),
      };
    }

    return { ok: true, claims };
  };
}
