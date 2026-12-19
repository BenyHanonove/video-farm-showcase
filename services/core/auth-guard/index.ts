import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import type { PreAuthenticationTriggerEvent, PreSignUpTriggerEvent } from "aws-lambda";

type AuthGuardEvent = PreSignUpTriggerEvent | PreAuthenticationTriggerEvent;

const ssm = new SSMClient({});

async function fetchAllowedEmailsFromSsm(): Promise<string[]> {
  const paramName = process.env.ALLOWED_EMAILS_PARAM;
  if (!paramName) return [];
  const res = await ssm.send(new GetParameterCommand({ Name: paramName }));
  const raw = res.Parameter?.Value ?? "";
  return raw
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((s) => s.length > 0);
}

export async function handleAuthGuard(
  event: AuthGuardEvent,
  getAllowedEmails: () => Promise<string[]> = fetchAllowedEmailsFromSsm,
): Promise<AuthGuardEvent> {
  if (event.triggerSource === "PreSignUp_AdminCreateUser") {
    return event;
  }

  if (event.triggerSource.startsWith("PreSignUp_")) {
    throw new Error("Sign-up is disabled");
  }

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

export async function handler(event: AuthGuardEvent): Promise<AuthGuardEvent> {
  return handleAuthGuard(event);
}
