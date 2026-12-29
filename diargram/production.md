# `vf-videos` and `vf-render` Service Workflows

> Split in the 9-service refactor: `services/videos` owns the Step Functions build pipeline, cost tracking, and video review loop; `services/render` owns the EC2 FFmpeg render machine, SQS/DLQ, and worker bundle.

Previously `services/production` built videos end-to-end via Step Functions, rendered them one at a time on a single stop/start EC2 FFmpeg machine, and managed the human review loop.

## 1. Entry Points, CQRS & Jobs

```mermaid
flowchart LR
    EB["EventBridge\npitch.approved"] --> API["api/index.ts\n(routes/src/*.ts)"]
    Admin(["Admin JWT"]) --> API

    API -- "GET" --> Q["application/queries/\ncosts/ fleet/ video/"]
    API -- "POST" --> C["application/commands/\nbuild/ video/"]

    Q --> R["infrastructure/video/\nread.repository.ts"]
    C --> W["infrastructure/video/\nwrite.repository.ts + build/"]

    R & W --> DB[("DynamoDB\nVideo & RenderJob")]
    W -- "StartExecution" --> SFN["Step Functions\nBuildVideoStateMachine"]

    classDef api fill:#1e3a5f,stroke:#60a5fa,color:#fff
    classDef app fill:#065f46,stroke:#34d399,color:#fff
    classDef inf fill:#78350f,stroke:#fbbf24,color:#fff
    class EB,Admin,API api
    class Q,C app
    class R,W,DB,SFN inf
```

**Job Lambdas (`infrastructure/jobs/`):**
- `reconciler.job.ts` (`rate 10m`): marks stranded queued videos (`> 10m` with no `executionArn`) failed.
- `renderMachine.job.ts` (events only, no timer): starts the render machine again when EC2 reports it stopped with jobs still queued (at most 4 restarts an hour). `request/request.handler.ts` uses the same logic to create, start or replace it before it queues a job.

---

## 2. Step Functions Build Pipeline (10h Timeout)

Every task retries transient AWS errors with `FULL` jitter and catches all failures into `MarkFailed`, except `Archive`: a Drive problem never fails a finished video.

```mermaid
flowchart LR
    Start(["Start\nvideoId-attempt"]) --> Router{"ResumeRouter\n($.resumeFrom)"}
    Router --> S1["1. LoadContext"]
    S1 --> S2["2. Research"]
    S2 --> S3["3. Script"]
    S3 --> S4["4. PlanScenes"]
    S4 --> S5["5. Assets Map\n(idempotent S3; waits and\nrechecks while a clip runs)"]
    S5 --> S6["6. Finalize"]
    S6 --> S7["7. BuildManifest"]
    S7 --> S8["8. Render\n(render-request Lambda: start machine,\nqueue job; waits for TaskToken)"]
    S8 --> S9["9. MarkReady"]
    S9 --> S10["10. Archive\n(Drive; repeats while pending)"]
    S10 -- "done, skipped or failed" --> Done(["SUCCEEDED"])

    S1 & S5 & S8 -. "on any error" .-> Fail["MarkFailed\n(sanitized <= 1000 chars)"]

    classDef step fill:#1f2937,stroke:#60a5fa,color:#fff
    classDef ok fill:#065f46,stroke:#34d399,color:#fff
    classDef bad fill:#7f1d1d,stroke:#f87171,color:#fff
    class S1,S2,S3,S4,S5,S6,S7,S8,S9,S10 step
    class Done ok
    class Fail bad
```

---

## 3. EC2 Render Worker & DLQ Lifecycle

```mermaid
flowchart LR
    SQS["RenderQueue\n(SQS)"] --> Claim{"Claim Job\n(RenderJob)"}
    Claim -- "claimed" --> Run["FFmpeg Render\n+ 60s Heartbeat"]
    Run -- "ok" --> Up["Presigned upload to S3\n+ SendTaskSuccess"]
    Run -- "SIGTERM" --> Req["Release Claim\n+ Requeue"]
    Run -- "error / timeout" --> Err["markFailed\n+ SendTaskFailure"]
    SQS -- "empty for 15 min" --> Off["Worker exits\nMachine stops"]
    SQS -- "max receives" --> DLQ["Render DLQ"] --> DLQFn["dlq/dlq.handler.ts\n(RenderDeadLettered)"]

    classDef ok fill:#065f46,stroke:#34d399,color:#fff
    classDef warn fill:#78350f,stroke:#fbbf24,color:#fff
    classDef bad fill:#7f1d1d,stroke:#f87171,color:#fff
    class Up ok
    class Req warn
    class Err,DLQ,DLQFn bad
```

---

## 4. HTTP Routes & Handlers

| Method & Path | Route File (`api/routes/src/`) | Application Handler |
| --- | --- | --- |
| `GET /videos` | `videos.get.ts` | `queries/video/videos.list.ts` |
| `GET /videos/:id` | `video.get.ts` | `queries/video/video.get.ts` |
| `GET /costs` | `costs.get.ts` | `queries/costs/costs.get.ts` |
| `GET /render/fleet` | `renderFleet.get.ts` | `queries/fleet/fleet.get.ts` |
| `POST /videos/:id/retry` | `videoRetry.post.ts` | `commands/video/video.retry.ts` |
| `POST /videos/:id/approve` | `videoApprove.post.ts` | `commands/video/video.approve.ts` |
| `POST /videos/:id/changes` | `videoChanges.post.ts` | `commands/video/video.requestChanges.ts` |
| `POST /videos/:id/reject` | `videoReject.post.ts` | `commands/video/video.reject.ts` |
| `POST /videos/:id/mark-published` | `videoMarkPublished.post.ts` | `commands/video/video.publish.ts` |
| `POST /videos/:id/archive` | `videoArchive.post.ts` | `commands/video/video.archive.ts` (async job) |
