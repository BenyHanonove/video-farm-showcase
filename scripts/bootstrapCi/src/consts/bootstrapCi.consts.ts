// Shared env keys
import { EnvKey } from "@vf/shared";

// CloudFormation bootstrap stack constants
export const STACK_NAME = "vf-ci-bootstrap";
export const BOUNDARIES_STACK_NAME = "vf-ci-boundaries";
export const REGION = process.env[EnvKey.AwsRegion] || "eu-west-1";
export const OIDC_URL = "https://token.actions.githubusercontent.com";
export const OIDC_THUMBPRINT = "6938fd4d98bab03faadb97b34396831e3780aea1";
export const MAX_WAIT_TIME_SECONDS = 300;
