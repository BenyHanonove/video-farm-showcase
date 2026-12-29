# `vf-pitches` Service Workflow

`services/pitches` generates video pitch cards (title, brief, concept thumbnail), supports owner revisions and batch actions, and emits `pitch.approved` to start video builds in `vf-videos`.

## 1. Synchronous Request Flow (CQRS)

```mermaid
flowchart LR
    Admin(["Admin JWT"]) --> API["api/index.ts\n(routes/src/*.ts)"]

    API -- "GET" --> Q["application/queries/\npitch/*, pitches/*"]
    API -- "POST" --> C["application/commands/\npitch/*, pitches/*"]

    Q --> R["infrastructure/pitch/\nread.repository.ts"]
    C --> W["infrastructure/pitch/\nwrite.repository.ts"]

    R & W --> DB[("DynamoDB\nPitch Table + byStatus GSI")]
    C -- "pitch.approve" --> EB["EventBridge\npitch.approved"]
    EB -. "starts build" .-> Videos["vf-videos"]

    classDef api fill:#1e3a5f,stroke:#60a5fa,color:#fff
    classDef app fill:#065f46,stroke:#34d399,color:#fff
    classDef inf fill:#78350f,stroke:#fbbf24,color:#fff
    class Admin,API api
    class Q,C app
    class R,W,DB,EB,Videos inf
```

---

## 2. Async Pitch Generation & Revision Flow

```mermaid
sequenceDiagram
    actor Admin
    participant API as api/index.ts
    participant Cmd as commands/
    participant EB as EventBridge
    participant Job as jobs/
    participant Dom as domain/
    participant AI as infrastructure/ai/ai.ops.ts
    participant Store as Pitch Table + S3

    Admin->>API: POST /channels/{id}/pitches/generate (or /pitches/{id}/comment)
    API->>Cmd: pitches.generate / pitch.comment
    Cmd->>Store: Create placeholders / set revising
    Cmd->>EB: Emit pitches.job.requested
    API-->>Admin: 202 Accepted
    EB->>API: Async invoke (IAM)
    API->>Job: generatePitches.job / revisePitch.job
    Job->>AI: Generate candidates / revision + concept thumb
    Job->>Dom: Dedupe against existing & banned topics
    Job->>Store: Save thumb to S3 & pitch to DynamoDB
```

---

## 3. HTTP Routes & Handlers

| Method & Path | Route File (`api/routes/src/`) | Application Handler |
| --- | --- | --- |
| `POST /channels/:channelId/pitches/generate` | `pitchesGenerate.post.ts` | `commands/pitches/pitches.generate.ts` → `jobs/generatePitches.job.ts` |
| `GET /pitches` | `pitches.get.ts` | `queries/pitches/pitches.list.ts` |
| `GET /pitches/:id` | `pitch.get.ts` | `queries/pitch/pitch.get.ts` |
| `POST /pitches/:id/comment` | `pitchComment.post.ts` | `commands/pitch/pitch.comment.ts` → `jobs/revisePitch.job.ts` |
| `POST /pitches/:id/approve` | `pitchApprove.post.ts` | `commands/pitch/pitch.approve.ts` |
| `POST /pitches/:id/reject` | `pitchReject.post.ts` | `commands/pitch/pitch.reject.ts` |
| `POST /pitches/batch` | `pitchesBatch.post.ts` | `commands/pitches/pitches.batch.ts` |
