// Canonical environment variable keys used across services, scripts, and local env files
export enum EnvKey {
  // Stage & AWS targeting
  Stage = "STAGE",
  AwsRegion = "AWS_REGION",
  AwsAccountId = "AWS_ACCOUNT_ID",

  // Admin Cognito credentials & alerts
  VfEmail = "VF_EMAIL",
  VfPassword = "VF_PASSWORD",
  UserPoolId = "USER_POOL_ID",
  AlertEmail = "ALERT_EMAIL",
  BudgetMonthlyUsd = "BUDGET_MONTHLY_USD",
  CognitoClientId = "COGNITO_CLIENT_ID",
  AllowedEmailsParam = "ALLOWED_EMAILS_PARAM",

  // Browser origins allowed to call the APIs (deploy time only)
  WebOrigins = "WEB_ORIGINS",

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
  AccountSettingsTableName = "ACCOUNT_SETTINGS_TABLE_NAME",
  AiSelectionTableName = "AI_SELECTION_TABLE_NAME",
  AiCatalogTableName = "AI_CATALOG_TABLE_NAME",
  AiChannelModelTableName = "AI_CHANNEL_MODEL_TABLE_NAME",
  AiPromptTableName = "AI_PROMPT_TABLE_NAME",
  StylesStyleTableName = "STYLES_STYLE_TABLE_NAME",
  ChannelsChannelTableName = "CHANNELS_CHANNEL_TABLE_NAME",
  PitchesPitchTableName = "PITCHES_PITCH_TABLE_NAME",
  PitchesChatTableName = "PITCHES_CHAT_TABLE_NAME",
  ChannelTableName = "CHANNEL_TABLE_NAME",
  ArtStyleTableName = "ART_STYLE_TABLE_NAME",
  PromptTableName = "PROMPT_TABLE_NAME",
  ModelTableName = "MODEL_TABLE_NAME",
  ModelCatalogTableName = "MODEL_CATALOG_TABLE_NAME",
  UserSettingsTableName = "USER_SETTINGS_TABLE_NAME",
  PitchTableName = "PITCH_TABLE_NAME",
  VideoTableName = "VIDEO_TABLE_NAME",
  VideoChatTableName = "VIDEO_CHAT_TABLE_NAME",
  YoutubeLinkTableName = "YOUTUBE_LINK_TABLE_NAME",
  OAuthStateTableName = "OAUTH_STATE_TABLE_NAME",
  ChannelMetricTableName = "CHANNEL_METRIC_TABLE_NAME",
  VideoMetricTableName = "VIDEO_METRIC_TABLE_NAME",
  RenderJobTableName = "RENDER_JOB_TABLE_NAME",
  AssetsBucket = "ASSETS_BUCKET",
  DevAssetsBucket = "DEV_ASSETS_BUCKET",
  EventBusName = "EVENT_BUS_NAME",
  BuildStateMachineArn = "BUILD_STATE_MACHINE_ARN",
  RenderQueueUrl = "RENDER_QUEUE_URL",
  WorkerId = "WORKER_ID",

  // Render fleet settings
  LaunchTemplateId = "LAUNCH_TEMPLATE_ID",
  LaunchTemplateVersion = "LAUNCH_TEMPLATE_VERSION",
  RenderMaxSeconds = "RENDER_MAX_SECONDS",
  FontFile = "VF_FONT_FILE",

  // Optional YouTube / logging / CI
  ApiUrl = "API_URL",
  YoutubeFixture = "YOUTUBE_FIXTURE",
  LogStacks = "LOG_STACKS",
  GithubRepo = "GITHUB_REPO",
  GithubOwnerId = "GITHUB_OWNER_ID",
  GithubRepoId = "GITHUB_REPO_ID",
}
