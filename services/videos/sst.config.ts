/// <reference path="./.sst/platform/config.d.ts" />

// Videos microservice SST app (build workflow; rendering lives in services/render)
export default $config({
  app(input) {
    return {
      name: "vf-videos",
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
    if ($app.stage !== "live" && $app.stage !== "dev") {
      throw new Error(`Only "dev" or "live", got "${$app.stage}".`);
    }

    const stage = $app.stage;
    const isLive = stage === "live";

    const aws = await import("@pulumi/aws");
    const { buildLambdaFunctionArn, buildStateMachineArn } = await import("@vf/shared");
    const { serviceFunctionName } = await import("@vf/runtime");
    const { createServiceAssetsBucket } = await import("@vf/runtime/infra/index");
    const { createVideosTables } = await import("@vf/videos/infra/tables.infrastructure");
    const { createOpsLambdaAlarm, createVideosLayers } = await import("@vf/videos/infra/layers.infrastructure");
    const { createBuildWorkflow } = await import("@vf/videos/infra/workflow.infrastructure");
    const { createVideosApi } = await import("@vf/videos/infra/api.infrastructure");

    const accountId = (await aws.getCallerIdentity({})).accountId;

    // Apply standard Node 24, arm64, log retention, naming, and service permissions boundary
    $transform(sst.aws.Function, (args: sst.aws.FunctionArgs, _opts: object, name: string) => {
      args.runtime ??= "nodejs24.x";
      args.architecture ??= "arm64";
      args.logging = {
        retention: isLive ? "1 month" : "1 week",
      };
      const layer = name.replace(/^Videos/, "").toLowerCase();
      args.name ??= isLive ? `vf-videos-${layer}` : `vf-dev-videos-${layer}`;
      args.transform = {
        ...args.transform,
        role: (role) => {
          role.permissionsBoundary = `arn:aws:iam::${accountId}:policy/vf-boundary-videos`;
        },
      };
    });
    const region = (await aws.getRegion({})).region;
    const param = async (name: string) => (await aws.ssm.getParameter({ name })).value;

    const apiId = await param(`/vf/${stage}/api/id`);
    const authorizerId = await param(`/vf/${stage}/api/authorizer-id`);
    const executionArn = await param(`/vf/${stage}/api/execution-arn`);
    const eventBusName = await param(`/vf/${stage}/events/bus-name`);
    const eventBusArn = await param(`/vf/${stage}/events/bus-arn`);
    const alertsTopicArn = await param(`/vf/${stage}/alerts/topic-arn`);

    // Own assets bucket: work/ expires (14 days live, 3 days dev), videos/ is kept
    const { bucket: assetsBucketResource } = createServiceAssetsBucket(stage, isLive, accountId, "videos", [
      {
        id: "expire-work",
        status: "Enabled",
        filter: { prefix: "work/" },
        expiration: { days: isLive ? 14 : 3 },
        noncurrentVersionExpiration: { noncurrentDays: isLive ? 14 : 3 },
        abortIncompleteMultipartUpload: { daysAfterInitiation: 2 },
      },
    ]);
    const assetsBucket = `vf-${stage}-videos-assets-${accountId}`;

    const { videoTable, videoChatTable } = createVideosTables(stage, isLive);
    const stateMachineArn = buildStateMachineArn(
      region,
      accountId,
      isLive ? "vf-build-video" : "vf-dev-build-video",
    );
    const renderRequestArn = buildLambdaFunctionArn(
      region,
      accountId,
      serviceFunctionName(stage, "render", "request"),
    );

    const { apiFn } = createVideosLayers(
      stage,
      accountId,
      videoTable,
      videoChatTable,
      {
        assetsBucket,
        eventBusName,
        eventBusArn,
        stateMachineArn,
      },
      alertsTopicArn,
    );

    const reconcilerFn = new sst.aws.Function("BuildReconciler", {
      handler: "infrastructure/jobs/reconciler.job.handler",
      timeout: "60 seconds",
      memory: "256 MB",
      environment: {
        VIDEO_TABLE_NAME: videoTable.name,
        VIDEO_CHAT_TABLE_NAME: videoChatTable.name,
      },
      permissions: [
        {
          actions: ["dynamodb:Scan", "dynamodb:Query", "dynamodb:UpdateItem"],
          resources: [videoTable.arn],
        },
        {
          actions: ["dynamodb:PutItem"],
          resources: [videoChatTable.arn],
        },
        {
          actions: ["states:DescribeExecution"],
          resources: [`arn:aws:states:${region}:${accountId}:execution:${isLive ? "vf-build-video" : "vf-dev-build-video"}:*`],
        },
      ],
    });
    createOpsLambdaAlarm(stage, "build-reconciler", "BuildReconciler", reconcilerFn, alertsTopicArn);

    const { stateMachine } = createBuildWorkflow(
      stage,
      apiFn,
      renderRequestArn,
      reconcilerFn,
      alertsTopicArn,
    );
    createVideosApi(stage, apiFn, { apiId, authorizerId, executionArn }, eventBusName);

    return {
      assetsBucket: assetsBucketResource.bucket,
      videoTableName: videoTable.name,
      stateMachineArn: stateMachine.arn,
    };
  },
});
