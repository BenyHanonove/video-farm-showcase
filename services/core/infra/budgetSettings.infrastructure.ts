// Shared configuration error type
import { ConfigError } from "@vf/shared";

const DEFAULT_LIVE_BUDGET_USD = "150";
const DEFAULT_DEV_BUDGET_USD = "20";
const MAX_BUDGET_USD = 10000;
const DECIMAL_RE = /^\d+(?:\.\d+)?$/;

// Supported AWS services allowed to publish to core SNS alert topics
export type AlertTopicService = "budgets.amazonaws.com" | "cloudwatch.amazonaws.com";

// IAM statement shape for source-scoped SNS topic policies
export interface TopicPolicyStatement {
  Sid: string;
  Effect: "Allow";
  Principal: { Service: AlertTopicService };
  Action: "SNS:Publish";
  Resource: string;
  Condition: {
    StringEquals: { "aws:SourceAccount": string };
    ArnLike: { "aws:SourceArn": string };
  };
}

// IAM policy document shape for core SNS topics
export interface TopicPolicyDocument {
  Version: "2012-10-17";
  Statement: TopicPolicyStatement[];
}

// AWS Budgets notification shape accepted by aws.budgets.Budget
export interface BudgetNotificationSpec {
  comparisonOperator: "GREATER_THAN";
  threshold: number;
  thresholdType: "PERCENTAGE";
  notificationType: "ACTUAL" | "FORECASTED";
  subscriberSnsTopicArns: string[];
}

// Validate BUDGET_MONTHLY_USD (positive decimal up to 10000) or return stage default
export function parseBudgetLimit(raw: string | undefined, isLive: boolean): string {
  if (raw === undefined || raw.trim() === "") {
    return isLive ? DEFAULT_LIVE_BUDGET_USD : DEFAULT_DEV_BUDGET_USD;
  }

  const trimmed = raw.trim();
  if (!DECIMAL_RE.test(trimmed)) {
    throw new ConfigError(
      `Invalid BUDGET_MONTHLY_USD "${trimmed}": must be a positive decimal up to ${MAX_BUDGET_USD}.`,
      ["BUDGET_MONTHLY_USD"],
    );
  }

  const value = Number(trimmed);
  if (!Number.isFinite(value) || value <= 0 || value > MAX_BUDGET_USD) {
    throw new ConfigError(
      `Invalid BUDGET_MONTHLY_USD "${trimmed}": must be greater than 0 and at most ${MAX_BUDGET_USD}.`,
      ["BUDGET_MONTHLY_USD"],
    );
  }

  return trimmed;
}

// Build an SNS topic policy scoped to one AWS service, source account, and source ARN pattern
export function buildTopicPolicy(input: {
  topicArn: string;
  service: AlertTopicService;
  accountId: string;
}): TopicPolicyDocument {
  const sid =
    input.service === "budgets.amazonaws.com"
      ? "AllowBudgetsPublish"
      : "AllowCloudWatchAlarmsPublish";
  const sourceArn =
    input.service === "budgets.amazonaws.com"
      ? `arn:aws:budgets::${input.accountId}:*`
      : `arn:aws:cloudwatch:*:${input.accountId}:alarm:*`;

  return {
    Version: "2012-10-17",
    Statement: [
      {
        Sid: sid,
        Effect: "Allow",
        Principal: { Service: input.service },
        Action: "SNS:Publish",
        Resource: input.topicArn,
        Condition: {
          StringEquals: { "aws:SourceAccount": input.accountId },
          ArnLike: { "aws:SourceArn": sourceArn },
        },
      },
    ],
  };
}

// Build AWS Budgets notifications: ACTUAL at 50/80/100% and FORECASTED at 100%
export function buildBudgetNotifications(topicArn: string): BudgetNotificationSpec[] {
  const actualThresholds = [50, 80, 100];
  const actual: BudgetNotificationSpec[] = actualThresholds.map((threshold) => ({
    comparisonOperator: "GREATER_THAN",
    threshold,
    thresholdType: "PERCENTAGE",
    notificationType: "ACTUAL",
    subscriberSnsTopicArns: [topicArn],
  }));

  const forecasted: BudgetNotificationSpec = {
    comparisonOperator: "GREATER_THAN",
    threshold: 100,
    thresholdType: "PERCENTAGE",
    notificationType: "FORECASTED",
    subscriberSnsTopicArns: [topicArn],
  };

  return [...actual, forecasted];
}
