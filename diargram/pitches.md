# `vf-pitches` Service Workflow

`services/pitches` generates cheap pitch cards (title, brief, concept thumbnail), supports owner comments/revisions, and emits `pitch.approved` to kick off video production, using Zod DTOs (`domain/contracts.ts`), typed DynamoDB ORM models, and strict CQRS read/write separation.

```mermaid
flowchart TD
    Admin["Admin User (Cognito JWT, ADMIN group)"]
    Admin --> API["pitches API Lambda\n(parseInputDto / validateOutputDto)"]

    subgraph Routes["HTTP Routes (Zod Request/Response DTOs)"]
        R1["POST /channels/{channelId}/pitches/generate\n(202 Accepted, GeneratePitchesRequestSchema)"]
        R2["GET /pitches?status&channelId&limit\nGET /pitches/{id} (PitchDtoSchema.strict)"]
        R3["POST /pitches/{id}/comment\n(202 Accepted, CommentPitchRequestSchema)"]
        R4["POST /pitches/batch (BatchPitchesRequestSchema)"]
        R5["POST /pitches/{id}/approve"]
        R6["POST /pitches/{id}/reject"]
    end

    API --> R1 & R2 & R3 & R4 & R5 & R6

    R1 & R3 --> AppAsync["application/commands.ts\n(dispatch async job)"]
    AppAsync -- "pitches.job.requested" --> EB["EventBridge Bus"]
    EB -- "async invoke (IAM)" --> API
    API -- "job.detail.op" --> AppC

    R2 --> AppQ["application/queries.ts\n(read-only)"]
    R4 & R5 & R6 --> AppC["application/commands.ts"]
    AppQ & AppC --> Dom["domain Lambda\n(contracts.ts: Zod DTOs + PitchTableSchema,\npitch validation & state transitions)"]
    AppQ --> InfR["infrastructure/pitch-read-repo.ts\n(DynamoReadModel)"]
    AppC --> InfW["infrastructure/pitch-write-repo.ts\n(DynamoWriteModel + ai-ops)"]

    subgraph Infra["Infrastructure (CQRS Split)"]
        DB[("DynamoDB: Pitch Table\n(PitchTableSchema: channelId, id,\nGSI byStatus: owner, statusCreatedAt)")]
        OR["OpenRouter / Mock Provider\n(pitch text & concept thumbnail)"]
        S3["S3 Assets Bucket\n(concept thumbnails)"]
    end

    InfR -. "read (validated)" .-> DB
    InfW -. "write (validated pre-write)" .-> DB
    InfW --> OR
    InfW --> S3

    R5 -- "on approve:\npitch.approved" --> EB
    EB -. "triggers startBuild" .-> Prod["vf-production"]
```
