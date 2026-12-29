// Pure AWS ARN and service URL builders that require explicit region and account ID

/** Build an SQS queue ARN for the given region, account, and queue name. */
export function buildQueueArn(region: string, accountId: string, queueName: string): string {
  return `arn:aws:sqs:${region}:${accountId}:${queueName}`;
}

/** Build an SQS queue URL for the given region, account, and queue name. */
export function buildQueueUrl(region: string, accountId: string, queueName: string): string {
  return `https://sqs.${region}.amazonaws.com/${accountId}/${queueName}`;
}

/** Build a Step Functions state machine ARN for the given region, account, and name. */
export function buildStateMachineArn(
  region: string,
  accountId: string,
  stateMachineName: string,
): string {
  return `arn:aws:states:${region}:${accountId}:stateMachine:${stateMachineName}`;
}

/** Build a DynamoDB table ARN for the given region, account, and table name. */
export function buildDynamoTableArn(
  region: string,
  accountId: string,
  tableName: string,
): string {
  return `arn:aws:dynamodb:${region}:${accountId}:table/${tableName}`;
}

/** Build an SSM parameter ARN for the given region, account, and parameter path. */
export function buildSsmParameterArn(
  region: string,
  accountId: string,
  paramPath: string,
): string {
  const normalized = paramPath.startsWith("/") ? paramPath : `/${paramPath}`;
  return `arn:aws:ssm:${region}:${accountId}:parameter${normalized}`;
}

/** Build a Lambda function ARN using passed region, account ID, and function name. */
export function buildLambdaFunctionArn(region: string, accountId: string, functionName: string): string {
  return `arn:aws:lambda:${region}:${accountId}:function:${functionName}`;
}

/** Build a Cognito User Pool JWT issuer URL for the given region and pool ID. */
export function buildCognitoIssuer(region: string, userPoolId: string): string {
  return `https://cognito-idp.${region}.amazonaws.com/${userPoolId}`;
}
