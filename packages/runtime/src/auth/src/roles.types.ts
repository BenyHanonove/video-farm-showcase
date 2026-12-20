// Supported Cognito authorization roles (expand here as new roles are added)
export const UserRole = {
  Admin: "ADMIN",
} as const;

export type UserRole = (typeof UserRole)[keyof typeof UserRole];

// Typed list of allowed roles for guards and HTTP routers
export type RoleList = readonly UserRole[];
