// External Pulumi AWS provider and output combinators
import * as aws from "@pulumi/aws";
import { all, output } from "@pulumi/pulumi";

// Shared stage and JSON types
import type { JsonObject, Stage } from "@vf/shared";

// Configurable workflow timeout (10 hours) and per-task timeout (Lambda timeout + 30s).
// History limit is 25,000 events: two clip lanes polling every 30s for 10h use about 21,600
export const WORKFLOW_TIMEOUT_SECONDS = 10 * 60 * 60;
export const DEFAULT_LAMBDA_TIMEOUT_SECONDS = 870;
// A job may wait behind another one on the single render machine
export const RENDER_TIMEOUT_SECONDS = 4 * 60 * 60;

export interface RetryRule {
  ErrorEquals: string[];
  IntervalSeconds: number;
  MaxAttempts: number;
  BackoffRate: number;
  JitterStrategy: "FULL";
}

export interface CatchRule {
  ErrorEquals: string[];
  ResultPath?: string | null;
  Next: string;
}

export interface TaskStateDefinition {
  Type: "Task";
  Resource: string;
  TimeoutSeconds: number;
  HeartbeatSeconds?: number;
  Parameters: JsonObject;
  ResultSelector?: Record<string, string>;
  ResultPath?: string | null;
  Retry: RetryRule[];
  Catch?: CatchRule[];
  Next?: string;
  End?: boolean;
}

export interface ChoiceCondition {
  Variable: string;
  IsPresent?: boolean;
  StringEquals?: string;
}

export interface ChoiceRule {
  Variable?: string;
  StringEquals?: string;
  BooleanEquals?: boolean;
  IsPresent?: boolean;
  And?: ChoiceCondition[];
  Next: string;
}

export interface ChoiceStateDefinition {
  Type: "Choice";
  Choices: ChoiceRule[];
  Default: string;
}

export interface FailStateDefinition {
  Type: "Fail";
  Error?: string;
  Cause?: string;
}

export interface PassStateDefinition {
  Type: "Pass";
  Result: string;
  ResultPath: string;
  Next: string;
}

export interface WaitStateDefinition {
  Type: "Wait";
  Seconds: number;
  Next: string;
}

export interface SucceedStateDefinition {
  Type: "Succeed";
}

export interface MapStateDefinition {
  Type: "Map";
  ItemsPath: string;
  MaxConcurrencyPath: string;
  ItemSelector: JsonObject;
  ItemProcessor: {
    ProcessorConfig: { Mode: "INLINE" };
    StartAt: string;
    States: Record<string, TaskStateDefinition | ChoiceStateDefinition | WaitStateDefinition | SucceedStateDefinition>;
  };
  ResultPath: string | null;
  Catch: CatchRule[];
  Next: string;
}

export type StateDefinition =
  | TaskStateDefinition
  | ChoiceStateDefinition
  | FailStateDefinition
  | PassStateDefinition
  | SucceedStateDefinition
  | MapStateDefinition;

// Pause between two checks of a running clip job (the scene step itself gives up after 30 minutes)
export const CLIP_POLL_SECONDS = 30;

export interface StateMachineDefinition {
  TimeoutSeconds: number;
  StartAt: string;
  States: Record<string, StateDefinition>;
}

export interface StepArns {
  apiArn: string;
  renderMachineArn: string;
  renderQueueUrl: string;
  // Topic of the "script ready" email
  alertsTopicArn?: string;
  stage: Stage;
  lambdaTimeoutSeconds?: number;
  workflowTimeoutSeconds?: number;
}

// Standard retry block for transient AWS Lambda invocation errors (never retry States.TaskFailed or States.ALL)
export const LAMBDA_RETRY: RetryRule = {
  ErrorEquals: [
    "Lambda.ServiceException",
    "Lambda.AWSLambdaException",
    "Lambda.SdkClientException",
    "Lambda.TooManyRequestsException",
  ],
  IntervalSeconds: 2,
  MaxAttempts: 4,
  BackoffRate: 2,
  JitterStrategy: "FULL",
};

// Standard retry block for transient SQS sendMessage errors (never retry task timeout or States.ALL)
export const SQS_RETRY: RetryRule = {
  ErrorEquals: [
    "SQS.AmazonSQSException",
    "SQS.RequestThrottled",
    "SQS.OverLimit",
  ],
  IntervalSeconds: 2,
  MaxAttempts: 4,
  BackoffRate: 2,
  JitterStrategy: "FULL",
};

// Standard retry block for transient SNS publish errors
export const SNS_RETRY: RetryRule = {
  ErrorEquals: ["SNS.AmazonSNSException", "SNS.SdkClientException"],
  IntervalSeconds: 2,
  MaxAttempts: 2,
  BackoffRate: 2,
  JitterStrategy: "FULL",
};

// Pure builder for the Step Functions ASL definition (unit-testable without Pulumi)
export function buildStateMachineDefinition(arns: StepArns): StateMachineDefinition {
  const { apiArn, renderMachineArn, renderQueueUrl, stage } = arns;
  const taskTimeoutSeconds = (arns.lambdaTimeoutSeconds ?? DEFAULT_LAMBDA_TIMEOUT_SECONDS) + 30;
  const workflowTimeoutSeconds = arns.workflowTimeoutSeconds ?? WORKFLOW_TIMEOUT_SECONDS;

  // Each task's Catch goes through a per-step Pass that records which step failed
  const failedStates: Record<string, PassStateDefinition> = {};
  const failedFor = (stateName: string, step: string): string => {
    const failedName = `Failed${stateName}`;
    failedStates[failedName] = { Type: "Pass", Result: step, ResultPath: "$.failedStep", Next: "MarkFailed" };
    return failedName;
  };

  const makeTask = (stateName: string, step: string, op: string, next: string): TaskStateDefinition => ({
    Type: "Task",
    Resource: apiArn,
    TimeoutSeconds: taskTimeoutSeconds,
    Parameters: {
      op,
      "payload.$": "$",
      ctx: {
        "requestId.$": "$$.Execution.Name",
        "ownerId.$": "$.ownerId",
        stage,
      },
    },
    ResultPath: null,
    Retry: [LAMBDA_RETRY],
    Catch: [
      {
        ErrorEquals: ["States.ALL"],
        ResultPath: "$.error",
        Next: failedFor(stateName, step),
      },
    ],
    Next: next,
  });

  const resumeChoice = (value: string, next: string): ChoiceRule => ({
    And: [
      { Variable: "$.resumeFrom", IsPresent: true },
      { Variable: "$.resumeFrom", StringEquals: value },
    ],
    Next: next,
  });

  const states: Record<string, StateDefinition> = {
      ResumeRouter: {
        Type: "Choice",
        Choices: [
          resumeChoice("research", "Research"),
          resumeChoice("script", "Script"),
          resumeChoice("planScenes", "PlanScenes"),
          resumeChoice("assets", "ListScenes"),
          resumeChoice("finalize", "Finalize"),
          resumeChoice("manifest", "BuildManifest"),
          resumeChoice("render", "PrepareRender"),
        ],
        Default: "LoadContext",
      },
      LoadContext: makeTask("LoadContext", "loadContext", "production.step.loadContext", "Research"),
      Research: makeTask("Research", "research", "production.step.research", "Script"),
      // The script is written one model call per invocation, so Script repeats until nothing is left
      Script: {
        ...makeTask("Script", "script", "production.step.script", "ScriptMore"),
        ResultSelector: { "pending.$": "$.data.pending" },
        ResultPath: "$.script",
      },
      ScriptMore: {
        Type: "Choice",
        Choices: [{ Variable: "$.script.pending", BooleanEquals: true, Next: "Script" }],
        Default: "PlanScenes",
      },
      // Pictures are described one chapter per invocation, so PlanScenes repeats until nothing is left
      PlanScenes: {
        ...makeTask("PlanScenes", "planScenes", "production.step.planScenes", "ScenesMore"),
        ResultSelector: { "pending.$": "$.data.pending", "stop.$": "$.data.stop" },
        ResultPath: "$.plan",
      },
      ScenesMore: {
        Type: "Choice",
        Choices: [
          { Variable: "$.plan.pending", BooleanEquals: true, Next: "PlanScenes" },
          { Variable: "$.plan.stop", BooleanEquals: true, Next: "AwaitScript" },
        ],
        Default: "ListScenes",
      },
      // The build ends here; approving the script starts a new execution at ListScenes. A failure is retried from the scene plan
      AwaitScript: makeTask("AwaitScript", "planScenes", "production.step.awaitScript", "NotifyScript"),
      // The script already waits in the dashboard, so a lost email fails nothing
      NotifyScript: {
        Type: "Task",
        Resource: "arn:aws:states:::sns:publish",
        TimeoutSeconds: 60,
        Parameters: {
          TopicArn: arns.alertsTopicArn ?? "",
          Subject: "Video Farm: a script is ready for approval",
          "Message.$": "States.Format('The script of video {} is ready. Review it in the dashboard; nothing more is paid for until you approve it.', $.videoId)",
        },
        ResultPath: null,
        Retry: [SNS_RETRY],
        Catch: [{ ErrorEquals: ["States.ALL"], ResultPath: null, Next: "ScriptWaiting" }],
        Next: "ScriptWaiting",
      },
      ScriptWaiting: { Type: "Succeed" },
      ListScenes: {
        ...makeTask("ListScenes", "assets", "production.step.listScenes", "AssetsMap"),
        ResultSelector: { "scenes.$": "$.data.scenes", "concurrency.$": "$.data.concurrency" },
        ResultPath: "$.assets",
      },
      AssetsMap: {
        Type: "Map",
        ItemsPath: "$.assets.scenes",
        MaxConcurrencyPath: "$.assets.concurrency",
        ItemSelector: {
          "channelId.$": "$.channelId",
          "videoId.$": "$.videoId",
          "pitchId.$": "$.pitchId",
          "ownerId.$": "$.ownerId",
          "attempt.$": "$.attempt",
          "no.$": "$$.Map.Item.Value.no",
        },
        ItemProcessor: {
          ProcessorConfig: { Mode: "INLINE" },
          StartAt: "SceneAssets",
          States: {
            SceneAssets: {
              Type: "Task",
              Resource: apiArn,
              TimeoutSeconds: taskTimeoutSeconds,
              Parameters: {
                op: "production.step.sceneAssets",
                "payload.$": "$",
                ctx: { "requestId.$": "$$.Execution.Name", "ownerId.$": "$.ownerId", stage },
              },
              ResultSelector: { "pending.$": "$.data.pending" },
              ResultPath: "$.clip",
              Retry: [LAMBDA_RETRY],
              Next: "ClipPending",
            },
            // A clip is generated for minutes: wait outside Lambda, then run the same idempotent step again
            ClipPending: {
              Type: "Choice",
              Choices: [{ Variable: "$.clip.pending", BooleanEquals: true, Next: "WaitForClip" }],
              Default: "SceneDone",
            },
            WaitForClip: { Type: "Wait", Seconds: CLIP_POLL_SECONDS, Next: "SceneAssets" },
            SceneDone: { Type: "Succeed" },
          },
        },
        ResultPath: null,
        Catch: [{ ErrorEquals: ["States.ALL"], ResultPath: "$.error", Next: failedFor("Assets", "assets") }],
        Next: "Finalize",
      },
      Finalize: makeTask("Finalize", "finalize", "production.step.finalize", "BuildManifest"),
      BuildManifest: makeTask("BuildManifest", "manifest", "production.step.buildManifest", "PrepareRender"),
      PrepareRender: {
        ...makeTask("PrepareRender", "render", "production.step.enqueueRender", "StartMachine"),
        ResultSelector: {
          "jobId.$": "$.data.jobId",
          "manifestKey.$": "$.data.manifestKey",
        },
        ResultPath: "$.render",
      },
      StartMachine: {
        Type: "Task",
        Resource: renderMachineArn,
        TimeoutSeconds: 90,
        Parameters: { source: "workflow" },
        ResultPath: null,
        Retry: [
          // A missing image or the kill switch will not fix itself
          { ErrorEquals: ["ConfigError"], IntervalSeconds: 1, MaxAttempts: 0, BackoffRate: 1, JitterStrategy: "FULL" },
          LAMBDA_RETRY,
          // Anything else, such as a machine that is still stopping, is worth another try
          { ErrorEquals: ["States.ALL"], IntervalSeconds: 60, MaxAttempts: 5, BackoffRate: 2, JitterStrategy: "FULL" },
        ],
        Catch: [{ ErrorEquals: ["States.ALL"], ResultPath: "$.error", Next: failedFor("StartMachine", "render") }],
        Next: "Render",
      },
      Render: {
        Type: "Task",
        Resource: "arn:aws:states:::sqs:sendMessage.waitForTaskToken",
        TimeoutSeconds: RENDER_TIMEOUT_SECONDS,
        Parameters: {
          QueueUrl: renderQueueUrl,
          MessageBody: {
            "taskToken.$": "$$.Task.Token",
            "jobId.$": "$.render.jobId",
            "videoId.$": "$.videoId",
            "manifestKey.$": "$.render.manifestKey",
          },
        },
        ResultPath: null,
        Retry: [SQS_RETRY],
        Catch: [
          {
            ErrorEquals: ["States.ALL"],
            ResultPath: "$.error",
            Next: failedFor("Render", "render"),
          },
        ],
        Next: "MarkReady",
      },
      MarkReady: {
        Type: "Task",
        Resource: apiArn,
        TimeoutSeconds: taskTimeoutSeconds,
        Parameters: {
          op: "production.step.markReady",
          "payload.$": "$",
          ctx: {
            "requestId.$": "$$.Execution.Name",
            "ownerId.$": "$.ownerId",
            stage,
          },
        },
        Retry: [LAMBDA_RETRY],
        Catch: [
          {
            ErrorEquals: ["States.ALL"],
            ResultPath: "$.error",
            Next: failedFor("MarkReady", "markReady"),
          },
        ],
        ResultPath: null,
        Next: "Archive",
      },
      // The video is ready before its Drive copy, so whatever happens here the build has succeeded
      Archive: {
        Type: "Task",
        Resource: apiArn,
        TimeoutSeconds: taskTimeoutSeconds,
        Parameters: {
          op: "production.step.archive",
          "payload.$": "$",
          ctx: {
            "requestId.$": "$$.Execution.Name",
            "ownerId.$": "$.ownerId",
            stage,
          },
        },
        ResultSelector: { "pending.$": "$.data.pending", "round.$": "$.data.round" },
        ResultPath: "$.archive",
        Retry: [LAMBDA_RETRY],
        Catch: [{ ErrorEquals: ["States.ALL"], ResultPath: "$.error", Next: "ArchiveDone" }],
        Next: "ArchiveMore",
      },
      ArchiveMore: {
        Type: "Choice",
        Choices: [{ Variable: "$.archive.pending", BooleanEquals: true, Next: "Archive" }],
        Default: "ArchiveDone",
      },
      ArchiveDone: { Type: "Succeed" },
      MarkFailed: {
        Type: "Task",
        Resource: apiArn,
        TimeoutSeconds: taskTimeoutSeconds,
        Parameters: {
          op: "production.step.markFailed",
          payload: {
            "channelId.$": "$.channelId",
            "videoId.$": "$.videoId",
            "pitchId.$": "$.pitchId",
            "step.$": "$.failedStep",
            "message.$": "States.JsonToString($.error)",
            "attempt.$": "$.attempt",
          },
          ctx: {
            "requestId.$": "$$.Execution.Name",
            "ownerId.$": "$.ownerId",
            stage,
          },
        },
        Retry: [LAMBDA_RETRY],
        Catch: [
          {
            ErrorEquals: ["States.ALL"],
            ResultPath: "$.markFailedError",
            Next: "MarkFailedTerminated",
          },
        ],
        Next: "BuildFailed",
      },
      // Handled failures still end as FAILED so ExecutionsFailed alarms
      BuildFailed: {
        Type: "Fail",
        Error: "BuildFailed",
        Cause: "Build failed; see Video.failure",
      },
      MarkFailedTerminated: {
        Type: "Fail",
        Error: "MarkFailedError",
        Cause: "Failed to mark video build as failed",
      },
  };

  return {
    TimeoutSeconds: workflowTimeoutSeconds,
    StartAt: "ResumeRouter",
    States: { ...states, ...failedStates },
  };
}

// Structural reference for the SST Function ARN (Output<string>) so this module type-checks outside SST globals
type FunctionArn = aws.sfn.StateMachine["arn"];

// Provision Step Functions build-video state machine (steps 1-7 + prepareRender + SQS waitForTaskToken Render + markReady + archive + markFailed)
export function createBuildWorkflow(
  stage: Stage,
  apiFn: { arn: FunctionArn },
  renderMachineFn: { arn: FunctionArn },
  reconcilerFn?: { arn: FunctionArn },
  renderQueue?: { url: FunctionArn; arn: FunctionArn },
  alertsTopicArn?: FunctionArn | string,
) {
  const caller = aws.getCallerIdentityOutput({});
  const role = new aws.iam.Role("BuildWorkflowRole", {
    name: stage === "live" ? "vf-production-sfn-role" : "vf-dev-production-sfn-role",
    permissionsBoundary: caller.accountId.apply(
      (id) => `arn:aws:iam::${id}:policy/vf-ci-permissions-boundary`,
    ),
    assumeRolePolicy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Principal: { Service: "states.amazonaws.com" },
          Action: "sts:AssumeRole",
        },
      ],
    }),
  });

  const lambdaArns = apiFn.arn.apply((apiArn) =>
    renderMachineFn.arn.apply((machineArn) => ({ apiArn, machineArn })),
  );

  const invokePolicy = new aws.iam.RolePolicy("BuildWorkflowInvokeApi", {
    role: role.id,
    policy: lambdaArns.apply(({ apiArn, machineArn }) =>
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action: ["lambda:InvokeFunction"],
            Resource: [apiArn, machineArn],
          },
        ],
      }),
    ),
  });

  const logGroup = new aws.cloudwatch.LogGroup("BuildWorkflowLogGroup", {
    name: stage === "live" ? "/aws/vendedlogs/states/vf-build-video" : "/aws/vendedlogs/states/vf-dev-build-video",
    retentionInDays: 30,
  });

  const loggingPolicy = new aws.iam.RolePolicy("BuildWorkflowLogging", {
    role: role.id,
    policy: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Action: [
            "logs:CreateLogDelivery",
            "logs:GetLogDelivery",
            "logs:UpdateLogDelivery",
            "logs:DeleteLogDelivery",
            "logs:ListLogDeliveries",
            "logs:PutResourcePolicy",
            "logs:DescribeResourcePolicies",
            "logs:DescribeLogGroups",
          ],
          Resource: "*",
        },
      ],
    }),
  });

  const sqsPolicy = renderQueue
    ? new aws.iam.RolePolicy("BuildWorkflowSendRenderQueue", {
        role: role.id,
        policy: renderQueue.arn.apply((arn) =>
          JSON.stringify({
            Version: "2012-10-17",
            Statement: [
              {
                Effect: "Allow",
                Action: ["sqs:SendMessage"],
                Resource: arn,
              },
            ],
          }),
        ),
      })
    : undefined;

  // Lets the workflow send the "script ready" email
  const notifyPolicy = alertsTopicArn
    ? new aws.iam.RolePolicy("BuildWorkflowNotify", {
        role: role.id,
        policy: output(alertsTopicArn).apply((topicArn) =>
          JSON.stringify({
            Version: "2012-10-17",
            Statement: [{ Effect: "Allow", Action: ["sns:Publish"], Resource: topicArn }],
          }),
        ),
      })
    : undefined;

  const build = (arns: { apiArn: string; machineArn: string }, renderQueueUrl: string, topicArn: string) =>
    JSON.stringify(
      buildStateMachineDefinition({
        apiArn: arns.apiArn,
        renderMachineArn: arns.machineArn,
        renderQueueUrl,
        alertsTopicArn: topicArn,
        stage,
      }),
    );
  const definition = all([lambdaArns, renderQueue?.url ?? "", alertsTopicArn ?? ""]).apply(([arns, url, topicArn]) =>
    build(arns, url, topicArn),
  );

  const dependsOn = [invokePolicy, loggingPolicy, ...(sqsPolicy ? [sqsPolicy] : []), ...(notifyPolicy ? [notifyPolicy] : [])];

  const stateMachine = new aws.sfn.StateMachine("BuildVideoStateMachine", {
    name: stage === "live" ? "vf-build-video" : "vf-dev-build-video",
    roleArn: role.arn,
    definition,
    type: "STANDARD",
    loggingConfiguration: {
      level: "ERROR",
      includeExecutionData: false,
      logDestination: logGroup.arn.apply((arn) => `${arn}:*`),
    },
  }, { dependsOn });

  new aws.ssm.Parameter("SsmBuildStateMachineArn", {
    name: `/vf/${stage}/production/build-state-machine-arn`,
    type: "String",
    value: stateMachine.arn,
    overwrite: true,
  });

  // Whether builds stop for script approval. Off on dev, whose end-to-end tests run without an owner; the owner may change it
  new aws.ssm.Parameter(
    "SsmScriptApproval",
    { name: `/vf/${stage}/production/script-approval`, type: "String", value: stage === "live" ? "on" : "off", overwrite: true },
    { ignoreChanges: ["value"] },
  );

  // CloudWatch alarms for failed and timed-out workflow executions
  const alarmActions = alertsTopicArn ? { alarmActions: [alertsTopicArn] } : {};
  new aws.cloudwatch.MetricAlarm("BuildWorkflowExecutionsFailedAlarm", {
    name: `vf-${stage}-build-workflow-failed`,
    comparisonOperator: "GreaterThanThreshold",
    evaluationPeriods: 1,
    metricName: "ExecutionsFailed",
    namespace: "AWS/States",
    period: 60,
    statistic: "Sum",
    threshold: 0,
    treatMissingData: "notBreaching",
    dimensions: { StateMachineArn: stateMachine.arn },
    alarmDescription: "One or more build workflow executions failed",
    ...alarmActions,
  });

  new aws.cloudwatch.MetricAlarm("BuildWorkflowExecutionsTimedOutAlarm", {
    name: `vf-${stage}-build-workflow-timed-out`,
    comparisonOperator: "GreaterThanThreshold",
    evaluationPeriods: 1,
    metricName: "ExecutionsTimedOut",
    namespace: "AWS/States",
    period: 60,
    statistic: "Sum",
    threshold: 0,
    treatMissingData: "notBreaching",
    dimensions: { StateMachineArn: stateMachine.arn },
    alarmDescription: "One or more build workflow executions timed out",
    ...alarmActions,
  });

  if (reconcilerFn) {
    const reconcilerRule = new aws.cloudwatch.EventRule("BuildReconcilerRule", {
      name: stage === "live" ? "vf-build-reconciler" : "vf-dev-build-reconciler",
      scheduleExpression: "rate(10 minutes)",
    });

    new aws.cloudwatch.EventTarget("BuildReconcilerTarget", {
      rule: reconcilerRule.name,
      arn: reconcilerFn.arn,
    });

    new aws.lambda.Permission("BuildReconcilerPermission", {
      action: "lambda:InvokeFunction",
      function: reconcilerFn.arn,
      principal: "events.amazonaws.com",
      sourceArn: reconcilerRule.arn,
    });
  }

  return { stateMachine };
}
