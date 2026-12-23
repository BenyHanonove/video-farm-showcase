// Canonical environment variable keys used across services, scripts, and local env files
export enum EnvKey {
  // Stage & AWS targeting
  Stage = "STAGE",
  AwsRegion = "AWS_REGION",
  AwsProfile = "AWS_PROFILE",
  AwsAccountId = "AWS_ACCOUNT_ID",

  // Admin Cognito credentials & alerts
  VfEmail = "VF_EMAIL",
  VfPassword = "VF_PASSWORD",
  UserPoolId = "USER_POOL_ID",
  AlertEmail = "ALERT_EMAIL",
  AllowedEmailsParam = "ALLOWED_EMAILS_PARAM",

  // AI provider & models
  OpenRouterApiKey = "OPENROUTER_API_KEY",
  ChatModel = "CHAT_MODEL",
  ImageModel = "IMAGE_MODEL",
  SpeechModel = "SPEECH_MODEL",

  // Layer invocation ARNs
  ApplicationArn = "APPLICATION_ARN",
  InfrastructureArn = "INFRASTRUCTURE_ARN",
  DomainArn = "DOMAIN_ARN",

  // Service resource wiring (DynamoDB tables, S3, EventBridge, Step Functions, SQS)
  ChannelTableName = "CHANNEL_TABLE_NAME",
  ModelTableName = "MODEL_TABLE_NAME",
  ModelCatalogTableName = "MODEL_CATALOG_TABLE_NAME",
  UserSettingsTableName = "USER_SETTINGS_TABLE_NAME",
  PitchTableName = "PITCH_TABLE_NAME",
  VideoTableName = "VIDEO_TABLE_NAME",
  RenderJobTableName = "RENDER_JOB_TABLE_NAME",
  AssetsBucket = "ASSETS_BUCKET",
  DevAssetsBucket = "DEV_ASSETS_BUCKET",
  EventBusName = "EVENT_BUS_NAME",
  BuildStateMachineArn = "BUILD_STATE_MACHINE_ARN",
  RenderQueueUrl = "RENDER_QUEUE_URL",
  WorkerId = "WORKER_ID",

  // Optional YouTube / OAuth / logging / CI
  GoogleOAuthClientId = "GOOGLE_OAUTH_CLIENT_ID",
  YoutubeFixture = "YOUTUBE_FIXTURE",
  InsightsApiUrl = "INSIGHTS_API_URL",
  LogStacks = "LOG_STACKS",
  GithubRepo = "GITHUB_REPO",
  GithubOwnerId = "GITHUB_OWNER_ID",
  GithubRepoId = "GITHUB_REPO_ID",
  Ci = "CI",
}
