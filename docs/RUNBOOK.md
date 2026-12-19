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

1. Check live queue depth and running instances:
   ```bash
   npx tsx packages/testing/cli/vf.ts call GET /render/fleet --stage <dev|live> --service production
   ```
2. If alarm `vf-<stage>-render-stuck` fires (message age > 2 hours):
   - Check `vf-<stage>-render-dlq` in SQS for poison messages (max 3 receives).
   - List running workers tagged `vf:stage=<stage>` and terminate any running > 4 hours:
     ```bash
     aws ec2 describe-instances --profile benjamin --region eu-west-1 \
       --filters "Name=tag:vf:stage,Values=<stage>" "Name=instance-state-name,Values=running"
     ```

## Auth Lockout (`PreAuthentication failed`)

1. Confirm your email is present in SSM `/vf/<stage>/auth/allowed-emails`:
   ```bash
   aws ssm get-parameter --profile benjamin --region eu-west-1 --name /vf/<stage>/auth/allowed-emails
   ```
2. On `live`, ensure the list has **exactly one** email (checked by `npm run test:smoke -- --stage live`).

## Rollback

- **Code**: redeploy a previous commit via GitHub Actions `workflow_dispatch` (passes through `dev` and manual approval gate).
- **Data**: `live` DynamoDB tables have PITR enabled and `live` S3 bucket has versioning enabled. Never delete a `live` stack.
