# Video Farm Operational Runbook

## Failed Video Builds

1. Inspect video state and failure details:
   ```bash
   npx tsx packages/testing/cli/vf.cli.ts call GET /videos/<videoId> --stage <dev|live>
   ```
2. Inspect the Step Functions execution in `eu-west-1`:
   - State machine: `vf-build-video` (`live`) / `vf-dev-build-video` (`dev`).
3. Inspect CloudWatch logs for the failing layer Lambda (`vf-[dev-]videos-<layer>` or `vf-[dev-]render-<layer>`).
4. Once root cause is fixed, retry the build:
   ```bash
   npx tsx packages/testing/cli/vf.cli.ts call POST /videos/<videoId>/retry --stage <dev|live>
   ```
   - `retry` starts a new attempt (`<videoId>-<attempt>`) and passes `resumeFrom` when `failure.step` is one of `research`, `script`, `planScenes`, `assets`, `finalize`, `manifest`, or `render`. A `reconciler` failure (for example a workflow timeout) resumes from `assets` when the scene list exists.
   - Any missing or unrecognized `resumeFrom` is routed by `ResumeRouter` to `LoadContext`.
   - `buildGenerateAssets` checks S3 with `HeadObject` before generating each scene image/TTS and skips objects that already exist, recording costs per asset with an idempotent upsert keyed by asset key so retries do not double-charge.

## Script Approval

With `/vf/<stage>/videos/script-approval` set to `on` (the default on `live`), a build stops as `awaiting_script_approval` before any image or audio is paid for and an email goes to the alerts topic. `off` (the default on `dev`, needed by its end-to-end tests) or a missing parameter lets builds run through. A deploy keeps the value you set.

## Video Spend Cap

A build stops with a `Policy` error when the video's recorded spend reaches the cap: $8, or $20 for clips and mixed. An SSM value in `/vf/<stage>/limits/video-max-usd` (or `video-max-usd-clips`) overrides the default, so an older value stays in effect until you change or delete it. The cap counts the video's whole history.

Costs marked `estimated` were not reported by the provider. Voice is estimated at $20 per 1M characters; the warning `OpenRouter speech cost unknown` in the `ai`/`videos` logs says why the lookup failed.

## Stuck Render Machine or Queue Backlog

See [docs/RENDER-FLEET.md](RENDER-FLEET.md) for how the single render machine starts and stops, the lease/attempt model, S3 layout, alarms, settings, the kill switch, AMI build steps, and IAM verification (`npm run verify:fleet-iam -- --stage dev`).

### Troubleshooting

1. Check queue depth:
   ```bash
   npx tsx packages/testing/cli/vf.cli.ts call GET /render/fleet --stage <dev|live>
   ```
   (For the machine's state, use `aws ec2 describe-instances` below.)
2. If alarm `vf-<stage>-render-stuck` fires (message age > 30 minutes) or `vf-<stage>-render-dlq-visible` fires:
   - Check `vf-<stage>-render-dlq` in SQS for poison messages (max 5 receives; `RenderDlqHandler` marks the job failed and fails the Step Functions task token).
   - `render-stuck` can fire while jobs simply wait in line behind another render.
   - Find the render machine, tagged `vf:role=render-worker` and `vf:stage=<stage>`:
     ```bash
     aws ec2 describe-instances --profile benjamin --region eu-west-1 \
       --filters "Name=tag:vf:role,Values=render-worker" "Name=tag:vf:stage,Values=<stage>"
     ```
   - The worker is stopped after 8 hours at most. To block starts while investigating, set `max-instances=0` and stop the machine by hand (see the kill switch in the render guide).

## Unimplemented Integrations (`501 NotImplemented`)

- **YouTube OAuth link/callback**: Outside fixture mode on `dev`, `completeLink` returns `501 NOT_IMPLEMENTED` without consuming the OAuth state record.
- **YouTube metrics sync**: Outside `YOUTUBE_FIXTURE=1` fixture mode, `syncChannelMetrics` returns `NotImplementedError` (`501`) rather than silently reporting `{ synced: false }`.
- **Stub render output guard**: `approveVideoUseCase` rejects with `Conflict("video contains stub render output")` if the manifest or render artifact contains `VF_RENDER_STUB_MP4`.

## Google Drive Archive

The owner links, replaces and unlinks Drive on the dashboard's Settings page (setup: [README](../README.md)).

- **`Google Drive link expired. Connect it again in the dashboard Settings.`** in the `videos` logs: Google no longer accepts the stored token. Press **Replace** on the Google Drive card, then run **Archive to Drive** for the videos that were missed. If it happens every 7 days, the OAuth consent screen is still in testing mode.
- **Google shows `redirect_uri_mismatch`:** the redirect URI on the card is not registered in the OAuth client.
- **`This Google Drive link was already used or has expired`:** a started link works once and for 10 minutes. Press **Connect** again.
- **`Could not store` or `Could not delete the Google Drive link`:** the permissions boundary is probably out of date. Run `scripts/bootstrapCi/index.ts`.

## User Model Catalog and OpenRouter Keys

See [04 Data](superpowers/specs/video-farm/04-data-and-events.md) and [05 API](superpowers/specs/video-farm/05-api-and-pipelines.md) for the tables, routes and resolution order.

**Deploy order.** The permissions boundaries must be applied first (the `bootstrap-ci` job does this; before a manual deploy run `scripts/bootstrapCi/index.ts`, see [CI-IAM](CI-IAM.md)). Services deploy in order: `core account ai styles channels pitches videos render youtube` (all share `/vf/<stage>/api/url`).

**Verify on `dev` after the boundary is applied.** KMS access for `SecureString` under the boundary is not verified yet, so save a key and read it back (`read -rs` keeps the key out of shell history):

```bash
read -rs OPENROUTER_KEY
npm run vf -- call PUT /me/openrouter-key "{\"apiKey\":\"$OPENROUTER_KEY\"}" --stage dev
npm run vf -- call GET /me/openrouter-key --stage dev
unset OPENROUTER_KEY
```

Both calls must return `200`, and the second must show `configured: true`. An access error on either points at KMS or the boundary.

**Common cases.**
- A step or `GET /channels/{id}/models` fails with `Selected model "..." is missing from your catalog or disabled`: re-enable it with `POST /models/catalog`, or select another with `PUT /me/models`.
- A `voice` step fails after changing the speech model: the model probably does not support the channel's `voiceId` (default `onyx`). Change the channel's voice (`PATCH /channels/{id}`, `voiceId`) or select another model.
- A replaced or compromised user key: revoke it at OpenRouter, then `PUT` the new one. Warm Lambdas may use the old one for up to 5 minutes.
- `GET /models` and the channel override do not list image-only or speech models (this predates the catalog); add those through `POST /models/catalog`.

## Auth Lockout (`PreAuthentication failed`)

1. Confirm your email is present in SSM `/vf/<stage>/auth/allowed-emails`:
   ```bash
   aws ssm get-parameter --profile benjamin --region eu-west-1 --name /vf/<stage>/auth/allowed-emails
   ```
2. The list may hold several comma-separated emails.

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
4. **Halt EC2 render launches** if active abuse is suspected by setting `/vf/<stage>/render/max-instances` to `0` (see the kill switch in the [render guide](RENDER-FLEET.md#settings)). This does not stop a running machine: stop it by hand.
5. **Re-enable access only after recovery**: reset the owner's password via `AdminSetUserPassword`, re-enable the user (`AdminEnableUser`), re-enroll TOTP MFA (`scripts/enrollMfa/index.ts --stage live`), and restore `/vf/<stage>/auth/allowed-emails`.

## Cutover to the Nine-Service Split

> [!WARNING]
> Deleting the old `live` tables and stacks **permanently deletes** existing `live` channel, pitch, video, and settings data. Confirm you accept losing that data before running any removal command.

> [!NOTE]
> Per SST v4 docs on `protect` and `removal`, removing a protected, retained `live` stage requires setting `protect: false` and `removal: "remove"`, deploying once so SST records the state change, and then running `sst remove`.

### Steps

1. **Accept data loss (owner confirmation)**
   - Confirm that deleting the current `live` channel, pitch, video, and settings data is accepted. It cannot be undone.

2. **Remove the old `insights` and `production` stacks and their protected, retained `live` tables**
   - In each legacy app's `sst.config.ts`, set `protect: false` and `removal: "remove"`, deploy once so SST records the state change, and then run `npx sst remove --stage <dev|live>`.
   - In AWS DynamoDB (`eu-west-1`), disable deletion protection on any retained old `live` tables (`VF-*` tables belonging to the old `channels`, `pitches`, `production`, and `insights` apps) and delete them explicitly once the stacks are gone.

3. **Run the CI bootstrap**
   ```bash
   npm run bootstrap:ci
   ```
   This updates `vf-ci-bootstrap` and `vf-ci-boundaries` so the deploy roles attach only the 9 per-service boundaries (`vf-boundary-<svc>`) and drop legacy `production` and `vf-ci-permissions-boundary` permissions. CloudFormation also tries to delete the old `vf-ci-permissions-boundary` policy here, but the `core`, `channels` and `pitches` roles still use it until step 4, so the deletion will probably fail and leave the policy behind. The update itself still finishes; step 4 removes the leftover.

4. **Merge to `main` and deploy**
   - Merging to `main` triggers `deploy.yml` (`bootstrap-ci` → `deploy-dev` → `deploy-live`), deploying all 9 services in order (`core account ai styles channels pitches videos render youtube`) behind the single HTTP API (`/vf/<stage>/api/url`).
   - After **both** stages are deployed, check whether the old boundary policy is still there and used by nothing:
     ```bash
     aws iam get-policy --policy-arn arn:aws:iam::<account-id>:policy/vf-ci-permissions-boundary
     aws iam list-entities-for-policy --policy-usage-filter PermissionsBoundary \
       --policy-arn arn:aws:iam::<account-id>:policy/vf-ci-permissions-boundary
     ```
     `NoSuchEntity` from the first command means it is already gone. If the second lists no roles, delete the policy by hand with your admin profile (first delete its non-default versions with `aws iam delete-policy-version`, if there are any). If it still lists roles, they belong to a stack that was not redeployed or removed: fix that first.
     ```bash
     aws iam delete-policy --policy-arn arn:aws:iam::<account-id>:policy/vf-ci-permissions-boundary
     ```

5. **Verify IAM isolation**
   ```bash
   npm run verify:service-iam -- --stage dev
   npm run verify:fleet-iam -- --stage dev
   ```
   Repeat for `live` as needed. Confirm no service role reaches another service's tables, bucket, queues, or parameters.

6. **Re-configure user data and secrets**
   - Re-enter your OpenRouter API key (`PUT /me/openrouter-key`).
   - Re-link Google Drive on the dashboard Settings page.
   - Re-create model catalog entries and selections (`POST /models/catalog`, `PUT /me/models`).
   - Re-create art styles (`POST /art-styles`) before re-creating channels (`POST /channels`, which now requires `artStyleId`).

7. **Re-configure render AMI, background music, and YouTube redirect URI**
   - Store the render worker AMI ID under the **new** SSM path:
     ```bash
     aws ssm put-parameter --region eu-west-1 --name /vf/<stage>/render/ami-id --type String --overwrite --value ami-...
     ```
   - Re-upload licensed background music MP3 files to `music/` in the `render` service's assets bucket (`vf-<stage>-render-assets-<account-id>`).
   - Fetch the single API URL from `/vf/<stage>/api/url` and update the authorized redirect URI in Google Cloud Console to `<api-url>/youtube/oauth/callback`.

## Rollback

- **Code**: redeploy a previous commit via GitHub Actions `workflow_dispatch` (passes through `dev`).
- **Data**: `live` DynamoDB tables have PITR enabled and `live` S3 bucket has versioning enabled. Never delete a `live` stack.
