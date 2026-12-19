import * as aws from "@pulumi/aws";
import type { Stage } from "@vf/shared";

export function createAuthInfrastructure(stage: Stage, isLive: boolean, accountId: string) {
  const allowedEmailsParamName = `/vf/${stage}/auth/allowed-emails`;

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
        resources: [`arn:aws:ssm:eu-west-1:${accountId}:parameter${allowedEmailsParamName}`],
      },
    ],
  });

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
    mfaConfiguration: isLive ? "OPTIONAL" : "OFF",
    ...(isLive ? { softwareTokenMfaConfiguration: { enabled: true } } : {}),
    lambdaConfig: {
      preSignUp: authGuard.arn,
      preAuthentication: authGuard.arn,
    },
  });

  new aws.lambda.Permission("CognitoInvokeAuthGuard", {
    action: "lambda:InvokeFunction",
    function: authGuard.name,
    principal: "cognito-idp.amazonaws.com",
    sourceArn: userPool.arn,
  });

  new aws.cognito.UserGroup("AdminGroup", {
    name: "ADMIN",
    userPoolId: userPool.id,
    description: "The single owner of Video Farm",
  });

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
