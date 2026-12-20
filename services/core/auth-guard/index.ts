// External AWS SSM SDK and Lambda trigger event types
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import type { PreAuthenticationTriggerEvent, PreSignUpTriggerEvent } from "aws-lambda";

// Shared canonical env keys
import { EnvKey } from "@vf/shared";

type AuthGuardEvent = PreSignUpTriggerEvent | PreAuthenticationTriggerEvent;

// Shared SSM client reused across warm invocations
const ssm = new SSMClient({});

// Read comma-separated allowed emails from SSM Parameter Store
async function fetchAllowedEmailsFromSsm(): Promise<string[]> {
  const paramName = process.env[EnvKey.AllowedEmailsParam];
  if (!paramName) return [];
  const res = await ssm.send(new GetParameterCommand({ Name: paramName }));
  const raw = res.Parameter?.Value ?? "";
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

// Enforce single-user auth rules for Cognito PreSignUp and PreAuthentication triggers
export async function handleAuthGuard(
  event: AuthGuardEvent,
  getAllowedEmails: () => Promise<string[]> = fetchAllowedEmailsFromSsm,
): Promise<AuthGuardEvent> {
  // Allow admin-created accounts from scripts/createAdmin.script.ts
  if (event.triggerSource === "PreSignUp_AdminCreateUser") {
    return event;
  }

  // Block all self-signup flows
  if (event.triggerSource.startsWith("PreSignUp_")) {
    throw new Error("Sign-up is disabled");
  }

  // Allow sign-in only for emails listed in SSM allowed-emails
  if (event.triggerSource.startsWith("PreAuthentication_")) {
    const email = (event.request.userAttributes.email ?? "").trim().toLowerCase();
    const allowed = (await getAllowedEmails()).map((e) => e.trim().toLowerCase());
    if (!email || !allowed.includes(email)) {
      throw new Error("Email is not allowed to authenticate");
    }
    return event;
  }

  throw new Error(`Unsupported triggerSource: ${event.triggerSource}`);
}

// AWS Lambda entry point
export async function handler(event: AuthGuardEvent): Promise<AuthGuardEvent> {
  return handleAuthGuard(event);
}
