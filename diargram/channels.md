# `vf-channels` Service Workflow

`services/channels` manages YouTube channels, AI-generated channel bibles, bible approvals, and per-step AI model overrides.

## 1. Synchronous Request Flow (CQRS)

```mermaid
flowchart LR
    Admin(["Admin JWT"]) --> API["api/index.ts\n(routes/src/*.ts)"]

    API -- "GET" --> Q["application/queries/\nchannel/*, model/*"]
    API -- "POST / PUT" --> C["application/commands/\nchannel/*, bible/*, model/*"]

    C --> DOM["domain/index.ts\nbible/ channel/ model/"]
    Q --> R["infrastructure/\n{channel,model}/read.repository.ts"]
    C --> W["infrastructure/\n{channel,model}/write.repository.ts"]

    R & W --> DB[("DynamoDB\nChannel & ModelSetting")]
    C -- "bible.approve" --> EB["EventBridge\nchannel.bible.approved"]

    classDef api fill:#1e3a5f,stroke:#60a5fa,color:#fff
    classDef app fill:#065f46,stroke:#34d399,color:#fff
    classDef dom fill:#581c87,stroke:#c084fc,color:#fff
    classDef inf fill:#78350f,stroke:#fbbf24,color:#fff
    class Admin,API api
    class Q,C app
    class DOM dom
    class R,W,DB,EB inf
```

---

## 2. Async Bible Generation / Revision Flow

```mermaid
sequenceDiagram
    actor Admin
    participant API as api/index.ts
    participant Cmd as commands/bible/
    participant EB as EventBridge
    participant Job as jobs/bible/
    participant AI as infrastructure/ai/ai.ops.ts
    participant DB as Channel Table

    Admin->>API: POST /channels/{id}/bible/generate (or /comment)
    API->>Cmd: bible.generate / bible.revise
    Cmd->>DB: Mark bibleStatus = "generating"
    Cmd->>EB: Emit channels.job.requested
    API-->>Admin: 202 Accepted
    EB->>API: Async invoke (IAM)
    API->>Job: bible.generate.job / bible.revise.job
    Job->>AI: Generate / revise bible (OpenRouter or Mock)
    Job->>DB: Save bible + revision (capped at 10)
```

---

## 3. HTTP Routes & Handlers

| Method & Path | Route File (`api/routes/src/`) | Application Handler |
| --- | --- | --- |
| `GET /health` | `health.get.ts` (public) | None (returns `{ status: "ok", stage }`) |
| `POST /channels` | `channel.post.ts` | `commands/channel/channel.create.ts` |
| `GET /channels` | `channels.get.ts` | `queries/channel/channel.list.ts` |
| `GET /channels/:id` | `channel.get.ts` | `queries/channel/channel.get.ts` |
| `POST /channels/:id/bible/generate` | `bibleGenerate.post.ts` | `commands/bible/bible.generate.ts` → `jobs/bible/bible.generate.job.ts` |
| `POST /channels/:id/bible/comment` | `bibleComment.post.ts` | `commands/bible/bible.revise.ts` → `jobs/bible/bible.revise.job.ts` |
| `PUT /channels/:id/bible` | `bible.put.ts` | `commands/bible/bible.edit.ts` |
| `POST /channels/:id/bible/approve` | `bibleApprove.post.ts` | `commands/bible/bible.approve.ts` |
| `GET /models` | `models.get.ts` | `queries/model/models.list.ts` |
| `GET /channels/:id/models` | `channelModels.get.ts` | `queries/model/model.get.ts` |
| `PUT /channels/:id/models/:step` | `channelModel.put.ts` | `commands/model/model.set.ts` |
