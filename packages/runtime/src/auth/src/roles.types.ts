// Supported Cognito authorization roles (expand here as new roles are added)
export enum UserRole {
  Admin = "ADMIN",
}

// Typed list of allowed roles for guards and HTTP routers
export type RoleList = readonly UserRole[];
