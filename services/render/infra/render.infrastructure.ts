// External Pulumi AWS provider and core types
import * as aws from "@pulumi/aws";
import type { Output } from "@pulumi/pulumi";

// Shared stage type, ARN builder, and service function naming
import { buildLambdaFunctionArn, type Stage } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime";

// Render worker policy and userData builders
import { buildWorkerPolicy } from "@vf/render/infra/workerPolicy.infrastructure";
import { buildUserData } from "@vf/render/infra/renderUserData.infrastructure";

export { buildWorkerPolicy };

// Provision SQS queue + DLQ, worker IAM profile, launch template, alarms, DLQ consumer, and SSM config
export function createRenderFleetInfrastructure(
  stage: Stage,
  accountId: string,
  renderBucket: string,
  renderJobTable: aws.dynamodb.Table,
  stateMachineArn: Output<string> | string,
  alertsTopicArn?: Output<string> | string,
) {
  const region = aws.getRegionOutput().region;
  const videosRenderFnArn = region.apply((r) =>
    buildLambdaFunctionArn(r, accountId, serviceFunctionName(stage, "videos", "render")),
  );

  // SQS DLQ + render queue (5 receives before DLQ)
  const dlq = new aws.sqs.Queue("RenderDlq", {
    name: `vf-${stage}-render-dlq`,
    messageRetentionSeconds: 1209600,
  });

  const renderQueue = new aws.sqs.Queue("RenderQueue", {
    name: `vf-${stage}-render`,
    visibilityTimeoutSeconds: 900,
    receiveWaitTimeSeconds: 20,
    redrivePolicy: dlq.arn.apply((arn) =>
      JSON.stringify({ deadLetterTargetArn: arn, maxReceiveCount: 5 }),
    ),
  });

  // Least-privilege IAM role for EC2 render workers
  const workerRole = new aws.iam.Role("RenderWorkerRole", {
    name: `vf-${stage}-render-worker-role`,
    permissionsBoundary: `arn:aws:iam::${accountId}:policy/vf-boundary-render`,
    assumeRolePolicy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Principal: { Service: "ec2.amazonaws.com" },
          Action: "sts:AssumeRole",
        },
      ],
    }),
  });

  new aws.iam.RolePolicy("RenderWorkerPolicy", {
    role: workerRole.id,
    policy: $util
      .all([renderQueue.arn, renderJobTable.arn, videosRenderFnArn])
      .apply(([queueArn, jobTableArn, fnArn]) =>
        JSON.stringify(buildWorkerPolicy(renderBucket, queueArn, jobTableArn, fnArn)),
      ),
  });

  const workerProfile = new aws.iam.InstanceProfile("RenderWorkerProfile", {
    name: `vf-${stage}-render-worker-profile`,
    role: workerRole.name,
  });

  // SSM parameter holding the built worker AMI ID under /vf/<stage>/render/ami-id
  const renderAmiParamName = `/vf/${stage}/render/ami-id`;
  new aws.ssm.Parameter(
    `Ssm${renderAmiParamName.replace(/[^a-zA-Z0-9]/g, "")}`,
    { name: renderAmiParamName, type: "String", value: "unconfigured", overwrite: true },
    { ignoreChanges: ["value"] },
  );

  // Egress-only security group in the default VPC
  const defaultVpc = aws.ec2.getVpcOutput({ default: true });
  const workerSecurityGroup = new aws.ec2.SecurityGroup("RenderWorkerSecurityGroup", {
    name: `vf-${stage}-render-worker`,
    description: "Egress-only security group for EC2 render workers",
    vpcId: defaultVpc.id,
    egress: [
      { protocol: "tcp", fromPort: 443, toPort: 443, cidrBlocks: ["0.0.0.0/0"] },
      { protocol: "udp", fromPort: 53, toPort: 53, cidrBlocks: ["0.0.0.0/0"] },
      { protocol: "tcp", fromPort: 53, toPort: 53, cidrBlocks: ["0.0.0.0/0"] },
      { protocol: "udp", fromPort: 123, toPort: 123, cidrBlocks: ["0.0.0.0/0"] },
    ],
    tags: {
      "vf:role": "render-worker",
      "vf:stage": stage,
    },
  });

  const workerUserData = $util
    .all([region, renderQueue.url, renderJobTable.name])
    .apply(([r, qUrl, jTable]) =>
      Buffer.from(
        buildUserData({
          stage,
          region: r,
          queueUrl: qUrl,
          bucket: renderBucket,
          jobTable: jTable,
        }),
        "utf8",
      ).toString("base64"),
    );

  // EC2 LaunchTemplate without imageId so initial pre-AMI deploys succeed
  const launchTemplate = new aws.ec2.LaunchTemplate("RenderWorkerLaunchTemplate", {
    name: `vf-${stage}-render-worker`,
    updateDefaultVersion: true,
    instanceType: "c7g.xlarge",
    iamInstanceProfile: { arn: workerProfile.arn },
    instanceInitiatedShutdownBehavior: "stop",
    userData: workerUserData,
    networkInterfaces: [
      {
        associatePublicIpAddress: "true",
        deleteOnTermination: "true",
        securityGroups: [workerSecurityGroup.id],
      },
    ],
    blockDeviceMappings: [
      {
        deviceName: "/dev/xvda",
        ebs: {
          volumeSize: 30,
          volumeType: "gp3",
          encrypted: "true",
          deleteOnTermination: "true",
        },
      },
    ],
    metadataOptions: {
      httpEndpoint: "enabled",
      httpTokens: "required",
      httpPutResponseHopLimit: 1,
    },
    tagSpecifications: [
      {
        resourceType: "instance",
        tags: {
          "vf:role": "render-worker",
          "vf:stage": stage,
        },
      },
    ],
  });

  // CloudWatch alarm if any render job sits in queue > 30 minutes
  new aws.cloudwatch.MetricAlarm("RenderQueueAgeAlarm", {
    name: `vf-${stage}-render-stuck`,
    comparisonOperator: "GreaterThanThreshold",
    evaluationPeriods: 1,
    metricName: "ApproximateAgeOfOldestMessage",
    namespace: "AWS/SQS",
    period: 300,
    statistic: "Maximum",
    threshold: 1800,
    dimensions: { QueueName: renderQueue.name },
    alarmDescription: "Render queue message older than 30 minutes",
    ...(alertsTopicArn ? { alarmActions: [alertsTopicArn] } : {}),
  });

  // CloudWatch alarm if any render message lands in the DLQ
  new aws.cloudwatch.MetricAlarm("RenderDlqAlarm", {
    name: `vf-${stage}-render-dlq-visible`,
    comparisonOperator: "GreaterThanThreshold",
    evaluationPeriods: 1,
    metricName: "ApproximateNumberOfMessagesVisible",
    namespace: "AWS/SQS",
    period: 60,
    statistic: "Maximum",
    threshold: 0,
    dimensions: { QueueName: dlq.name },
    alarmDescription: "One or more render messages landed in the DLQ",
    ...(alertsTopicArn ? { alarmActions: [alertsTopicArn] } : {}),
  });

  // Lambda consumer that marks dead-lettered render jobs failed and fails their SFN task token
  const dlqHandler = new sst.aws.Function("RenderDlqHandler", {
    handler: "infrastructure/dlq/dlq.handler.handler",
    timeout: "30 seconds",
    memory: "256 MB",
    environment: {
      RENDER_JOB_TABLE_NAME: renderJobTable.name,
    },
    permissions: [
      {
        actions: ["dynamodb:UpdateItem"],
        resources: [renderJobTable.arn],
      },
      {
        actions: ["states:SendTaskFailure"],
        resources: [stateMachineArn],
      },
      {
        actions: ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"],
        resources: [dlq.arn],
      },
    ],
  });

  new aws.lambda.EventSourceMapping("RenderDlqMapping", {
    eventSourceArn: dlq.arn,
    functionName: dlqHandler.arn,
    batchSize: 1,
  });

  // Publish render fleet configuration parameters to SSM
  const ssmParams: Array<[string, string, boolean]> = [
    [`/vf/${stage}/render/max-instances`, "1", true],
    [`/vf/${stage}/render/instance-type`, "c7g.xlarge", true],
  ];

  new aws.ssm.Parameter("SsmRenderQueueUrl", {
    name: `/vf/${stage}/render/queue-url`,
    type: "String",
    value: renderQueue.url,
    overwrite: true,
  });

  for (const [name, value, ignore] of ssmParams) {
    const id = `Ssm${name.replace(/[^a-zA-Z0-9]/g, "")}`;
    new aws.ssm.Parameter(
      id,
      { name, type: "String", value, overwrite: true },
      ignore ? { ignoreChanges: ["value"] } : undefined,
    );
  }

  return { dlqHandler, renderQueue, dlq, workerRole, workerProfile, launchTemplate };
}

// Structural reference for SST Function ARN so this module avoids ambient sst globals
type FunctionArn = aws.lambda.Permission["function"];

// Invoke the render machine lambda whenever an instance stops
export function attachRenderMachineStoppedRule(
  stage: Stage,
  machineFn: { arn: FunctionArn },
) {
  const rule = new aws.cloudwatch.EventRule("RenderMachineStoppedRule", {
    name: `vf-${stage}-render-machine-stopped`,
    eventPattern: JSON.stringify({
      source: ["aws.ec2"],
      "detail-type": ["EC2 Instance State-change Notification"],
      detail: { state: ["stopped"] },
    }),
  });

  new aws.cloudwatch.EventTarget("RenderMachineStoppedTarget", {
    rule: rule.name,
    arn: machineFn.arn,
  });

  new aws.lambda.Permission("RenderMachineStoppedPermission", {
    action: "lambda:InvokeFunction",
    function: machineFn.arn,
    principal: "events.amazonaws.com",
    sourceArn: rule.arn,
  });

  return { rule };
}
