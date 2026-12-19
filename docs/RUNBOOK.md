# Video Farm Operational Runbook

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

## Auth Lockout (`PreAuthentication failed`)

1. Confirm your email is present in SSM `/vf/<stage>/auth/allowed-emails`:
   ```bash
   aws ssm get-parameter --profile benjamin --region eu-west-1 --name /vf/<stage>/auth/allowed-emails
   ```
2. On `live`, ensure the list has **exactly one** email (checked by `npm run test:smoke -- --stage live`).

## Rollback

- **Code**: redeploy a previous commit via GitHub Actions `workflow_dispatch` (passes through `dev` and manual approval gate).
- **Data**: `live` DynamoDB tables have PITR enabled and `live` S3 bucket has versioning enabled. Never delete a `live` stack.
