/// <reference path="./.sst/platform/config.d.ts" />

// Account microservice SST app (own OpenRouter keys and Google Drive link)
export default $config({
  app(input) {
    return {
      name: "vf-account",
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
    const { createAccountTables } = await import("@vf/account/infra/tables.infrastructure");
    const { createAccountAlarms, createAccountLayers } = await import("@vf/account/infra/layers.infrastructure");
    const { createAccountInternal } = await import("@vf/account/infra/internal.infrastructure");
    const { createAccountApi } = await import("@vf/account/infra/api.infrastructure");
    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and the account permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const fn = name.replace(/^Account/, "").toLowerCase();
      args.name ??= isLive ? `vf-account-${fn}` : `vf-dev-account-${fn}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-boundary-account`;
        },
      };
    });

    // Discover core's shared API and alerts topic exclusively through SSM
    const param = async (name: string) => (await aws.ssm.getParameter({ name: `/vf/${stage}/${name}` })).value;
    const shared = {
      apiId: await param("api/id"),
      authorizerId: await param("api/authorizer-id"),
      executionArn: await param("api/execution-arn"),
    };
    const alertsTopicArn = await param("alerts/topic-arn");

    const { settingsTable } = createAccountTables(stage);
    const { infraFn, appFn, apiFn } = createAccountLayers(stage, accountId, settingsTable);
    const { openRouterKeyFn, driveTokenFn } = createAccountInternal(stage, accountId);
    createAccountApi(stage, apiFn, shared);
    createAccountAlarms(
      stage,
      { Infrastructure: infraFn, Application: appFn, Api: apiFn, OpenRouterKey: openRouterKeyFn, DriveToken: driveTokenFn },
      alertsTopicArn,
    );

    return { settingsTableName: settingsTable.name };
  },
});
