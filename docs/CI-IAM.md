# CI/CD IAM Architecture, Residual Risks, and Owner Verification Checklist

This document describes the least-privilege AWS IAM model for GitHub Actions deployments (`scripts/bootstrapCi/src/ciPolicy.utils.ts`), the residual risks for AWS actions that cannot be resource-scoped, and the ordered owner verification steps required before enabling automated deployments.

## Design

- **Single-account stage isolation (decision D2):** Both `dev` and `live` currently run in one AWS account (`eu-west-1`). Isolation is enforced via four overlapping controls:
  1. **Role naming outside workload prefixes (decision D3):** The CI roles are named `gha-vf-dev` and `gha-vf-live` (replacing the old `vf-gha-*` names) so they do not match `role/vf-*` or `role/sst-*` patterns that deploy roles manage.
  2. **Pinned OIDC trust policies (`StringEquals` only):** Each role trusts only `token.actions.githubusercontent.com` with `aud = sts.amazonaws.com`, `sub = repo:<owner>/<repo>:environment:<dev|production>`, and `job_workflow_ref = <owner>/<repo>/.github/workflows/deploy.yml@refs/heads/main`. When GitHub immutable subjects are enabled (`use_immutable_subject: true`), `sub` uses `repo:<owner>@<owner_id>/<repo>@<repo_id>:environment:<dev|production>` while `job_workflow_ref` stays name-based. `MaxSessionDuration` is capped at 3600 seconds.
  3. **Mandatory permissions boundary (`vf-ci-permissions-boundary`):** Every workload role created or modified by CI (`iam:CreateRole`, `PutRolePolicy`, `AttachRolePolicy`, `PutRolePermissionsBoundary`, `UpdateAssumeRolePolicy`) requires `Condition: StringEquals { "iam:PermissionsBoundary": arn:aws:iam::<accountId>:policy/vf-ci-permissions-boundary }`. All five `services/*/sst.config.ts` `$transform(sst.aws.Function, ...)` blocks and all explicit `aws.iam.Role` resources (`RenderWorkerRole`, `BuildWorkflowRole`) attach this boundary. The boundary allows only runtime workload services, restricts `iam:PassRole` to `role/vf-*-render-worker-role` (`ec2.amazonaws.com`), and explicitly denies all other `iam:*`, `organizations:*`, and `account:*`.
  4. **Explicit Denies and stage scoping:**
     - Both CI roles explicitly deny `iam:*` on `role/gha-vf-*` and `policy/vf-ci-permissions-boundary`, `iam:DeleteRolePermissionsBoundary` / `iam:DeleteUserPermissionsBoundary` on `*`, and `cloudformation:*` on stack `vf-ci-bootstrap/*`.
     - `gha-vf-dev` allows only `vf-dev-*`, `VF-Dev-*`, `/vf/dev/*`, `vf-dev-assets-<accountId>`, and `instance-profile/vf-dev-*` resources (never referencing `vf-live` or `/vf/live`).
     - `gha-vf-live` allows `vf-live-*`, `VF-*`, `/vf/live/*`, and live Lambda prefixes (`vf-core-*`, `vf-channels-*`, `vf-pitches-*`, `vf-production-*`, `vf-insights-*`), and carries an explicit **Deny** (`DenyDevResourcesInLive`) across all `vf-dev-*`, `VF-Dev-*`, and `/vf/dev/*` resources.
     - `iam:PassRole` is restricted to stage workload roles (`role/vf-dev-*`, SST v4's `role/vf-<svc>-dev-*` for dev; `role/vf-*` for live; plus `role/sst-*`) and six explicit service principals (`lambda`, `states`, `events`, `scheduler`, `ec2`, `apigateway`). `DenyDevResourcesInLive` denies both `role/vf-dev-*` and `role/vf-<svc>-dev-*`.
     - Deploy roles never receive `iam:*`, `cloudformation:*`, `ec2:RunInstances`, or `ec2:TerminateInstances`.
- **User secrets (`/vf-secrets/*`):** Keys that users store themselves live at `/vf-secrets/<stage>/users/<userId>/openrouter-key`, outside `/vf/*`. The permissions boundary allows `ssm:GetParameter` and `ssm:PutParameter` there (`AllowRuntimeUserSecrets`), and each workload role gets only its own stage prefix. `buildDeployStatements` never mentions `/vf-secrets`, so `gha-vf-dev` and `gha-vf-live` cannot read a stored key directly. Remaining risk: whoever can deploy code from `main`, or administers the AWS account, can still reach one through a Lambda. The `bootstrap-ci` job in `deploy.yml` applies the boundary before each pipeline deploy; before a manual deploy, run `scripts/bootstrapCi/index.ts` first, otherwise saving a key is denied. The boundary does not enforce the stage prefix: one boundary allows `/vf-secrets/*` for both stages, and only each role's own policy narrows it. A deploy role can edit role trust and inline policies, so the CI of one stage could indirectly reach the other stage's user keys. Splitting the boundary per stage would close this.
- **Bootstrap safety:** `scripts/bootstrapCi/index.ts` validates `GITHUB_REPO` and `AWS_ACCOUNT_ID` before any AWS call, determines OIDC provider ownership from the existing CloudFormation template (`decideOidcOwnership`) so re-runs never delete a stack-owned provider, marks `GitHubOidcProvider` with `DeletionPolicy: Retain`, enables stack termination protection on create, and treats `No updates are to be performed` as a clean no-op.
- **Workflow supply-chain controls:** `.github/workflows/ci.yml` and `.github/workflows/deploy.yml` declare top-level `permissions: { contents: read }`, grant `id-token: write` only inside `deploy-dev` and `deploy-live` (both gated on `if: github.ref == 'refs/heads/main'`), pin every `uses:` action to a 40-character commit SHA, disable `persist-credentials`, and run `npm ci --ignore-scripts`.

## Residual risks

Every `Effect: "Allow"` statement in `buildDeployStatements` that uses `Resource: "*"` is listed below by statement `Sid`. None of these statements uses a service wildcard (`service:*`).

| Sid | Actions | Why AWS cannot scope `Resource` | Compensating control |
|---|---|---|---|
| `ReadCallerIdentity` | `sts:GetCallerIdentity` | STS identity inspection does not support resource-level ARNs. | Read-only, zero state mutation, required by SST/Pulumi startup. |
| `UnscopedLambdaEventSourceMappings` | `lambda:CreateEventSourceMapping`, `GetEventSourceMapping`, `UpdateEventSourceMapping`, `DeleteEventSourceMapping`, `ListEventSourceMappings`, `TagResource`, `UntagResource`, `ListTags` | AWS assigns a random UUID to event source mappings at creation time; pre-scoping by mapping ARN is impossible before creation. | Attaching a mapping requires stage-scoped SQS/Lambda permissions; `gha-vf-dev` cannot touch live Lambdas or queues. |
| `UnscopedCognitoUserPoolIaC` | `cognito-idp:CreateUserPool`, `UpdateUserPool`, `DeleteUserPool`, `DescribeUserPool`, `GetUserPoolMfaConfig`, `SetUserPoolMfaConfig`, `CreateGroup`, `UpdateGroup`, `DeleteGroup`, `GetGroup`, `CreateUserPoolClient`, `UpdateUserPoolClient`, `DeleteUserPoolClient`, `DescribeUserPoolClient`, `TagResource`, `UntagResource`, `ListTagsForResource` | `CreateUserPool` cannot be resource-scoped and AWS generates random pool IDs (`eu-west-1_<random>`). | Deliberately excludes `AdminCreateUser`, `AdminSetUserPassword`, and `AdminAddUserToGroup` on `*`. Dev E2E user management (`ScopedDevCognitoE2eUsers`) is conditioned on `aws:ResourceTag/vf:stage = dev`; `gha-vf-live` manages users only through `ScopedLiveCognitoAdminUser`, conditioned on `aws:ResourceTag/vf:stage = live`. Live pool has `deletionProtection: ACTIVE`. |
| `UnscopedDynamoDbListTablesForDevClean` | `dynamodb:ListTables` (dev only) | `ListTables` is an account/region-level listing API with no resource ARN support. | Read-only table name listing used by `npm run clean:dev`; actual table writes/deletes remain strictly scoped to `table/VF-Dev-*`. |
| `UnscopedSsmDescribeParameters` | `ssm:DescribeParameters` | SSM `DescribeParameters` does not support resource-level ARNs and is called by Pulumi during parameter refresh. | Read-only metadata listing; parameter value reads/writes remain strictly scoped to `/vf/<stage>/*` and `/sst/*` in `ScopedSsmParameters`. |
| `UnscopedCloudWatchObservability` | `logs:DescribeLogGroups`, `logs:DescribeResourcePolicies`, `logs:PutResourcePolicy`, `logs:CreateLogDelivery`, `logs:GetLogDelivery`, `logs:UpdateLogDelivery`, `logs:DeleteLogDelivery`, `logs:ListLogDeliveries`, `cloudwatch:PutMetricAlarm`, `DeleteAlarms`, `DescribeAlarms`, `TagResource`, `UntagResource`, `ListTagsForResource` | `logs:DescribeLogGroups`, `logs:*ResourcePolicy`, `logs:*LogDelivery`, and CloudWatch `DescribeAlarms` do not support resource-level ARNs; alarm names vary across services. | Log group creation/deletion/retention is scoped by `ScopedCloudWatchLogs`; alarms cannot alter runtime auth, data, or IAM. |
| `UnscopedBudgetsIaC` | `budgets:ViewBudget`, `ModifyBudget`, `CreateBudget`, `DeleteBudget`, `DescribeBudget`, `ListTagsForResource`, `TagResource`, `UntagResource` | AWS Budgets is an account-level billing API; Pulumi reads/updates budgets at the account scope. | Scoped to billing alarms only; cannot modify workloads, data, or IAM. |
| `UnscopedSnsSubscriptionReads` | `sns:GetSubscriptionAttributes` | SNS subscription actions have no resource-level ARNs; Pulumi reads each subscription after creating it. | Read-only; creating subscriptions stays scoped to `vf-<stage>-*` topics. |
| `UnscopedEc2LaunchTemplatesAndDescribe` | `ec2:CreateLaunchTemplate`, `CreateLaunchTemplateVersion`, `DeleteLaunchTemplate`, `DeleteLaunchTemplateVersions`, `DescribeLaunchTemplates`, `DescribeLaunchTemplateVersions`, `ModifyLaunchTemplate`, `CreateSecurityGroup`, `DeleteSecurityGroup`, `AuthorizeSecurityGroupEgress`, `RevokeSecurityGroupEgress`, `DescribeSecurityGroups`, `DescribeSecurityGroupRules`, `DescribeTags`, `DescribeVpcs`, `DescribeVpcAttribute`, `DescribeSubnets`, `DescribeImages`, `DescribeInstances` | Launch templates and security groups receive AWS-generated IDs (`lt-*`, `sg-*`) on creation, and `Describe*` calls require `*`. | Explicitly excludes `ec2:RunInstances` and `ec2:TerminateInstances`; `ec2:CreateTags` is restricted to `ec2:CreateAction` in `[CreateLaunchTemplate, CreateSecurityGroup]`. |

Note also that `ScopedApiGatewayV2` uses `arn:aws:apigateway:<region>::/*` because AWS assigns random HTTP API IDs at creation time (compensated by stage-scoped Lambda invoke permissions and live `protect: true`), and `ScopedS3Buckets` / `ScopedSsmParameters` temporarily allow `sst-state-*`, `sst-asset-*`, and `/sst/*` until the owner confirms exact SST v4 key prefixes below.

**Live admin user:** `deploy-live` creates the admin from the `LIVE_ENV` secret, so `gha-vf-live` holds `cognito-idp:AdminCreateUser`, `AdminSetUserPassword`, `AdminAddUserToGroup` and `AdminDeleteUser` on live-tagged pools (`ScopedLiveCognitoAdminUser`). Anyone who can push to `main` can reach the live admin user: reset its password, delete it, or add another admin. No approval step contains this today: `production` has no required reviewer and `main` has no branch protection. Besides `deploy-live`, two other jobs in `deploy.yml` run code from `main`:

- `deploy-dev`: `UnscopedCognitoUserPoolIaC` lets `gha-vf-dev` call `TagResource` and `UpdateUserPool` on any pool, so it can retag the live pool `vf:stage = dev`, after which `ScopedDevCognitoE2eUsers` grants it these same Admin actions. The stage tag is not a hard boundary.
- `bootstrap-ci`: it has no environment, and `gha-vf-bootstrap` can rewrite the `gha-vf-*` role policies from whatever `ciPolicy.utils.ts` is on `main`.

**What GitHub protects today:** neither a required reviewer on `production` nor branch protection on `main` exists, and on a private repository on GitHub Free both are unavailable. Without GitHub Pro (or a public repository), any push to `main` can reset, delete or add the live admin user with no approval; the owner must accept that or upgrade. On a private repository, Pro adds branch protection, but a required reviewer also needs a public repository (Pro and Team do not include it). Branch protection on `main` (required status check and CODEOWNERS review) is the control that covers all three jobs; a required reviewer would only add approval before `deploy-live`.

## Owner checklist

Execute these steps in order using your own local admin AWS profile (never from an AI agent session):

1. **Bootstrap IAM OIDC, permissions boundary, and CI roles:**
   If GitHub immutable subjects are enabled on the repository (`use_immutable_subject: true`), look up the numeric owner and repo IDs first:
   ```bash
   gh api repos/BenyHanonove/video-farm/actions/oidc/customization/sub
   ```
   Then run the bootstrap script (passing `GITHUB_OWNER_ID` and `GITHUB_REPO_ID` when immutable subjects are enabled):
   ```bash
   AWS_PROFILE=<your-admin-profile> AWS_REGION=eu-west-1 \
     GITHUB_REPO=BenyHanonove/video-farm \
     GITHUB_OWNER_ID=103994462 GITHUB_REPO_ID=1507222668 \
     AWS_ACCOUNT_ID=<12-digit-account-id> \
     npx tsx scripts/bootstrapCi/index.ts
   ```
   If the `vf-ci-bootstrap` stack already existed under the old `vf-gha-*` role names, CloudFormation will replace them with `gha-vf-dev` and `gha-vf-live`. Re-run the command a second time to verify it logs `bootstrap already up to date` and does not touch `GitHubOidcProvider`.
2. **Set GitHub repository variables** (Settings -> Secrets and variables -> Actions -> Variables):
   - `AWS_ROLE_DEV` = printed `gha-vf-dev` role ARN
   - `AWS_ROLE_LIVE` = printed `gha-vf-live` role ARN
   - Remove legacy `E2E_EMAIL` / `E2E_PASSWORD` repository secrets if previously created; scope any future dev-only secrets strictly to the `dev` GitHub environment.
3. **Add the live secret, and configure protection where the plan allows it:**
   - `LIVE_ENV` (live configuration, including `ALERT_EMAIL`; see [RUNBOOK](RUNBOOK.md)): if the GitHub plan supports environment secrets, add `LIVE_ENV` to the `production` environment; otherwise add it as a repository secret named `LIVE_ENV` (`secrets.LIVE_ENV` resolves with no workflow change), at the cost that a workflow on any pushed branch can read it.
   - Not available on a private repository on GitHub Free: environments `dev` and `production` with Deployment branches = **Selected branches -> `main` only** (needs Pro), and branch protection on `main` requiring status check `CI / verify` and CODEOWNERS review, `.github/CODEOWNERS` (needs Pro). Configure both after an upgrade.
   - Required reviewers = owner on `production` ("prevent self-review" off), none on `dev`: needs a public repository.
4. **First dev deploy (validates SST v4 + permissions boundary end-to-end):**
   - Merge hardening changes to `main` or run locally with your admin profile first to verify `vf-core` tags the dev Cognito pool (`vf:stage=dev`) and `npm run deploy:stage -- --stage dev` succeeds.
   - Then trigger a `main` push / workflow run to verify `deploy-dev` succeeds under `gha-vf-dev`.
5. **Security verification commands (all must fail closed / deny):**
   - **Non-`main` branch OIDC denial:** Manually dispatch `.github/workflows/deploy.yml` against a non-`main` branch (or inspect a test workflow). Confirm `deploy-dev` is skipped by `if: github.ref == 'refs/heads/main'` and, if OIDC is tested directly from a non-`main` ref, STS `AssumeRoleWithWebIdentity` fails because `token.actions.githubusercontent.com:job_workflow_ref` requires `@refs/heads/main`. (If AWS rejects `job_workflow_ref` even on `main`, STS fails closed; document the exact STS error and adjust the trust policy condition before enabling `production`.)
   - **IAM Policy Simulator checks against `gha-vf-dev`** (every command must report `implicitDeny` or `explicitDeny`):
     ```bash
     # 1. Dev role must not update a live Lambda
     aws iam simulate-principal-policy \
       --profile <your-admin-profile> \
       --policy-source-arn arn:aws:iam::<account-id>:role/gha-vf-dev \
       --action-names lambda:UpdateFunctionCode \
       --resource-arns arn:aws:lambda:eu-west-1:<account-id>:function:vf-channels-api

     # 2. Dev role must not create an admin in the live Cognito user pool
     aws iam simulate-principal-policy \
       --profile <your-admin-profile> \
       --policy-source-arn arn:aws:iam::<account-id>:role/gha-vf-dev \
       --action-names cognito-idp:AdminCreateUser \
       --resource-arns arn:aws:cognito-idp:eu-west-1:<account-id>:userpool/<live-user-pool-id>

     # 3. Dev role must not attach policies to itself (or gha-vf-live)
     aws iam simulate-principal-policy \
       --profile <your-admin-profile> \
       --policy-source-arn arn:aws:iam::<account-id>:role/gha-vf-dev \
       --action-names iam:AttachRolePolicy \
       --resource-arns arn:aws:iam::<account-id>:role/gha-vf-dev
     ```
   - **CloudTrail missing-action pass (completes F06 verification):** After running `deploy-dev` under `gha-vf-dev`, inspect CloudTrail for any `AccessDenied` events generated by SST v4 or Pulumi:
     ```bash
     aws cloudtrail lookup-events \
       --profile <your-admin-profile> \
       --region eu-west-1 \
       --lookup-attributes AttributeKey=Username,AttributeValue=GitHubActions \
       --start-time "$(date -u -d '1 hour ago' +%Y-%m-%dT%H:%M:%SZ)" \
       --query 'Events[?contains(CloudTrailEvent, `AccessDenied`)].[EventTime,EventName,Resources[0].ResourceName]' \
       --output table
     ```
     For each legitimate missing action SST v4 needs, add the narrowest resource-scoped action to `buildDeployStatements` in `scripts/bootstrapCi/src/ciPolicy.utils.ts`, add a unit test in `packages/testing/unit/ci-policy.test.ts`, re-run `scripts/bootstrapCi/index.ts`, and re-test `deploy-dev`.

## SST specifics to confirm

During the first real `dev` deploy under `gha-vf-dev`, confirm these SST v4 implementation details and tighten the policy accordingly:

1. **SST state and asset bucket key layout:** Inspect the exact object keys SST v4 writes under `sst-state-*` and `sst-asset-*` (for example `<app>/<stage>/*`). Once confirmed, narrow `ScopedS3Buckets` in `buildDeployStatements` from `arn:aws:s3:::sst-state-*/*` to the stage-specific key prefix so `gha-vf-dev` cannot read or overwrite `live` Pulumi state.
2. **SST bootstrap SSM parameters (`/sst/*`):** Confirm which exact `/sst/*` keys SST v4 reads/writes (e.g., `/sst/bootstrap`, `/sst/passphrase/<app>/<stage>`) and narrow `ScopedSsmParameters` from `/sst/*` to those exact paths.
3. **Automatic stage tagging (`vf:stage`):** Confirm whether SST v4 / Pulumi default tags can stamp `vf:stage = dev|live` onto Cognito pools, API Gateways, Launch Templates, and IAM roles. Where AWS supports ABAC tag conditions, add `aws:ResourceTag/vf:stage` and `aws:RequestTag/vf:stage` conditions to replace or supplement name-prefix scoping (especially for `UnscopedCognitoUserPoolIaC`, `ScopedDevCognitoE2eUsers`, and `UnscopedEc2LaunchTemplatesAndDescribe`).

## Recommendation

When the project moves past initial single-owner validation, split `dev` and `live` into **separate AWS accounts** under AWS Organizations:

- Account-level isolation eliminates every remaining shared-account residual risk (shared SST state buckets, random-ID Cognito/API Gateway/EC2 resources, and account-wide CloudWatch/Budgets APIs).
- Attach an AWS Organizations Service Control Policy (SCP) to the `dev` account capping spend/regions and denying production cross-account role assumptions.
- Keep the same OIDC trust pinning, permissions boundary, and `deploy.yml` environment rules in each account.
