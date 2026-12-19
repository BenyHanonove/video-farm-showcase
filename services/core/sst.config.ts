/// <reference path="./.sst/platform/config.d.ts" />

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
          ...(process.env.CI ? {} : { profile: "benjamin" }),
        },
      },
    };
  },
  async run() {
    if ($app.stage !== "live" && $app.stage !== "dev") {
      throw new Error(`Only "dev" or "live", got "${$app.stage}".`);
    }

    const stage = $app.stage;
    const isLive = stage === "live";

    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: unknown, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const kebab = name.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase();
      args.name ??= isLive ? `vf-core-${kebab}` : `vf-dev-core-${kebab}`;
    });

    const aws = await import("@pulumi/aws");
    const { createAuthInfrastructure } = await import("./infra/auth.infrastructure.js");
    const { createBudgetInfrastructure } = await import("./infra/budget.infrastructure.js");
    const { createDefaultsInfrastructure } = await import("./infra/defaults.infrastructure.js");
    const { createEventsInfrastructure } = await import("./infra/events.infrastructure.js");
    const { createStorageInfrastructure } = await import("./infra/storage.infrastructure.js");
    const identity = await aws.getCallerIdentity({});
    const accountId = identity.accountId;

    const auth = createAuthInfrastructure(stage, isLive, accountId);
    const storage = createStorageInfrastructure(stage, isLive, accountId);
    const events = createEventsInfrastructure(stage);
    const budget = createBudgetInfrastructure(stage, isLive);
    createDefaultsInfrastructure(stage);

    return {
      userPoolId: auth.userPool.id,
      clientId: auth.userPoolClient.id,
      assetsBucket: storage.bucket.bucket,
      eventBusName: events.bus.name,
      budgetAlertTopicArn: budget.alertTopic.arn,
    };
  },
});
