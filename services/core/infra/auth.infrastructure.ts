// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type and SSM ARN builder
import { buildSsmParameterArn, type Stage } from "@vf/shared";

// Provision single-user Cognito pool, ADMIN group, client, auth-guard trigger, and SSM params
export function createAuthInfrastructure(stage: Stage, isLive: boolean, accountId: string) {
  const allowedEmailsParamName = `/vf/${stage}/auth/allowed-emails`;
  const region = aws.getRegionOutput().region;
  const allowedEmailsParamArn = region.apply((r) =>
    buildSsmParameterArn(r, accountId, allowedEmailsParamName),
  );

  // Trigger Lambda enforcing no self-signup and allowed-email sign-in
  const authGuard = new sst.aws.Function("AuthGuard", {
    handler: "auth-guard/index.handler",
    timeout: "10 seconds",
    memory: "256 MB",
    environment: {
      ALLOWED_EMAILS_PARAM: allowedEmailsParamName,
    },
    permissions: [
      {
        actions: ["ssm:GetParameter"],
        resources: [allowedEmailsParamArn],
      },
    ],
  });

  // Single-user Cognito pool (MFA optional TOTP on live, off on dev)
  const userPool = new aws.cognito.UserPool("Users", {
    name: isLive ? "vf-users" : "vf-dev-users",
    usernameAttributes: ["email"],
    autoVerifiedAttributes: ["email"],
    adminCreateUserConfig: { allowAdminCreateUserOnly: true },
    passwordPolicy: {
      minimumLength: 12,
      requireLowercase: true,
      requireUppercase: true,
      requireNumbers: true,
      requireSymbols: false,
    },
    deletionProtection: isLive ? "ACTIVE" : "INACTIVE",
    accountRecoverySetting: {
      recoveryMechanisms: [{ name: "admin_only", priority: 1 }],
    },
    mfaConfiguration: isLive ? "OPTIONAL" : "OFF",
    ...(isLive ? { softwareTokenMfaConfiguration: { enabled: true } } : {}),
    lambdaConfig: {
      preSignUp: authGuard.arn,
      preAuthentication: authGuard.arn,
    },
    tags: {
      "vf:stage": stage,
      "vf:app": "video-farm",
    },
  });

  // Allow Cognito to invoke auth-guard trigger Lambda
  new aws.lambda.Permission("CognitoInvokeAuthGuard", {
    action: "lambda:InvokeFunction",
    function: authGuard.name,
    principal: "cognito-idp.amazonaws.com",
    sourceArn: userPool.arn,
  });

  // Only the ADMIN group exists in this single-user system
  new aws.cognito.UserGroup("AdminGroup", {
    name: "ADMIN",
    userPoolId: userPool.id,
    description: "The single owner of Video Farm",
  });

  // Public app client used by CLI and automated dev lifecycles
  const userPoolClient = new aws.cognito.UserPoolClient("WebClient", {
    name: isLive ? "vf-web" : "vf-dev-web",
    userPoolId: userPool.id,
    generateSecret: false,
    explicitAuthFlows: ["ALLOW_USER_PASSWORD_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"],
    preventUserExistenceErrors: "ENABLED",
    accessTokenValidity: 60,
    idTokenValidity: 60,
    refreshTokenValidity: 30,
    tokenValidityUnits: {
      accessToken: "minutes",
      idToken: "minutes",
      refreshToken: "days",
    },
  });

  // Publish pool identifiers to SSM for downstream services
  new aws.ssm.Parameter("SsmUserPoolId", {
    name: `/vf/${stage}/cognito/user-pool-id`,
    type: "String",
    value: userPool.id,
    overwrite: true,
  });

  new aws.ssm.Parameter("SsmClientId", {
    name: `/vf/${stage}/cognito/client-id`,
    type: "String",
    value: userPoolClient.id,
    overwrite: true,
  });

  // Owner updates this parameter manually; ignoreChanges prevents redeploys from wiping it
  new aws.ssm.Parameter(
    "SsmAllowedEmails",
    {
      name: allowedEmailsParamName,
      type: "String",
      value: "unconfigured@example.com",
      overwrite: true,
    },
    { ignoreChanges: ["value"] },
  );

  return { userPool, userPoolClient, authGuard };
}
