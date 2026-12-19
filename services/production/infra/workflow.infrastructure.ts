// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision Step Functions build-video state machine (steps 1-7 + renderStub + markReady + markFailed)
export function createBuildWorkflow(
  stage: Stage,
  apiFn: sst.aws.Function,
) {
  const role = new aws.iam.Role("BuildWorkflowRole", {
    name: stage === "live" ? "vf-production-sfn-role" : "vf-dev-production-sfn-role",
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

  new aws.iam.RolePolicy("BuildWorkflowInvokeApi", {
    role: role.id,
    policy: apiFn.arn.apply((arn) =>
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action: ["lambda:InvokeFunction"],
            Resource: arn,
          },
        ],
      }),
    ),
  });

  const makeTask = (apiArn: string, op: string, next: string) => ({
    Type: "Task",
    Resource: apiArn,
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
    Retry: [
      {
        ErrorEquals: ["Lambda.TooManyRequestsException", "States.TaskFailed"],
        IntervalSeconds: 2,
        MaxAttempts: 2,
        BackoffRate: 2,
      },
    ],
    Catch: [
      {
        ErrorEquals: ["States.ALL"],
        ResultPath: "$.error",
        Next: "MarkFailed",
      },
    ],
    Next: next,
  });

  const definition = apiFn.arn.apply((apiArn) =>
    JSON.stringify({
      StartAt: "LoadContext",
      States: {
        LoadContext: makeTask(apiArn, "production.step.loadContext", "Research"),
        Research: makeTask(apiArn, "production.step.research", "Script"),
        Script: makeTask(apiArn, "production.step.script", "PlanScenes"),
        PlanScenes: makeTask(apiArn, "production.step.planScenes", "Assets"),
        Assets: makeTask(apiArn, "production.step.assets", "Finalize"),
        Finalize: makeTask(apiArn, "production.step.finalize", "BuildManifest"),
        BuildManifest: makeTask(apiArn, "production.step.buildManifest", "RenderStub"),
        RenderStub: makeTask(apiArn, "production.step.renderStub", "MarkReady"),
        MarkReady: {
          Type: "Task",
          Resource: apiArn,
          Parameters: {
            op: "production.step.markReady",
            "payload.$": "$",
            ctx: {
              "requestId.$": "$$.Execution.Name",
              "ownerId.$": "$.ownerId",
              stage,
            },
          },
          End: true,
        },
        MarkFailed: {
          Type: "Task",
          Resource: apiArn,
          Parameters: {
            op: "production.step.markFailed",
            payload: {
              "channelId.$": "$.channelId",
              "videoId.$": "$.videoId",
              "pitchId.$": "$.pitchId",
              step: "build",
              "message.$": "$.error.Cause",
            },
            ctx: {
              "requestId.$": "$$.Execution.Name",
              "ownerId.$": "$.ownerId",
              stage,
            },
          },
          End: true,
        },
      },
    }),
  );

  const stateMachine = new aws.sfn.StateMachine("BuildVideoStateMachine", {
    name: stage === "live" ? "vf-build-video" : "vf-dev-build-video",
    roleArn: role.arn,
    definition,
    type: "STANDARD",
  });

  new aws.ssm.Parameter("SsmBuildStateMachineArn", {
    name: `/vf/${stage}/production/build-state-machine-arn`,
    type: "String",
    value: stateMachine.arn,
    overwrite: true,
  });

  return { stateMachine };
}
