# `vf-production` Service Workflow

`services/production` orchestrates the end-to-end video build pipeline using Step Functions, an on-demand EC2 FFmpeg render fleet, SQS (`waitForTaskToken`), DLQ handling, the human review loop, Zod DTOs (`domain/contracts.ts`), typed DynamoDB ORM models (`VideoTableSchema`, `RenderJobTableSchema`), and strict CQRS read/write separation.

## 1. API, Triggers & Scheduled Jobs

```mermaid
flowchart TD
    EB["EventBridge: pitch.approved"] --> API["production API Lambda\n(parseInputDto / validateOutputDto)"]
    Admin["Admin User (Cognito JWT, ADMIN)"] --> API

    subgraph Routes["HTTP Routes (Zod Request/Response DTOs)"]
        R1["GET /videos, GET /videos/{id}\nGET /costs, GET /render/fleet\n(VideoDtoSchema.strict)"]
        R2["POST /videos/{id}/retry\n(RetryVideoRequestSchema)"]
        R3["POST /videos/{id}/approve\n(ApproveRejectVideoRequestSchema)"]
        R4["POST /videos/{id}/changes\n(ChangesRequestSchema)"]
        R5["POST /videos/{id}/reject\nPOST /videos/{id}/mark-published\n(MarkPublishedRequestSchema)"]
    end

    API --> R1 & R2 & R3 & R4 & R5
    R1 --> AppQ["application/queries.ts\n(read-only)"]
    R2 & R3 & R4 & R5 --> AppC["application/commands.ts"]
    AppQ --> InfR["infrastructure/video-read-repo.ts\n(DynamoReadModel)"]
    AppC --> InfW["infrastructure/video-write-repo.ts\n(DynamoWriteModel + build-ops)"]

    InfW -- "StartExecution\nname = videoId-attempt" --> SFN["Step Functions:\nBuildVideoStateMachine"]
    InfR -. "read (validated)" .-> VDB[("DynamoDB: Video Table\n(VideoTableSchema: channelId, id)")]
    InfW -. "write (validated pre-write)" .-> VDB
    InfW -. "owned writes" .-> JDB[("DynamoDB: RenderJob Table\n(RenderJobTableSchema: id)")]
    InfW -. "read-only cross-service\n(DynamoReadModel)" .-> CrossDB[("VF-Channel / VF-Pitch")]
    InfW -- "Drive archive in live:\n501 NotImplementedError" --> Drive["drive-ops\n(uploadFromS3Fixture)"]

    subgraph Schedules["Scheduled Guardrail Lambdas"]
        Rec["BuildReconciler\n(rate 10 min)\nmarks stranded queued videos\n> 10m with no executionArn failed"]
        Scaler["FleetScaler\n(rate 1 min)\nreads SQS depth & EC2 tags;\nenforces MAX_RENDER_INSTANCES;\nemits RunningRenderInstances metric"]
        Reaper["FleetReaper\n(rate 5 min)\nterminates tagged workers\n> 3h or idle > 15m"]
    end

    Rec --> VDB
    Scaler --> SQS["RenderQueue"]
    Scaler --> EC2["EC2 Render Fleet"]
    Reaper --> SQS
    Reaper --> JDB
    Reaper --> EC2
```

## 2. Step Functions Build Pipeline (`TimeoutSeconds: 21600` / 6h)

Every Task state uses `TimeoutSeconds = Lambda timeout + 30s`, `LAMBDA_RETRY` (`FULL` jitter, transient AWS errors only — never `States.TaskFailed` / `States.ALL`), and `Catch States.ALL -> MarkFailed`. `MarkFailed` has its own retry and catches into `MarkFailedTerminated` (`Fail`).

```mermaid
flowchart TD
    Start(["StartExecution\n(videoId-attempt)"]) --> Router{"ResumeRouter\n(Choice on $.resumeFrom)"}

    Router -- "default / missing" --> LoadContext
    Router -- "research" --> Research
    Router -- "script" --> Script
    Router -- "planScenes" --> PlanScenes
    Router -- "assets" --> Assets
    Router -- "finalize" --> Finalize
    Router -- "manifest" --> BuildManifest
    Router -- "render" --> PrepareRender

    LoadContext --> Research
    Research --> Script
    Script --> PlanScenes
    PlanScenes --> Assets["Assets\n(HeadObject skip if exists,\nconcurrency 3, keyed cost upsert)"]
    Assets --> Finalize
    Finalize --> BuildManifest
    BuildManifest --> PrepareRender["PrepareRender\n(creates queued RenderJob;\nResultSelector -> $.render.jobId/manifestKey)"]
    PrepareRender --> Render["Render\n(sqs:sendMessage.waitForTaskToken\nTimeout 7200s, Heartbeat 300s)"]
    Render -- "SendTaskSuccess" --> MarkReady["MarkReady"]
    MarkReady --> Done(["SUCCEEDED"])

    LoadContext & Research & Script & PlanScenes & Assets & Finalize & BuildManifest & PrepareRender & Render & MarkReady -. "Catch States.ALL" .-> MarkFailed["MarkFailed\n(sanitizes cause, max 1000 chars,\nno stack traces)"]
    MarkFailed --> FailedEnd(["Job marked failed"])
    MarkFailed -. "Catch States.ALL" .-> Term["MarkFailedTerminated\n(Fail state)"]
```

## 3. EC2 Render Worker & DLQ Lifecycle

```mermaid
flowchart TD
    SQS["RenderQueue (SQS)"] -- "receiveMessage\n(withRetry, cap 30s)" --> Parse{"parseRenderMessage"}
    Parse -- "invalid JSON / missing fields" --> DelBad["log error + deleteMessage"]
    Parse -- "valid" --> Claim{"markJobRunning\n(conditional: queued OR\nrunning by same workerId)"}

    Claim -- "claimed: false" --> Skip["skip without deleting"]
    Claim -- "claimed: true" --> HB["Heartbeat loop (60s):\nSendTaskHeartbeat +\nChangeMessageVisibility(900s)"]

    HB --> FFmpeg["runFfmpeg\n(RENDER_MAX_SECONDS=5400,\nSIGTERM -> 5s -> SIGKILL)"]
    FFmpeg -- "success" --> Upload["Streamed S3 Upload\n(@aws-sdk/lib-storage)"]
    Upload --> MarkDone["markDone"]
    MarkDone --> TaskOK["SendTaskSuccess\n(swallows terminal token errors;\nnever flips done -> failed)"]
    TaskOK --> DelOK["deleteMessage"]

    FFmpeg -- "SIGTERM / IMDSv2 Spot Interrupt" --> Release["releaseJobClaim\n(status=queued, REMOVE workerId)"]
    Release --> Requeue["requeueMessage\n(visibility = 0)"]

    FFmpeg -- "error / TimeoutError" --> FailPath["markFailed +\nSendTaskFailure +\ndeleteMessage\n(each wrapped in try/catch)"]

    SQS -- "max receives exceeded" --> DLQ["Render DLQ"]
    DLQ --> DLQAlarm["CloudWatch Alarm -> vf-alerts"]
    DLQ --> DLQLambda["dlq-handler Lambda\n(markFailed + SendTaskFailure:\nRenderDeadLettered)"]
```
