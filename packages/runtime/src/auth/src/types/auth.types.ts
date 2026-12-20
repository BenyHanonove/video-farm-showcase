// External AWS Lambda types
import type { APIGatewayProxyStructuredResultV2 } from "aws-lambda";

// Internal role constants
import type { UserRole as UserRoleConst } from "@vf/runtime/auth/src/consts/roles.consts";

// Derived union type of valid authorization roles
export type UserRole = (typeof UserRoleConst)[keyof typeof UserRoleConst];

// Typed list of allowed roles for guards and HTTP routers
export type RoleList = readonly UserRole[];

// Normalized caller identity extracted from JWT authorizer claims
export interface AuthClaims {
  ownerId: string;
  email?: string;
  groups: string[];
}

// Discriminated result returned by the role guard
export type GuardResult =
  | { ok: true; claims: AuthClaims }
  | { ok: false; response: APIGatewayProxyStructuredResultV2 };
