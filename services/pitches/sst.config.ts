/// <reference path="./.sst/platform/config.d.ts" />

// Pitches microservice SST app (generation, dedupe, revise, approve/reject/batch)
export default $config({
  app(input) {
    return {
      name: "vf-pitches",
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
    const { createPitchesTables } = await import("@vf/pitches/infra/tables.infrastructure");
    const { createPitchesBucket } = await import("@vf/pitches/infra/storage.infrastructure");
    const { createPitchesAlarms, createPitchesLayers } = await import("@vf/pitches/infra/layers.infrastructure");
    const { createPitchesInternal } = await import("@vf/pitches/infra/internal.infrastructure");
    const { createPitchesApi, createPitchesJobs } = await import("@vf/pitches/infra/api.infrastructure");
    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and the pitches permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const layer = name.replace(/^Pitches/, "").toLowerCase();
      args.name ??= isLive ? `vf-pitches-${layer}` : `vf-dev-pitches-${layer}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-boundary-pitches`;
        },
      };
    });

    // Discover core's shared API, event bus and alerts topic exclusively through SSM
    const param = async (name: string) => (await aws.ssm.getParameter({ name: `/vf/${stage}/${name}` })).value;
    const shared = {
      apiId: await param("api/id"),
      authorizerId: await param("api/authorizer-id"),
      executionArn: await param("api/execution-arn"),
    };
    const eventBusName = await param("events/bus-name");
    const eventBusArn = await param("events/bus-arn");
    const alertsTopicArn = await param("alerts/topic-arn");

    const tables = createPitchesTables(stage);
    const { bucket } = createPitchesBucket(stage, accountId);
    const { domainFn, infraFn, appFn, apiFn } = createPitchesLayers(
      stage,
      accountId,
      tables,
      bucket,
      eventBusName,
      eventBusArn,
    );
    const { internalFn } = createPitchesInternal(stage, tables.pitch, bucket);
    createPitchesApi(stage, apiFn, shared);
    createPitchesJobs(stage, apiFn, eventBusName);
    createPitchesAlarms(
      stage,
      { Domain: domainFn, Infrastructure: infraFn, Application: appFn, Api: apiFn, Internal: internalFn },
      alertsTopicArn,
    );

    return { pitchTableName: tables.pitch.name };
  },
});
