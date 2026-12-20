# Video Farm Backend

Backend-only serverless system that produces narrated, illustrated long-form YouTube videos across multiple channels for a single owner.

## Architecture

5 independent SST v4 apps deployed in order to `eu-west-1` (`dev` and `live` stages):

1. `services/core` (`vf-core`) — Cognito single-user pool + `auth-guard` Lambda triggers, private S3 assets bucket, EventBridge bus + 30-day archive, AWS Budget + SNS alerts, SSM defaults.
2. `services/channels` (`vf-channels`) — 4-layer service (`api -> application -> infrastructure/domain`) for channels, bibles, and per-channel model settings.
3. `services/pitches` (`vf-pitches`) — 4-layer service for pitch generation with Jaccard dedupe, concept thumbnails, revise loop, approve/reject/batch.
4. `services/production` (`vf-production`) — 4-layer service with Step Functions build state machine (`PrepareRender` + SQS `waitForTaskToken` `Render` state), cost tracking, EC2 render fleet (`SQS`, `RenderJob`, `LaunchTemplate`, 1-minute `FleetScaler`, 5-minute `FleetReaper`, DLQ handler, worker bundle), Drive archive fixture helper (`uploadFromS3Fixture`; returns `501 NotImplemented` in `live`), and video review loop (blocks approval of `VF_RENDER_STUB_MP4` stub artifacts).
5. `services/insights` (`vf-insights`) — 4-layer service for YouTube OAuth link/callback and metric sync (fixture mode via `YOUTUBE_FIXTURE=1` on `dev`; returns `501 NotImplemented` in `live` / outside fixture mode), daily metrics, and summary leaderboard.

Shared workspace packages:
- `packages/shared` (`@vf/shared`) — layer contracts, errors, ULIDs, structured JSON logger, config types.
- `packages/runtime` (`@vf/runtime`) — `createLayerHandler`, `LambdaInvoker`, JWT claims parser, `RolesGuard`, HTTP response helpers.
- `packages/providers` (`@vf/providers`) — OpenRouter + deterministic mock adapters, 1-hour models catalog cache, prompt templates.

## Code Conventions

- Strict TypeScript, no `any`, no `console.*` in catch blocks (`logger.error(err)`).
- Always write short single-line `//` comments grouped by subject (including import groups and sections), matching **BarOps** (`BenyHanonove/BarOps`).
- Always use `@` path aliases (`@vf/shared`, `@vf/runtime`, `@vf/providers`, `@vf/<service>/*`).
- Folder structure, file naming (`<camelCaseBase>.<role>.ts`), layer and CQRS rules, and the pre-commit gate are documented in [CLAUDE.md](CLAUDE.md); `npm run layer-check` enforces them.

## Commands

```bash
npm run type-check
npm run lint
npm run layer-check
npm run secret-scan
npm test
npm run deploy:stage -- --stage dev
npm run test:e2e -- --stage dev
npm run test:smoke -- --stage live
npm run test:models -- --stage dev
npm run pipeline
```

## Manual Steps (Owner Checklist)

1. **GitHub repo & environments**: create the repo, configure `dev` and `production` environments (`production` with yourself as required reviewer, "prevent self-review" off), and branch protection on `main` requiring `CI / verify`.
2. **CI/CD OIDC bootstrap**:
   ```bash
   AWS_PROFILE=benjamin AWS_REGION=eu-west-1 GITHUB_REPO=<owner/repo> AWS_ACCOUNT_ID=<account-id> \
     npx tsx scripts/bootstrapCi/index.ts
   ```
   Save printed `AWS_ROLE_DEV` and `AWS_ROLE_LIVE` as GitHub repository variables; set `E2E_EMAIL` and `E2E_PASSWORD` as GitHub secrets.
3. **Create single admin user & enroll TOTP MFA (per stage, after `vf-core` deploys)**:
   ```bash
   AWS_PROFILE=benjamin AWS_REGION=eu-west-1 USER_POOL_ID=<from /vf/<stage>/cognito/user-pool-id> \
     npx tsx scripts/createAdmin/index.ts
   aws ssm put-parameter --profile benjamin --region eu-west-1 --type String --overwrite \
     --name /vf/<stage>/auth/allowed-emails --value "<your-email>"
   ```
   On `live`, immediately enroll your authenticator app in TOTP MFA (required by `npm run test:smoke -- --stage live`; self-service password recovery is disabled via `admin_only`):
   ```bash
   AWS_REGION=eu-west-1 npx tsx scripts/enrollMfa/index.ts --stage live
   ```
4. **Alerts, monthly budget, and SNS confirmation**:
   - Set `ALERT_EMAIL` in the deploy environment (`ALERT_EMAIL` is required on `live`, optional on `dev`) and optionally override the monthly AWS Budget limit via `BUDGET_MONTHLY_USD` (positive decimal up to `10000`; defaults to `150` USD on `live`, `20` USD on `dev`; redeploy `vf-core` to change). Alerts fire at 50%/80%/100% ACTUAL and 100% FORECASTED spend.
   - **Confirm SNS subscriptions**: after `vf-core` deploys, AWS SNS sends confirmation emails for `vf-<stage>-alerts` and `vf-<stage>-budget-alerts` to `ALERT_EMAIL`. Subscriptions stay pending and deliver no alerts until you click both confirmation links.
5. **OpenRouter API key, spend cap, and live model defaults (per stage)**:
   - In the OpenRouter dashboard, set a strict **OpenRouter credit limit** on the API key (OpenRouter spend is outside AWS Budgets).
   - Store the OpenRouter key as an SSM `SecureString` (read at runtime by infrastructure Lambdas only; never placed in Lambda env vars or Pulumi state):
     ```bash
     aws ssm put-parameter --profile benjamin --region eu-west-1 --type SecureString --overwrite \
       --name /vf/<stage>/openrouter/api-key --value "<your-openrouter-key>"
     ```
   - Before running `live` smoke tests or any real build, supply a JSON file mapping all 11 pipeline steps to non-mock `openrouter` models and apply it with:
     ```bash
     AWS_REGION=eu-west-1 npx tsx scripts/setModelDefaults/index.ts --stage live --file <live-defaults.json>
     ```
   - OAuth secrets (when Google OAuth integration is enabled):
     ```bash
     npx sst secret set GoogleOAuthClientId <id> --stage <dev|live>
     npx sst secret set GoogleOAuthClientSecret <secret> --stage <dev|live>
     ```
6. **Render Worker AMI (before enabling real EC2 rendering)**:
   ```bash
   npx tsx scripts/buildRenderAmi/index.ts --stage <dev|live>
   ```
   `scripts/buildRenderAmi/index.ts` is an **instruction-only** script that prints the manual AMI build steps. Until `/vf/<stage>/production/render-ami-id` is set to a real AMI ID (no longer `"unconfigured"`), `launchRenderWorker` refuses to launch instances and `FleetScaler` safely skips launches. The build state machine dispatches renders via `PrepareRender` + SQS `waitForTaskToken` `Render` (no `RenderStub`). The fleet scales up via `FleetScaler` (`rate(1 minute)`, counting live EC2 instances tagged `vf:role=render-worker`, capped at `MAX_RENDER_INSTANCES` / `/vf/<stage>/render/max-instances`, default `2`) and cleans up stuck or idle workers via `FleetReaper` (`rate(5 minutes)`, 3h max age / 15m idle). To halt new launches immediately, set `/vf/<stage>/render/max-instances` to `0` (see [docs/RUNBOOK.md](docs/RUNBOOK.md)).
7. **Google Drive archive & YouTube linking (not yet implemented in `live`)**:
   ```bash
   npx tsx scripts/linkDrive/index.ts --stage <dev|live>
   ```
   `scripts/linkDrive/index.ts` is an **instruction-only** script that prints the manual Google Cloud / Secrets Manager setup steps. Drive archiving (`drive.uploadFromS3` / `uploadFromS3Fixture`) is **not implemented in `live`** and returns `501 NotImplemented` (`"Drive archive not implemented"`); `dev` returns a fixture payload marked `source: "fixture"`. YouTube OAuth link/callback and metric sync (`POST /channels/{channelId}/youtube/link`, redirect URI = `<insights-api-url>/youtube/oauth/callback`) are likewise **not implemented in `live`** and return `501 NotImplemented` outside `YOUTUBE_FIXTURE=1` fixture mode on `dev`.
8. **Publish**: once a video has real render output (videos carrying the `VF_RENDER_STUB_MP4` marker cannot be approved), upload the approved video to YouTube manually, then call `POST /videos/{id}/mark-published`.

See [docs/RUNBOOK.md](docs/RUNBOOK.md) for incident recovery.
