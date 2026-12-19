import type { APIGatewayProxyEventV2WithJWTAuthorizer, APIGatewayProxyStructuredResultV2 } from "aws-lambda";
import { StatusCodes } from "http-status-codes";
import { parseClaims, type AuthClaims } from "./claims.js";
import { toHttpResponse } from "./http-response.js";

export type GuardResult =
  | { ok: true; claims: AuthClaims }
  | { ok: false; response: APIGatewayProxyStructuredResultV2 };

export function RolesGuard(allowedRoles: readonly string[]) {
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
