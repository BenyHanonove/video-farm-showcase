# Render Machine Guide

Owner-facing reference for operating, verifying, and building the single EC2 render machine of each stage.

## One Machine

Each stage has at most one render machine (on demand, about $0.155 an hour; its stopped disk costs about $2.60 a month). It renders one video at a time; other jobs wait in the queue. Nothing watches it on a timer. It is driven by two events, which share the logic in `infrastructure/jobs/renderMachine.job.ts`:

1. **Workflow `Render` state**, which invokes the `RenderRequest` Lambda (`request/request.handler.ts`). It starts the machine first and queues the job only after that. No machine: create it from the launch template. Stopped: start it. Pending or running: nothing. Still stopping: fail, and the workflow retries. No image configured or kill switch on: the video fails at once with that reason.
2. **EC2 "stopped" notification** (EventBridge), handled by the `RenderMachine` Lambda. If a job is still waiting or in flight, and the settings allow it, start the machine again.

- **Idle stop:** after 15 minutes with no job the worker exits and the machine stops (it is not terminated).
- **Restart limit:** the "stopped" path restarts at most 4 times in an hour. After that the machine stays off and the Lambda errors (alarm `vf-<stage>-render-machine-errors`). The count is a tag on the machine, so replacing the machine resets it.
- **8 hour limit:** systemd stops the worker after 8 hours of running and the machine shuts down. A frozen operating system is not covered.
- **Failed boot:** the machine shuts down after 5 minutes.
- **Replacement:** if the image ID or launch template version differs from the machine's tags, the stopped machine is terminated and a new one is created at its next start.
- **Deploys:** a deploy does not touch a running machine. New worker code and launch template changes reach it at its next start.
- **Removing the stack:** the machine is not managed by the deploy. Terminate it by hand before removing the stack.

The first real stop and start has not been tried on AWS yet; check it: one render starts the machine, a second video soon after reuses it, and it shows `stopped` about 15 minutes after the last job.

**Queued jobs after a block:** after setting `max-instances` back to `1`, or after the restart limit was reached, queued jobs do not start by themselves. Create a new video, or start the machine by hand (instance id as in [Settings](#settings)):

```bash
aws ec2 start-instances --region eu-west-1 --instance-ids <instance id>
```

## Moving from the Old Fleet

1. Deploy when no build is running. Otherwise those videos must be retried from `render`.
2. Terminate every old `render-worker` instance by hand before sending the first video. Old instances terminate instead of stopping, so no event fires for them.

## Lease & Attempt Model

- `RenderRequest` writes the `RenderJob` row and sends `taskToken`, `jobId`, `videoId` and `manifestKey` to the queue `vf-<stage>-render` (`maxReceiveCount: 5`). The `Render` state has no `HeartbeatSeconds` and times out after 4 hours, because a job may wait behind another.
- Workers atomically claim each `RenderJob` with `markJobRunning` using a **5-minute lease** (`LEASE_MS = 5 * 60_000`) and increment `attempts` (`ADD attempts :one`).
- While ffmpeg runs, the worker renews the lease and SQS visibility timeout. Losing the lease aborts ffmpeg immediately.
- A retry of the `Render` state has a new task token, which replaces the one in the `RenderJob` row. The worker drops a message whose token is not the row's, and records or reports no result for it: the newer message does that.
- Duplicate messages for `done`, `failed`, or `missing` jobs are deleted cleanly. Jobs exceeding `MAX_RENDER_ATTEMPTS = 3` are marked failed and removed from the queue.
- Superseded jobs (whose `attempt` does not match the active Video row) exit via `SupersededRenderJobError` without overwriting newer builds.
- `RenderJob` rows carry an `expiresAt` DynamoDB TTL attribute.

## S3 Layout Used by the Worker

- **Inputs** (`work/<channelId>/<videoId>/...` in the `videos` bucket): presigned GET URLs from `vf-[dev-]videos-render` (`render.inputs`), renewed after 45 minutes or when one is refused.
- **Worker bundle and background music** (the render bucket, `vf-<stage>-render-assets-<account-id>`): `worker/main.mjs` and `music/*.mp3` (`s3:GetObject`, and `s3:ListBucket` for the `music/` prefix only).
- **Output** (`videos/<channelId>/<videoId>/render/final.mp4` in the `videos` bucket): one presigned PUT URL (`render.outputUrl`).
- The worker has no `dynamodb:PutItem` permission and no S3 permission on the `videos` bucket.

## Background Music

Videos render without music until you add MP3 files (at most 25 MB each) directly under `music/` in the stage's render bucket, with the AWS console or:

```bash
aws s3 cp track.mp3 s3://vf-<stage>-render-assets-<account-id>/music/ --region eu-west-1
```

One track is picked per video from its id (retries pick the same one), looped to the video length, mixed quietly under the narration and faded out. Use only music you are licensed to publish. A file that cannot be read is skipped and the video renders without music. The final sound is normalized to -14 LUFS with or without music.

## Alarms

| Alarm | Trigger | Action |
|---|---|---|
| `vf-<stage>-render-dlq-visible` | >= 1 message in `vf-<stage>-render-dlq` | Inspect DLQ message and `RenderDlqHandler` logs; fix root cause before retrying the video build. |
| `vf-<stage>-render-stuck` | Oldest SQS message > 30 minutes | Can fire while jobs simply wait in line. Check that the machine is running and working, and check `render/max-instances`. |
| `vf-<stage>-render-request-errors` | `RenderRequest` Lambda error | Read its logs: missing image, kill switch, machine still stopping (the workflow retries), or an AWS refusal. |
| `vf-<stage>-render-machine-errors` | `RenderMachine` Lambda error | Read its logs: restart limit or an AWS refusal. On a restart loop, check the machine's system log (exit code `78` = invalid `/etc/vf-worker.env`). |
| `vf-<stage>-render-dlqhandler-errors` | `RenderDlqHandler` Lambda error | Read its logs. |

## Settings

Under `/vf/<stage>/render/`:

- `max-instances` (default `1`): the kill switch. `0` blocks every start; any positive whole number allows the one machine. A malformed value counts as `0`.
- `instance-type` (default `c7g.xlarge`; `c7g.xlarge` or `c7g.2xlarge`). A change applies when the machine is next replaced.

The image ID is in `/vf/<stage>/render/ami-id`. Storing a new one needs no redeploy.

The kill switch does not stop a running machine, which keeps taking jobs. Stop it by hand:

```bash
aws ssm put-parameter --region eu-west-1 --name /vf/<stage>/render/max-instances --type String --overwrite --value 0
aws ec2 describe-instances --region eu-west-1 --filters "Name=tag:vf:role,Values=render-worker" "Name=tag:vf:stage,Values=<stage>"
aws ec2 stop-instances --region eu-west-1 --instance-ids <instance id>
```

Set the value back to `1` to allow starts again. Jobs already queued then wait for a new video or a manual `start-instances` (see [One Machine](#one-machine)).

## Worker Bundle & AMI Build

- The AMI holds only Node 24, ffmpeg + ffprobe, `DejaVuSans.ttf`, user `vfworker` and the systemd unit. Versions and checksums are pinned at the top of `scripts/buildRenderAmi/setup.sh`.
- Every deploy publishes the worker to `s3://vf-<stage>-render-assets-<account-id>/worker/main.mjs`; the machine downloads it at every start, so code changes need no new AMI.

Build the AMI once (and again only when `setup.sh` changes):

1. EC2, Launch instance: Amazon Linux 2023 arm64, `c7g.medium`, default VPC, no key pair, "User data" = contents of `scripts/buildRenderAmi/setup.sh`.
2. Wait until the instance stops by itself. If it keeps running, setup failed: read the system log for `VF SETUP FAILED`, then terminate the instance.
3. Create an image from the stopped instance; when it is `available`, terminate the instance.
4. Store the AMI ID per stage: `aws ssm put-parameter --region eu-west-1 --name /vf/<stage>/render/ami-id --type String --overwrite --value ami-...`

`npx tsx scripts/buildRenderAmi/index.ts --stage <dev|live>` prints the same steps.

## Dev IAM Verification (`F64`)

After the first `dev` deploy, run:

```bash
AWS_PROFILE=<profile> npm run verify:fleet-iam -- --stage dev
```

It prints a Markdown table. Any `FAIL` row must be fixed before rendering.
