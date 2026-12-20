# `vf-channels` Service Workflow

`services/channels` manages YouTube channel records, AI-generated channel bibles, bible revisions/approval, and the per-channel/per-step model settings registry, using Zod DTOs (`domain/contracts.ts`), typed DynamoDB ORM models, and strict CQRS read/write separation.

```mermaid
flowchart TD
    Admin["Admin User (Cognito JWT, ADMIN group)"]
    Health["GET /health\n(public, no downstream call)"]

    Admin --> Health
    Admin --> API["channels API Lambda\n(parseInputDto / validateOutputDto)"]

    subgraph Routes["HTTP Routes (Zod Request/Response DTOs)"]
        R1["POST /channels\n(CreateChannelRequestSchema)"]
        R2["GET /channels, GET /channels/{id}\n(ChannelDtoSchema.strict)"]
        R3["POST /channels/{id}/bible/generate\n(202 Accepted)"]
        R4["POST /channels/{id}/bible/comment\n(202 Accepted)"]
        R5["PUT /channels/{id}/bible\n(UpdateBibleRequestSchema)"]
        R6["POST /channels/{id}/bible/approve"]
        R7["GET /models, GET /channels/{id}/models\nPUT /channels/{id}/models/{step}\n(SetModelRequestSchema)"]
    end

    API --> R1 & R2 & R3 & R4 & R5 & R6 & R7

    R2 --> AppQ["application/queries.ts\n(read-only)"]
    R1 & R5 & R6 & R7 --> AppC["application/commands.ts"]
    R3 & R4 --> AppAsync["application/commands.ts\n(mark generating + dispatch job)"]
    AppAsync -- "channels.job.requested" --> EB["EventBridge Bus"]
    EB -- "async invoke (IAM)" --> API
    API -- "job.detail.op" --> AppC

    AppQ & AppC --> Dom["domain Lambda\n(contracts.ts: Zod DTOs + *TableSchema,\nvalidate rules, cap revisions to 10)"]
    AppQ --> InfR["infrastructure/*-read-repo.ts\n(DynamoReadModel)"]
    AppC --> InfW["infrastructure/*-write-repo.ts\n(DynamoWriteModel + ai-ops)"]

    subgraph Infra["Infrastructure (CQRS Split)"]
        ChDB[("DynamoDB: Channel Table\n(ChannelTableSchema: owner, id)")]
        ModDB[("DynamoDB: ModelSetting Table\n(ModelSettingTableSchema: channelId, step)")]
        OR["OpenRouter / Mock Provider\n(generate / revise bible)"]
    end

    InfR -. "read (validated)" .-> ChDB & ModDB
    InfW -. "write (validated pre-write)" .-> ChDB & ModDB
    InfW --> OR
    AppC -- "on approveBible:\nchannel.bible.approved" --> EB
```
