// Shared service map
import { SERVICE_CALLS, type ServiceName } from "@vf/shared";
import { serviceFunctionName } from "@vf/runtime/service/src/serviceClient.client";

// Account check and IAM policy shapes
import { assertValidAccountId } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";
import type { IamPolicyDocument, IamPolicyStatement } from "@vf/scripts/bootstrapCi/src/ciPolicy.utils";

// Both stages are spelled out: a wildcard stage would also match longer names of other services
const STAGES = ["dev", "live"] as const;

// Services that own an assets bucket
const BUCKET_SERVICES: ReadonlySet<ServiceName> = new Set(["pitches", "videos", "render"]);

// Parameters a service reads outside its own /vf/<stage>/<svc>/ path
const EXTRA_PARAMETERS: Partial<Record<ServiceName, string>> = {
  account: "openrouter/api-key",
  ai: "defaults/*",
  videos: "limits/video-max-usd*",
  youtube: "google/oauth-client-id",
};

// Build the most a role of one service may ever do; without an Allow here a role policy grants nothing
export function buildServiceBoundary(accountId: string, region: string, service: ServiceName): IamPolicyDocument {
  const acct = assertValidAccountId(accountId);
  const arn = (awsService: string, resource: string): string => `arn:aws:${awsService}:${region}:${acct}:${resource}`;
  const perStage = (build: (stage: (typeof STAGES)[number]) => string[]): string[] => STAGES.flatMap(build);
  const functionArn = (stage: (typeof STAGES)[number], owner: ServiceName, fn: string): string =>
    arn("lambda", `function:${serviceFunctionName(stage, owner, fn)}`);

  const targets = SERVICE_CALLS.filter((call) => call.callers.includes(service));
  const statements: IamPolicyStatement[] = [
    // Each role policy names the exact function; the own-name prefix only caps it
    {
      Sid: "InvokeOwnAndListedFunctions",
      Effect: "Allow",
      Action: ["lambda:InvokeFunction"],
      Resource: perStage((stage) => [
        functionArn(stage, service, "*"),
        ...targets.map((call) => functionArn(stage, call.owner, call.fn)),
      ]),
    },
    {
      Sid: "WriteOwnLogs",
      Effect: "Allow",
      Action: ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
      Resource: perStage((stage) => {
        const group = arn("logs", `log-group:/aws/lambda/${serviceFunctionName(stage, service, "*")}`);
        return [group, `${group}:*`];
      }),
    },
  ];

  // The sign-in guard is the only core function: it reads one parameter
  if (service === "core") {
    statements.push({
      Sid: "ReadAllowedEmails",
      Effect: "Allow",
      Action: ["ssm:GetParameter"],
      Resource: perStage((stage) => [arn("ssm", `parameter/vf/${stage}/auth/allowed-emails`)]),
    });
    return { Version: "2012-10-17", Statement: statements };
  }

  const tablePrefix = `${service.charAt(0).toUpperCase()}${service.slice(1)}`;
  const extraParameter = EXTRA_PARAMETERS[service];
  statements.push(
    {
      Sid: "UseOwnTables",
      Effect: "Allow",
      Action: [
        "dynamodb:GetItem",
        "dynamodb:PutItem",
        "dynamodb:UpdateItem",
        "dynamodb:DeleteItem",
        "dynamodb:Query",
        "dynamodb:Scan",
        "dynamodb:BatchGetItem",
        "dynamodb:BatchWriteItem",
        "dynamodb:ConditionCheckItem",
      ],
      Resource: perStage((stage) => {
        const table = arn("dynamodb", `table/VF-${stage === "dev" ? "Dev-" : ""}${tablePrefix}-*`);
        return [table, `${table}/index/*`];
      }),
    },
    {
      Sid: "ReadOwnParameters",
      Effect: "Allow",
      Action: ["ssm:GetParameter", "ssm:GetParameters"],
      Resource: perStage((stage) =>
        [`${service}/*`, ...(extraParameter ? [extraParameter] : [])].map((name) => arn("ssm", `parameter/vf/${stage}/${name}`)),
      ),
    },
    {
      Sid: "PublishOwnEvents",
      Effect: "Allow",
      Action: ["events:PutEvents"],
      Resource: perStage((stage) => [arn("events", `event-bus/vf-${stage}-events`)]),
      Condition: { StringEquals: { "events:source": `vf.${service}` } },
    },
    // Failed async invocations go to the service's own dead-letter queue
    {
      Sid: "SendToOwnQueues",
      Effect: "Allow",
      Action: ["sqs:SendMessage"],
      Resource: perStage((stage) => [arn("sqs", `vf-${stage}-${service}-*`)]),
    },
  );

  if (BUCKET_SERVICES.has(service)) {
    statements.push({
      Sid: "UseOwnBucket",
      Effect: "Allow",
      Action: ["s3:GetObject", "s3:PutObject", "s3:DeleteObject", "s3:ListBucket", "s3:AbortMultipartUpload"],
      Resource: perStage((stage) => {
        const bucket = `arn:aws:s3:::vf-${stage}-${service}-assets-${acct}`;
        return [bucket, `${bucket}/*`];
      }),
    });
  }
  if (service === "account") statements.push(userSecretsStatement(arn));
  if (service === "videos") statements.push(...workflowStatements(arn));
  if (service === "render") statements.push(...renderMachineStatements(arn, acct));

  return { Version: "2012-10-17", Statement: statements };
}

type ArnBuilder = (awsService: string, resource: string) => string;

// User-owned keys and Drive credentials
function userSecretsStatement(arn: ArnBuilder): IamPolicyStatement {
  return {
    Sid: "UseUserSecrets",
    Effect: "Allow",
    Action: ["ssm:GetParameter", "ssm:PutParameter", "ssm:DeleteParameter"],
    Resource: STAGES.map((stage) => arn("ssm", `parameter/vf-secrets/${stage}/users/*`)),
  };
}

// The build state machine: started and checked by the Lambdas, logged by its own role
function workflowStatements(arn: ArnBuilder): IamPolicyStatement[] {
  const machines = ["vf-build-video", "vf-dev-build-video", "vf-videos-*", "vf-dev-videos-*"];
  return [
    {
      Sid: "RunOwnWorkflow",
      Effect: "Allow",
      Action: ["states:StartExecution", "states:DescribeExecution"],
      Resource: machines.flatMap((name) => [arn("states", `stateMachine:${name}`), arn("states", `execution:${name}:*`)]),
    },
    // The "script ready" email goes through core's alerts topic
    {
      Sid: "PublishScriptReady",
      Effect: "Allow",
      Action: ["sns:Publish"],
      Resource: STAGES.map((stage) => arn("sns", `vf-${stage}-alerts`)),
    },
    // CloudWatch log delivery has no resource-level ARNs
    {
      Sid: "DeliverWorkflowLogs",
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
  ];
}

// The render queue, the machine that works on it and the task tokens it answers
function renderMachineStatements(arn: ArnBuilder, acct: string): IamPolicyStatement[] {
  return [
    {
      Sid: "WorkOnRenderQueue",
      Effect: "Allow",
      Action: [
        "sqs:SendMessage",
        "sqs:ReceiveMessage",
        "sqs:DeleteMessage",
        "sqs:ChangeMessageVisibility",
        "sqs:GetQueueAttributes",
      ],
      Resource: STAGES.flatMap((stage) => [arn("sqs", `vf-${stage}-render`), arn("sqs", `vf-${stage}-render-*`)]),
    },
    // Instance IDs and task tokens are random; the role policies narrow these by tag and instance type
    {
      Sid: "RunRenderMachine",
      Effect: "Allow",
      Action: [
        "ec2:DescribeInstances",
        "ec2:RunInstances",
        "ec2:StartInstances",
        "ec2:TerminateInstances",
        "ec2:CreateTags",
        "states:SendTaskSuccess",
        "states:SendTaskFailure",
        "states:SendTaskHeartbeat",
      ],
      Resource: "*",
    },
    {
      Sid: "PassWorkerRole",
      Effect: "Allow",
      Action: ["iam:PassRole"],
      Resource: STAGES.map((stage) => `arn:aws:iam::${acct}:role/vf-${stage}-render-worker-role`),
      Condition: { StringEquals: { "iam:PassedToService": "ec2.amazonaws.com" } },
    },
  ];
}
