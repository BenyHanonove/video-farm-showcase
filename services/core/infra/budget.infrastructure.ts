import * as aws from "@pulumi/aws";
import type { Stage } from "@vf/shared";

export function createBudgetInfrastructure(stage: Stage, isLive: boolean) {
  const defaultLimitUsd = isLive ? "150" : "20";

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
