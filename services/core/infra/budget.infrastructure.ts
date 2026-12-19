// External Pulumi AWS provider
import * as aws from "@pulumi/aws";

// Shared stage type
import type { Stage } from "@vf/shared";

// Provision monthly AWS Budget alarm, SNS alert topic, and SSM threshold param
export function createBudgetInfrastructure(stage: Stage, isLive: boolean) {
  const defaultLimitUsd = isLive ? "150" : "20";

  // Owner-configurable monthly spend ceiling
  new aws.ssm.Parameter(
    "SsmBudgetMonthlyUsd",
    {
      name: `/vf/${stage}/budget/monthly-usd`,
      type: "String",
      value: defaultLimitUsd,
      overwrite: true,
    },
    { ignoreChanges: ["value"] },
  );

  // Use an SNS topic so no personal email address is hardcoded in the repo
  const alertTopic = new aws.sns.Topic("BudgetAlertsTopic", {
    name: `vf-${stage}-budget-alerts`,
  });

  // Permit AWS Budgets service to publish alerts to the SNS topic
  new aws.sns.TopicPolicy("BudgetAlertsTopicPolicy", {
    arn: alertTopic.arn,
    policy: alertTopic.arn.apply((arn) =>
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Sid: "AllowBudgetsPublish",
            Effect: "Allow",
            Principal: { Service: "budgets.amazonaws.com" },
            Action: "SNS:Publish",
            Resource: arn,
          },
        ],
      }),
    ),
  });

  // Subscribe ALERT_EMAIL when configured via environment variable (matches vf-alerts topic)
  const alertEmail = process.env.ALERT_EMAIL?.trim();
  if (alertEmail) {
    new aws.sns.TopicSubscription("BudgetAlertsEmailSubscription", {
      topic: alertTopic.arn,
      protocol: "email",
      endpoint: alertEmail,
    });
  }

  // Alert at 50%, 80%, and 100% of monthly spend
  new aws.budgets.Budget("MonthlyBudget", {
    name: `vf-${stage}-monthly`,
    budgetType: "COST",
    limitAmount: defaultLimitUsd,
    limitUnit: "USD",
    timeUnit: "MONTHLY",
    notifications: [50, 80, 100].map((threshold) => ({
      comparisonOperator: "GREATER_THAN",
      threshold,
      thresholdType: "PERCENTAGE",
      notificationType: "ACTUAL",
      subscriberSnsTopicArns: [alertTopic.arn],
    })),
  });

  return { alertTopic };
}
