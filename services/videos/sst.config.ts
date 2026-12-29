/// <reference path="./.sst/platform/config.d.ts" />

// Videos microservice SST app (build workflow and single render machine until render is carved out)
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
    const { buildStateMachineArn } = await import("@vf/shared");
    const { createServiceAssetsBucket } = await import("@vf/runtime/infra/index");
    const { createVideosTables } = await import("@vf/videos/infra/tables.infrastructure");
    const { createOpsLambdaAlarm, createVideosLayers } = await import("@vf/videos/infra/layers.infrastructure");
    const { createBuildWorkflow } = await import("@vf/videos/infra/workflow.infrastructure");
    const { attachRenderMachineStoppedRule, createRenderFleetInfrastructure } = await import("@vf/videos/infra/render.infrastructure");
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
    const { dlqHandler, renderJobTable, renderQueue, workerRole, launchTemplate, renderResources } =
      createRenderFleetInfrastructure(
        stage,
        isLive,
        assetsBucket,
        stateMachineArn,
        alertsTopicArn,
        videoTable.arn,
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
      },
      renderResources,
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
    createOpsLambdaAlarm(stage, "render-dlq-handler", "RenderDlqHandler", dlqHandler, alertsTopicArn);
    // Creates, starts and replaces the one render machine
    const renderMachineFn = new sst.aws.Function("RenderMachine", {
      handler: "infrastructure/jobs/renderMachine.job.handler",
      timeout: "60 seconds",
      memory: "256 MB",
      environment: {
        RENDER_QUEUE_URL: renderQueue.url,
        LAUNCH_TEMPLATE_ID: launchTemplate.id,
        LAUNCH_TEMPLATE_VERSION: launchTemplate.latestVersion.apply(String),
        STAGE: stage,
      },
      permissions: [
        {
          actions: ["sqs:GetQueueAttributes"],
          resources: [renderQueue.arn],
        },
        {
          actions: ["ec2:DescribeInstances"],
          resources: ["*"],
        },
        {
          actions: ["ec2:RunInstances"],
          resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
          conditions: [
            {
              test: "StringEquals",
              variable: "ec2:InstanceType",
              values: ["c7g.xlarge", "c7g.2xlarge"],
            },
            {
              test: "StringEquals",
              variable: "aws:RequestTag/vf:stage",
              values: [stage],
            },
            {
              test: "StringEquals",
              variable: "aws:RequestTag/vf:role",
              values: ["render-worker"],
            },
          ],
        },
        {
          actions: ["ec2:RunInstances"],
          resources: [
            launchTemplate.arn,
            `arn:aws:ec2:${region}:${accountId}:subnet/*`,
            `arn:aws:ec2:${region}:${accountId}:network-interface/*`,
            `arn:aws:ec2:${region}:${accountId}:security-group/*`,
            `arn:aws:ec2:${region}:${accountId}:volume/*`,
            `arn:aws:ec2:${region}::image/*`,
          ],
        },
        {
          actions: ["ec2:CreateTags"],
          resources: [
            `arn:aws:ec2:${region}:${accountId}:instance/*`,
            `arn:aws:ec2:${region}:${accountId}:volume/*`,
          ],
          conditions: [
            {
              test: "StringEquals",
              variable: "ec2:CreateAction",
              values: ["RunInstances"],
            },
          ],
        },
        {
          // Only this stage's render machine can be started, replaced or tagged
          actions: ["ec2:StartInstances", "ec2:TerminateInstances", "ec2:CreateTags"],
          resources: [`arn:aws:ec2:${region}:${accountId}:instance/*`],
          conditions: [
            {
              test: "StringEquals",
              variable: "ec2:ResourceTag/vf:role",
              values: ["render-worker"],
            },
            {
              test: "StringEquals",
              variable: "ec2:ResourceTag/vf:stage",
              values: [stage],
            },
          ],
        },
        {
          actions: ["iam:PassRole"],
          resources: [workerRole.arn],
          conditions: [
            {
              test: "StringEquals",
              variable: "iam:PassedToService",
              values: ["ec2.amazonaws.com"],
            },
          ],
        },
        {
          actions: ["ssm:GetParameter"],
          resources: [
            `arn:aws:ssm:${region}:${accountId}:parameter/vf/${stage}/videos/render-ami-id`,
            `arn:aws:ssm:${region}:${accountId}:parameter/vf/${stage}/render/*`,
          ],
        },
      ],
    });
    createOpsLambdaAlarm(stage, "render-machine", "RenderMachine", renderMachineFn, alertsTopicArn);
    attachRenderMachineStoppedRule(stage, renderMachineFn);
    const { stateMachine } = createBuildWorkflow(
      stage,
      apiFn,
      renderMachineFn,
      reconcilerFn,
      renderQueue,
      alertsTopicArn,
    );
    createVideosApi(stage, apiFn, { apiId, authorizerId, executionArn }, eventBusName);

    return {
      assetsBucket: assetsBucketResource.bucket,
      videoTableName: videoTable.name,
      renderJobTableName: renderJobTable.name,
      renderQueueUrl: renderQueue.url,
      stateMachineArn: stateMachine.arn,
    };
  },
});
