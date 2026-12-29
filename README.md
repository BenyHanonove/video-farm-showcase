# Video Farm Backend

Backend-only serverless system that produces narrated, illustrated long-form YouTube videos across multiple channels for a single owner.

## Architecture

9 independent SST v4 apps deployed in order (`core account ai styles channels pitches videos render youtube`) to `eu-west-1` (`dev` and `live` stages), sharing one HTTP API (`/vf/<stage>/api/url`):

1. `services/core` (`vf-core`) — Cognito single-user pool + `auth-guard` Lambda triggers, shared HTTP API + JWT authorizer (`/vf/<stage>/api/url`), EventBridge bus + 30-day archive, AWS Budget + SNS alerts, SSM defaults.
2. `services/account` (`vf-account`) — user settings, OpenRouter key management (`/vf-secrets/<stage>/users/<userId>/openrouter-key`), Google Drive OAuth link/credentials and Drive archive.
3. `services/ai` (`vf-ai`) — model catalog, user model selections, per-channel model overrides, custom prompts, and AI generation/resolution (`VF-*-Ai-*` tables).
4. `services/styles` (`vf-styles`) — reusable art styles library (`VF-*-Styles-Style`), required when creating a channel.
5. `services/channels` (`vf-channels`) — 4-layer service (`api -> application -> infrastructure/domain`) for channels and bibles (`VF-*-Channels-Channel`).
6. `services/pitches` (`vf-pitches`) — 4-layer service for pitch generation with Jaccard dedupe, concept thumbnails, revise loop, approve/reject/batch (`VF-*-Pitches-*` tables and own assets bucket).
7. `services/videos` (`vf-videos`) — 4-layer service with Step Functions build state machine (its `Render` state invokes `vf-[dev-]render-request` with `waitForTaskToken`), cost tracking, and video review loop (`VF-*-Videos-*` tables and own assets bucket).
8. `services/render` (`vf-render`) — single EC2 render machine (`SQS`, `RenderJob`, `LaunchTemplate`, event-driven `RenderMachine` Lambda, DLQ handler, worker bundle, own assets bucket).
9. `services/youtube` (`vf-youtube`) — 4-layer service for YouTube OAuth link/callback and metric sync (fixture mode via `YOUTUBE_FIXTURE=1` on `dev`; returns `501 NotImplemented` in `live` / outside fixture mode), daily metrics, and summary leaderboard (`VF-*-Youtube-*`).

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
npm run test:models -- --stage dev
npm run pipeline
```

## Manual Steps (Owner Checklist)

1. **OWNER ACTION — GitHub repo & environments**:
   - Configure `dev` and `production` environments with **deployment branches = `main` only**.
   - Configure `production` with yourself as required reviewer ("prevent self-review" off); leave `dev` without required reviewers.
   - Enable branch protection on `main` requiring `CI / verify` and CODEOWNERS review.
   - Scope any `dev`-only secrets to the `dev` environment rather than the repository level.
   - Rollback policy: never roll back by dispatching an old SHA; rollback is always a forward-fix (or `git revert`) commit merged to `main`.
2. **OWNER ACTION — CI/CD OIDC bootstrap & variables**:
   ```bash
   AWS_PROFILE=<your-admin-profile> AWS_REGION=eu-west-1 GITHUB_REPO=<owner/repo> AWS_ACCOUNT_ID=<account-id> \
     npx tsx scripts/bootstrapCi/index.ts
   ```
   - Save printed `AWS_ROLE_DEV` (`gha-vf-dev`) and `AWS_ROLE_LIVE` (`gha-vf-live`) as GitHub repository variables, and set repository variable `ALERT_EMAIL` (used by `deploy-live` for AWS Budget and CloudWatch alarm notifications).
   - No `E2E_EMAIL` or `E2E_PASSWORD` secrets are needed: dev lifecycle tests create ephemeral `e2e-*@example.com` Cognito users, temporarily append them to `/vf/dev/auth/allowed-emails`, and delete them plus restore the allowlist in teardown (`npm run clean:dev` also sweeps any stale ephemeral users older than 1 hour).
   - After the first bootstrap, verify that manually dispatching `deploy.yml` from a non-`main` branch cannot assume `gha-vf-dev` or `gha-vf-live` (see [docs/CI-IAM.md](docs/CI-IAM.md)).
3. **OWNER ACTION — Create your user & enroll TOTP MFA (per stage, after `vf-core` deploys)**:
   ```bash
   AWS_PROFILE=<your-admin-profile> AWS_REGION=eu-west-1 USER_POOL_ID=<from /vf/<stage>/cognito/user-pool-id> \
     npx tsx scripts/createAdmin/index.ts
   aws ssm put-parameter --profile <your-admin-profile> --region eu-west-1 --type String --overwrite \
     --name /vf/<stage>/auth/allowed-emails --value "<your-email>"
   ```
   On `live`, enroll your authenticator app in TOTP MFA (recommended; self-service password recovery is disabled via `admin_only`). The deploy does not check users. `allowed-emails` accepts a comma-separated list:
   ```bash
   AWS_REGION=eu-west-1 npx tsx scripts/enrollMfa/index.ts --stage live
   ```
4. **OWNER ACTION — Alerts, monthly budget, and SNS confirmation**:
   - Set `ALERT_EMAIL` in the deploy environment (`ALERT_EMAIL` is required on `live`, optional on `dev`) and optionally override the monthly AWS Budget limit via `BUDGET_MONTHLY_USD` (positive decimal up to `10000`; defaults to `150` USD on `live`, `20` USD on `dev`; redeploy `vf-core` to change). Alerts fire at 50%/80%/100% ACTUAL and 100% FORECASTED spend.
   - **Confirm SNS subscriptions**: after `vf-core` deploys, AWS SNS sends confirmation emails for `vf-<stage>-alerts` and `vf-<stage>-budget-alerts` to `ALERT_EMAIL`. Subscriptions stay pending and deliver no alerts until you click both confirmation links.
5. **OWNER ACTION — OpenRouter API key, spend cap, live model defaults, and OAuth secrets (per stage)**:
   - In the OpenRouter dashboard, set a strict **OpenRouter credit limit** on the API key (OpenRouter spend is outside AWS Budgets).
   - Store the OpenRouter key as an SSM `SecureString` (read at runtime by infrastructure Lambdas only; never placed in Lambda env vars or Pulumi state):
     ```bash
     aws ssm put-parameter --profile <your-admin-profile> --region eu-west-1 --type SecureString --overwrite \
       --name /vf/<stage>/openrouter/api-key --value "<your-openrouter-key>"
     ```
   - To use your own key and models instead, call `PUT /me/openrouter-key` (`DELETE` removes it), `POST /models/catalog` and `PUT /me/models`; they are stored in AWS and need no deploy.
   - Video spend is capped per video (default $8, or $20 for clips and mixed; an SSM value in `/vf/<stage>/limits/video-max-usd` or `video-max-usd-clips` overrides it). The cap counts the video's whole history, so raise it before rebuilding a video that is near it. Continue a failed video with retry, not by approving the pitch again.
   - To set stage-wide defaults, supply a JSON file mapping all 11 pipeline steps to non-mock `openrouter` models and apply it with:
     ```bash
     AWS_REGION=eu-west-1 npx tsx scripts/setModelDefaults/index.ts --stage live --file <live-defaults.json>
     ```
   - OAuth secrets (when Google OAuth integration is enabled):
     ```bash
     npx sst secret set GoogleOAuthClientId <id> --stage <dev|live>
     npx sst secret set GoogleOAuthClientSecret <secret> --stage <dev|live>
     ```
6. **OWNER ACTION — Render Worker AMI (before enabling real EC2 rendering)**:
   ```bash
   npx tsx scripts/buildRenderAmi/index.ts --stage <dev|live>
   ```
   `scripts/buildRenderAmi/index.ts` is an **instruction-only** script that prints the manual AMI build steps. Until `/vf/<stage>/render/ami-id` is set to a real AMI ID (no longer `"unconfigured"`), a video fails at the `Render` step with a clear message. That step invokes `vf-[dev-]render-request` with `waitForTaskToken`, which starts the machine and then queues the job. One machine per stage starts when a video needs rendering and stops after 15 minutes with no job. To block starts, set `/vf/<stage>/render/max-instances` to `0` (see [docs/RENDER-FLEET.md](docs/RENDER-FLEET.md)).
7. **OWNER ACTION — Google Drive archive & YouTube linking**:
   - In Google Cloud Console: create a project, enable the Google Drive API, publish the OAuth consent screen (in testing mode the link expires after 7 days) and create an OAuth client of type **Web application**. Add the redirect URI that the **Google Drive** card on the dashboard's Settings page shows (`<dashboard address>/dashboard/settings`; each address you open the dashboard from needs its own entry).
   - On that card, enter the client id and secret and press **Connect**. **Replace** links again with the stored client in one click, or with a new client if you fill in the fields. **Disconnect** revokes the access at Google and deletes the stored credentials.
   - The credentials are an encrypted SSM parameter of your user (`/vf-secrets/<stage>/users/<userId>/google-drive`). They are never returned or logged. Scope is `drive.file` only: the app sees only the files it created.
   - Link Drive only after all services of the stage are deployed.
   - While Drive is not linked the archive is skipped. Finished videos are archived automatically, and the dashboard's **Archive to Drive** button on the Videos page (or `POST /videos/{id}/archive`) runs it again. If the logs report that the Drive link expired, press **Replace**.
   - YouTube OAuth link/callback and metric sync (`POST /channels/{channelId}/youtube/link`, redirect URI = `<api-url>/youtube/oauth/callback` where `<api-url>` is `/vf/<stage>/api/url`) are **not implemented in `live`** and return `501 NotImplemented` outside `YOUTUBE_FIXTURE=1` fixture mode on `dev`.
8. **OWNER ACTION — Publish**: once a video has real render output (videos carrying the `VF_RENDER_STUB_MP4` marker cannot be approved), upload the approved video to YouTube manually, then call `POST /videos/{id}/mark-published`.
9. **OWNER ACTION (optional) — Background music**: upload licensed MP3 files to `music/` in each stage's render bucket (`vf-<stage>-render-assets-<account-id>`) (see [docs/RENDER-FLEET.md](docs/RENDER-FLEET.md#background-music)). Without them videos render without music.
10. **OWNER ACTION (optional) — Hosted dashboard (CORS)**: browser calls from another origin are off by default. To allow them, set the GitHub variable `WEB_ORIGINS` to a comma-separated list, for example `https://dashboard.example.com`, and run the deploy workflow.
    - Each entry is `https://host[:port]`, or `http://localhost[:port]`. A wildcard, a path or a missing scheme fails the deploy.
    - Set it on the `dev` or `production` GitHub environment to use a different list per stage.
    - A deploy from your computer (`npm run deploy:stage`, `npm run pipeline`) reads `WEB_ORIGINS` from the shell. Without it, that deploy removes CORS from the stage.

See [docs/RUNBOOK.md](docs/RUNBOOK.md) for incident recovery.
