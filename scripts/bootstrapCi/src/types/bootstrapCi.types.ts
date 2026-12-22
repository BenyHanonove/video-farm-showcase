// Shared JSON object type
import type { JsonObject } from "@vf/shared/json/index";

// Input parameters for generating the CI bootstrap CloudFormation template
export interface BootstrapTemplateInput {
  repo: string;
  accountId: string;
  createOidcProvider: boolean;
  ownerId?: string;
  repoId?: string;
}

// Minimal CloudFormation template shape
export interface CloudFormationTemplate {
  AWSTemplateFormatVersion: string;
  Description: string;
  Resources: Record<string, JsonObject>;
  Outputs: Record<string, JsonObject>;
}
