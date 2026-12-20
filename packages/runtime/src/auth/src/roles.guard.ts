// External AWS Lambda types and HTTP status codes
import type { APIGatewayProxyEventV2WithJWTAuthorizer } from "aws-lambda";
import { StatusCodes } from "http-status-codes";

// Internal runtime auth and response helpers
import { parseClaims } from "@vf/runtime/auth/src/claims.auth";
import type { GuardResult, RoleList } from "@vf/runtime/auth/src/types/auth.types";
import { toHttpResponse } from "@vf/runtime/http/index";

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
