# Render Fleet Guide

Owner-facing reference for operating, verifying, and building the EC2 render worker fleet.

## Lease & Attempt Model

- Step Functions enqueues a render message to `vf-<stage>-render` (`maxReceiveCount: 5`) with `taskToken`, `jobId`, `manifestKey`, and `attempt`. There is no `HeartbeatSeconds` timeout on the `Render` state so queued jobs never die waiting for a worker.
- Workers atomically claim each `RenderJob` with `markJobRunning` using a **5-minute lease** (`LEASE_MS = 5 * 60_000`) and increment `attempts` (`ADD attempts :one`).
- While ffmpeg runs, the worker renews the lease and SQS visibility timeout. Losing the lease aborts ffmpeg immediately.
- Duplicate messages for `done`, `failed`, or `missing` jobs are deleted cleanly. Jobs exceeding `MAX_RENDER_ATTEMPTS = 3` are marked failed and dead-lettered.
- Superseded jobs (whose `attempt` does not match the active Video row) exit via `SupersededRenderJobError` without overwriting newer builds.
- `RenderJob` rows carry an `expiresAt` DynamoDB TTL attribute.

## S3 Layout Used by the Worker

- **Read-only inputs:** `work/<channelId>/<videoId>/...` (`s3:GetObject` only).
- **Write-only outputs:** `videos/<channelId>/<videoId>/render/final.mp4` (`s3:PutObject` and `s3:AbortMultipartUpload` only).
- The worker has no `dynamodb:PutItem` permission and cannot read `videos/*` or write to `work/*`.

## Alarms

| Alarm | Trigger | Action |
|---|---|---|
| `vf-<stage>-render-dlq-visible` | >= 1 message in `vf-<stage>-render-dlq` | Inspect DLQ message and `RenderDlqHandler` logs; fix root cause before retrying the video build. |
| `vf-<stage>-render-stuck` | Oldest SQS message > 30 minutes | Check running EC2 workers tagged `vf:role=render-worker` and `vf:stage=<stage>`, and check `render/max-instances`. |
| `vf-<stage>-render-launch-storm` | > 3 workers launched in 15 minutes | Worker is likely crash-looping on boot (exit code `78` = invalid `/etc/vf-worker.env` config). Trip kill-switch `/vf/<stage>/render/max-instances = 0` and inspect console logs. |
| `vf-<stage>-render-instances-high` | Running instances > `MAX_RENDER_INSTANCES` | Verify `FleetReaper` logs and check for stuck or untagged instances. |

## SSM Fleet Configuration Knobs

All knobs live under `/vf/<stage>/render/`:

- `max-workers` (default `1`) and `max-instances` (default `2`; set to `0` to halt launches immediately).
- `instance-type` (default `c7g.xlarge`; must be in `ALLOWED_INSTANCE_TYPES`).
- `use-spot` (`false` on `dev`, `true` on `live`).

## One-Time Spot Service-Linked Role

Before enabling Spot launches in a new AWS account:

```bash
aws iam create-service-linked-role --aws-service-name spot.amazonaws.com
```

If absent, the fleet falls back to on-demand and logs a warning naming `AuthFailure.ServiceLinkedRole`.

## Worker Bundle & AMI Build

- The AMI holds only Node 24, ffmpeg + ffprobe, `DejaVuSans.ttf`, user `vfworker` and the systemd unit. Versions and checksums are pinned at the top of `scripts/buildRenderAmi/setup.sh`.
- Every deploy publishes the worker to `s3://<assets bucket>/worker/main.mjs`; each instance downloads it at boot, so code changes need no new AMI.

Build the AMI once (and again only when `setup.sh` changes):

1. EC2, Launch instance: Amazon Linux 2023 arm64, `c7g.medium`, default VPC, no key pair, "User data" = contents of `scripts/buildRenderAmi/setup.sh`.
2. Wait until the instance stops by itself. If it keeps running, setup failed: read the system log for `VF SETUP FAILED`, then terminate the instance.
3. Create an image from the stopped instance; when it is `available`, terminate the instance.
4. Store the AMI ID per stage: `aws ssm put-parameter --region eu-west-1 --name /vf/<stage>/production/render-ami-id --type String --overwrite --value ami-...`

`npx tsx scripts/buildRenderAmi/index.ts --stage <dev|live>` prints the same steps.

## Dev IAM Verification (`F64`)

After the first `dev` deploy, run:

```bash
AWS_PROFILE=<profile> npm run verify:fleet-iam -- --stage dev
```

It prints a Markdown table and the `AWSServiceRoleForEC2Spot` status. Any `FAIL` row must be fixed before rendering.
