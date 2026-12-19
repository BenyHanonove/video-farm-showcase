// Node built-in test runner and assertions
import { describe, it } from "node:test";
import assert from "node:assert/strict";

// External AWS Lambda trigger event types
import type { PreAuthenticationTriggerEvent, PreSignUpTriggerEvent } from "aws-lambda";

// Subject under test
import { handleAuthGuard } from "@vf/core/auth-guard/index";

// Build a mock Cognito PreSignUp trigger event
function makePreSignUpEvent(email: string): PreSignUpTriggerEvent {
  return {
    version: "1",
    region: "eu-west-1",
    userPoolId: "eu-west-1_test",
    userName: email,
    callerContext: { awsSdkVersion: "3", clientId: "client-1" },
    triggerSource: "PreSignUp_SignUp",
    request: { userAttributes: { email } },
    response: {
      autoConfirmUser: false,
      autoVerifyEmail: false,
      autoVerifyPhone: false,
    },
  };
}

// Build a mock Cognito PreAuthentication trigger event
function makePreAuthEvent(email: string): PreAuthenticationTriggerEvent {
  return {
    version: "1",
    region: "eu-west-1",
    userPoolId: "eu-west-1_test",
    userName: email,
    callerContext: { awsSdkVersion: "3", clientId: "client-1" },
    triggerSource: "PreAuthentication_Authentication",
    request: { userAttributes: { email } },
    response: {},
  };
}

describe("auth-guard", () => {
  it("always rejects preSignUp self-signup", async () => {
    await assert.rejects(
      () => handleAuthGuard(makePreSignUpEvent("owner@example.com"), async () => ["owner@example.com"]),
      /Sign-up is disabled/,
    );
  });

  it("allows PreSignUp_AdminCreateUser", async () => {
    const event: PreSignUpTriggerEvent = {
      ...makePreSignUpEvent("owner@example.com"),
      triggerSource: "PreSignUp_AdminCreateUser",
    };
    const result = await handleAuthGuard(event, async () => []);
    assert.equal(result, event);
  });

  it("rejects preAuthentication when email is not in allowed list", async () => {
    await assert.rejects(
      () => handleAuthGuard(makePreAuthEvent("intruder@example.com"), async () => ["owner@example.com"]),
      /not allowed/i,
    );
  });

  it("rejects preAuthentication when allowed list is empty", async () => {
    await assert.rejects(
      () => handleAuthGuard(makePreAuthEvent("owner@example.com"), async () => []),
      /not allowed/i,
    );
  });

  it("allows preAuthentication when email matches allowed list (case-insensitive)", async () => {
    const event = makePreAuthEvent("Owner@Example.com");
    const result = await handleAuthGuard(event, async () => [" owner@example.com ", "e2e@example.com"]);
    assert.equal(result, event);
  });
});
