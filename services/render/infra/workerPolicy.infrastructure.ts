// Pure builder for the least-privilege IAM policy document of EC2 render workers
export function buildWorkerPolicy(
  renderBucket: string,
  queueArn: string,
  jobTableArn: string,
  videosRenderFnArn: string,
) {
  return {
    Version: "2012-10-17" as const,
    Statement: [
      {
        Effect: "Allow" as const,
        Action: ["s3:GetObject"],
        Resource: [`arn:aws:s3:::${renderBucket}/worker/*`, `arn:aws:s3:::${renderBucket}/music/*`],
      },
      {
        // Background music stays in the render bucket under music/
        Effect: "Allow" as const,
        Action: ["s3:ListBucket"],
        Resource: `arn:aws:s3:::${renderBucket}`,
        Condition: { StringEquals: { "s3:prefix": "music/" } },
      },
      {
        Effect: "Allow" as const,
        Action: ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:ChangeMessageVisibility", "sqs:GetQueueAttributes"],
        Resource: queueArn,
      },
      {
        Effect: "Allow" as const,
        Action: ["dynamodb:GetItem", "dynamodb:UpdateItem"],
        Resource: jobTableArn,
      },
      {
        Effect: "Allow" as const,
        Action: ["lambda:InvokeFunction"],
        Resource: [videosRenderFnArn],
      },
      {
        Effect: "Allow" as const,
        Action: ["states:SendTaskSuccess", "states:SendTaskFailure", "states:SendTaskHeartbeat"],
        Resource: "*",
      },
    ],
  };
}
