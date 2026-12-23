# Video Farm Operational Runbook

## Live Configuration (`LIVE_ENV`)

`deploy-live` takes all live configuration from one GitHub Actions secret, `LIVE_ENV` (see First-time setup for where to put it). It reads `ALERT_EMAIL` from it before the deploy, then runs `scripts/syncLiveConfig` after the deploy and before the smoke test. The sync overwrites the live OpenRouter key and model defaults on every run, creates the admin user only when the pool is empty, and never resets an existing password.

The secret holds these eight `KEY=value` lines: `VF_EMAIL`, `VF_PASSWORD`, `OPENROUTER_API_KEY`, `ALERT_EMAIL`, `CHAT_MODEL`, `IMAGE_MODEL`, `SPEECH_MODEL`, `TTS_VOICE`. Edit it in the GitHub web UI, never paste its values into chat or commit them.

### First-time setup (owner)

1. In OpenRouter, create an API key for live and set a credit limit (suggested: $20).
2. Pick `CHAT_MODEL`, `IMAGE_MODEL`, `SPEECH_MODEL` and `TTS_VOICE` from https://openrouter.ai/models. The image model must output 16:9 and the voice must belong to the speech model.
3. Add the secret `LIVE_ENV` with the eight lines: if the GitHub plan supports environment secrets, add `LIVE_ENV` to the `production` environment; otherwise add it as a repository secret named `LIVE_ENV` (`secrets.LIVE_ENV` resolves with no workflow change), at the cost that a workflow on any pushed branch can read it. Environment secrets: Settings -> Environments -> `production`. Repository secrets: Settings -> Secrets and variables -> Actions.
4. Know what is not protected: `production` has no required reviewer and `main` has no branch protection, and a private repository on GitHub Free offers neither. Without GitHub Pro (or a public repository), any push to `main` can reset, delete or add the live admin user with no approval; the owner must accept that or upgrade. On a private repository, Pro adds branch protection, but a required reviewer also needs a public repository (Pro and Team do not include it).

`TTS_VOICE` is stored but only takes effect after plan step 2.

### MFA enrollment (once, after the first run)

The first `deploy-live` run creates the admin user and is expected to fail only the smoke test's MFA check. Then:

1. On your computer, in a local checkout with `npm ci` done, with your AWS profile:
   ```bash
   AWS_PROFILE=benjamin AWS_REGION=eu-west-1 npx tsx scripts/enrollMfa/index.ts --stage live
   ```
   It prompts `Owner email:` and `Password:` (your `VF_EMAIL` and `VF_PASSWORD` values; GitHub secrets cannot be read back, so keep the password), then prints a key and prompts `6-digit authenticator code:`.
2. Add the key to your authenticator app, enter the code, then re-run the failed `deploy-live` job.
3. Confirm the two SNS subscription emails.

The setup is done when the Deploy run on `main` is green.

## Failed Video Builds

1. Inspect video state and failure details:
   ```bash
   npx tsx packages/testing/cli/vf.ts call GET /videos/<videoId> --stage <dev|live> --service production
   ```
2. Inspect the Step Functions execution in `eu-west-1`:
   - State machine: `vf-build-video` (`live`) / `vf-dev-build-video` (`dev`).
3. Inspect CloudWatch logs for the failing layer Lambda (`vf-[dev-]production-<layer>`).
4. Once root cause is fixed, retry the build:
   ```bash
   npx tsx packages/testing/cli/vf.ts call POST /videos/<videoId>/retry --stage <dev|live> --service production
   ```
   - `retry` starts a new attempt (`<videoId>-<attempt>`) and passes `resumeFrom` when `failure.step` is one of `research`, `script`, `planScenes`, `assets`, `finalize`, `manifest`, or `render`.
   - Any missing or unrecognized `resumeFrom` is routed by `ResumeRouter` to `LoadContext`.
   - `buildGenerateAssets` checks S3 with `HeadObject` before generating each scene image/TTS and skips objects that already exist, recording costs per asset with an idempotent upsert keyed by asset key so retries do not double-charge.

## Stuck Render Workers or Queue Backlog

See [docs/RENDER-FLEET.md](RENDER-FLEET.md) for the full lease/attempt model, S3 layout, alarms, AMI build steps, and IAM verification (`npm run verify:fleet-iam -- --stage dev`).

One-time Spot service-linked role command (per AWS account):

```bash
aws iam create-service-linked-role --aws-service-name spot.amazonaws.com
```

### How the Render Fleet Works

- **Workflow integration**: `PrepareRender` writes a `queued` `RenderJob` record (`buildEnqueueRender`), then the `Render` state sends `{ taskToken, jobId, videoId, manifestKey }` directly to SQS via `arn:aws:states:::sqs:sendMessage.waitForTaskToken` (`TimeoutSeconds: 7200`, `HeartbeatSeconds: 300`, `Catch` -> `MarkFailed`). The worker enforces a hard per-render deadline via `RENDER_MAX_SECONDS` (default `5400`s) and sends heartbeats + extends SQS visibility to 900s every 60s.
- **Launch template & safe launch**: `RenderWorkerLaunchTemplate` omits `imageId` so initial pre-AMI deploys succeed with the `"unconfigured"` `String` sentinel in `/vf/<stage>/production/render-ami-id`; it enforces IMDSv2 and terminates on shutdown. `launchRenderWorker` refuses to launch while the AMI param is `"unconfigured"`, passes `ImageId` from SSM and idempotent `ClientToken = "render-<jobId>"` (`"render-<jobId>-od"` on Spot fallback) to `RunInstances`, sets `InstanceInitiatedShutdownBehavior: "terminate"`, and tags `vf:role=render-worker`, `vf:launchedAt`, and `vf:stage=<stage>`. Spot fallback triggers only on `InsufficientInstanceCapacity`, `MaxSpotInstanceCountExceeded`, `SpotMaxPriceTooLow`, or `Server.SpotInstanceCapacity`.
- **Worker environment bootstrap**: Before enabling launches, configure the worker runtime with `RENDER_QUEUE_URL`, `ASSETS_BUCKET`, and `RENDER_JOB_TABLE_NAME` (plus optional `RENDER_MAX_SECONDS`, default `5400`) via the AMI environment or `RenderWorkerLaunchTemplate` `userData`.
- **Scaler (`FleetScaler`, `rate(1 minute)`)**: Reads live SQS depth (`ApproximateNumberOfMessages` + `ApproximateNumberOfMessagesNotVisible`) and counts `pending`/`running` EC2 instances via `DescribeInstances` filtered by `vf:role=render-worker` and `vf:stage=<stage>` (not from a DynamoDB `FLEET` item). Launches 1 worker when the fleet is empty and queue depth > 0, and scales up when `queueDepth / runningCount > 6`, strictly capped at `min(/vf/<stage>/render/max-workers, /vf/<stage>/render/max-instances, MAX_RENDER_INSTANCES)` (default hard cap `2`).
- **Reaper (`FleetReaper`, `rate(5 minutes)`)**: Terminates only EC2 instances tagged `vf:role=render-worker` (and `vf:stage=<stage>`) that are older than **3 hours**, or running **> 15 minutes** with an empty SQS queue and no `queued`/`running` `RenderJob` record. Its `ec2:TerminateInstances` IAM permission is conditioned on `ec2:ResourceTag/vf:role = render-worker`. Untagged or non-worker instances are never touched.

### Manual Kill-Switch (`MAX_RENDER_INSTANCES=0`)

To immediately prevent the scaler from launching any new render instances:

```bash
aws ssm put-parameter --profile benjamin --region eu-west-1 --type String --overwrite \
  --name /vf/<stage>/render/max-instances --value 0
```

To restore normal scaling (default hard cap `2`):

```bash
aws ssm put-parameter --profile benjamin --region eu-west-1 --type String --overwrite \
  --name /vf/<stage>/render/max-instances --value 2
```

### Troubleshooting

1. Check queue depth:
   ```bash
   npx tsx packages/testing/cli/vf.ts call GET /render/fleet --stage <dev|live> --service production
   ```
   (For the authoritative running instance list, use `aws ec2 describe-instances` below rather than relying on the legacy `FLEET` DynamoDB item.)
2. If alarm `vf-<stage>-render-stuck` fires (message age > 30 minutes) or `vf-<stage>-render-dlq-visible` fires:
   - Check `vf-<stage>-render-dlq` in SQS for poison messages (max 3 receives; `RenderDlqHandler` marks the job failed and fails the Step Functions task token).
   - List running/pending render workers tagged `vf:role=render-worker` and `vf:stage=<stage>`:
     ```bash
     aws ec2 describe-instances --profile benjamin --region eu-west-1 \
       --filters "Name=tag:vf:role,Values=render-worker" "Name=tag:vf:stage,Values=<stage>" "Name=instance-state-name,Values=pending,running"
     ```
   - `FleetReaper` terminates stuck instances automatically after 3 hours (or 15 minutes when idle). To stop new launches while investigating, trip the kill-switch above (`max-instances=0`).

## Unimplemented Integrations (`501 NotImplemented`)

- **Google Drive archive (`drive.uploadFromS3`)**: Backed by `uploadFromS3Fixture`. On `dev` it returns a synthetic fixture marked `source: "fixture"`. On `live` it throws `NotImplementedError` and the handler returns HTTP `501` (`"Drive archive not implemented"`). `scripts/link-drive.ts` only prints manual setup instructions.
- **YouTube OAuth link/callback**: Outside fixture mode on `dev`, `completeLink` returns `501 NOT_IMPLEMENTED` without consuming the OAuth state record.
- **YouTube metrics sync**: Outside `YOUTUBE_FIXTURE=1` fixture mode, `syncChannelMetrics` returns `NotImplementedError` (`501`) rather than silently reporting `{ synced: false }`.
- **Stub render output guard**: `approveVideoUseCase` rejects with `Conflict("video contains stub render output")` if the manifest or render artifact contains `VF_RENDER_STUB_MP4`.

## User Model Catalog and OpenRouter Keys

See [04 Data](superpowers/specs/video-farm/04-data-and-events.md) and [05 API](superpowers/specs/video-farm/05-api-and-pipelines.md) for the tables, routes and resolution order.

**Deploy order.** The permissions boundary must be applied first (the `bootstrap-ci` job does this; before a manual deploy run `scripts/bootstrapCi/index.ts`, see [CI-IAM](CI-IAM.md)). `channels` must be deployed before `pitches` and `production`, which read its new SSM parameters.

**Verify on `dev` after the boundary is applied.** KMS access for `SecureString` under the boundary is not verified yet, so save a key and read it back (`read -rs` keeps the key out of shell history):

```bash
read -rs OPENROUTER_KEY
npm run vf -- call PUT /me/openrouter-key "{\"apiKey\":\"$OPENROUTER_KEY\"}" --stage dev --service channels
npm run vf -- call GET /me/openrouter-key --stage dev --service channels
unset OPENROUTER_KEY
```

Both calls must return `200`, and the second must show `configured: true`. An access error on either points at KMS or the boundary.

**Common cases.**
- A step or `GET /channels/{id}/models` fails with `Selected model "..." is missing from your catalog or disabled`: re-enable it with `PUT /models/catalog`, or select another with `PUT /me/models`.
- A `voice` step fails after changing the speech model: the model probably does not support the channel's `voiceId` (default `onyx`). Change the voice in the bible or select another model.
- A replaced or compromised user key: revoke it at OpenRouter, then `PUT` the new one. Warm Lambdas may use the old one for up to 5 minutes.
- `GET /models` and the channel override do not list image-only or speech models (this predates the catalog); add those through `PUT /models/catalog`.

## Auth Lockout (`PreAuthentication failed`)

1. Confirm your email is present in SSM `/vf/<stage>/auth/allowed-emails`:
   ```bash
   aws ssm get-parameter --profile benjamin --region eu-west-1 --name /vf/<stage>/auth/allowed-emails
   ```
2. On `live`, ensure the list has **exactly one** email (checked by `npm run test:smoke -- --stage live`).

## Suspected Compromise

1. **Immediately revoke the owner session and disable sign-in** using the revocation script:
   ```bash
   AWS_REGION=eu-west-1 npx tsx scripts/revokeOwner/index.ts --stage <dev|live> --email <owner-email>
   ```
   This runs three idempotent steps in order: `AdminDisableUser`, `AdminUserGlobalSignOut`, and overwriting `/vf/<stage>/auth/allowed-emails` with `"unconfigured@example.com"`. If any step fails, the script continues running the remaining steps and prints which succeeded and which failed (exiting with code `1`).
2. **Why clearing `/vf/<stage>/auth/allowed-emails` alone is not enough**: Cognito's `PreAuthentication` Lambda trigger does **not** run on refresh token grants. A stolen 30-day refresh token will continue minting fresh access tokens until you disable the user and execute `AdminUserGlobalSignOut` (already-issued access tokens remain valid up to 60 minutes).
3. **Rotate the OpenRouter API key**:
   - Immediately revoke the compromised key in the OpenRouter dashboard and create a replacement key with a strict credit limit.
   - Overwrite the SSM `SecureString` parameter:
     ```bash
     aws ssm put-parameter --region eu-west-1 --type SecureString --overwrite \
       --name /vf/<stage>/openrouter/api-key --value "<new-openrouter-key>"
     ```
   - Infrastructure Lambdas read `/vf/<stage>/openrouter/api-key` at runtime with an in-memory cache; once the old key is revoked at OpenRouter, any cached value fails immediately.
4. **Halt EC2 render launches** if active abuse is suspected by setting `/vf/<stage>/render/max-instances` to `0` (see Manual Kill-Switch above).
5. **Re-enable access only after recovery**: reset the owner's password via `AdminSetUserPassword`, re-enable the user (`AdminEnableUser`), re-enroll TOTP MFA (`scripts/enrollMfa/index.ts --stage live`), and restore `/vf/<stage>/auth/allowed-emails`.

## Rollback

- **Code**: redeploy a previous commit via GitHub Actions `workflow_dispatch` (passes through `dev` first; there is no manual approval gate).
- **Data**: `live` DynamoDB tables have PITR enabled and `live` S3 bucket has versioning enabled. Never delete a `live` stack.
