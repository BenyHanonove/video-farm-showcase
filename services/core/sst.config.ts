/// <reference path="./.sst/platform/config.d.ts" />

// Core shared infrastructure SST app (Cognito, shared HTTP API, S3, EventBridge, Budget, SSM defaults)
export default $config({
  app(input) {
    return {
      name: "vf-core",
      removal: input?.stage === "live" ? "retain" : "remove",
      protect: input?.stage === "live",
      home: "aws",
      providers: {
        aws: {
          region: "eu-west-1",
          ...(process.env.CI ? {} : process.env.AWS_PROFILE ? { profile: process.env.AWS_PROFILE } : {}),
        },
      },
    };
  },
  async run() {
    // Reject unknown stages before touching AWS resources
    if ($app.stage !== "live" && $app.stage !== "dev") {
      throw new Error(`Only "dev" or "live", got "${$app.stage}".`);
    }

    const stage = $app.stage;
    const isLive = stage === "live";

    // Dynamic imports required by SST config loader
    const aws = await import("@pulumi/aws");
    const { createAlarmsInfrastructure } = await import("@vf/core/infra/alarms.infrastructure");
    const { createSharedApi } = await import("@vf/core/infra/api.infrastructure");
    const { createAuthInfrastructure } = await import("@vf/core/infra/auth.infrastructure");
    const { createBudgetInfrastructure } = await import("@vf/core/infra/budget.infrastructure");
    const { createDefaultsInfrastructure } = await import("@vf/core/infra/defaults.infrastructure");
    const { createEventsInfrastructure } = await import("@vf/core/infra/events.infrastructure");
    const { createStorageInfrastructure } = await import("@vf/core/infra/storage.infrastructure");
    const identity = await aws.getCallerIdentity({});
    const accountId = identity.accountId;

    // Apply standard Node 24, arm64, log retention, naming, and the core permissions boundary to all Lambdas
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const kebab = name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
      args.name ??= isLive ? `vf-core-${kebab}` : `vf-dev-core-${kebab}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-boundary-core`;
        },
      };
    });

    // Provision core resource groups
    const auth = createAuthInfrastructure(stage, isLive, accountId);
    const { api } = createSharedApi(stage, auth.userPool.id, auth.userPoolClient.id);
    const storage = createStorageInfrastructure(stage, isLive, accountId);
    const events = createEventsInfrastructure(stage);
    const alarms = createAlarmsInfrastructure(stage, accountId);
    const budget = createBudgetInfrastructure(stage, isLive, accountId);
    createDefaultsInfrastructure(stage);

    return {
      userPoolId: auth.userPool.id,
      clientId: auth.userPoolClient.id,
      apiUrl: api.apiEndpoint,
      assetsBucket: storage.bucket.bucket,
      eventBusName: events.bus.name,
      budgetAlertTopicArn: budget.alertTopic.arn,
      alertsTopicArn: alarms.alertsTopic.arn,
    };
  },
});
