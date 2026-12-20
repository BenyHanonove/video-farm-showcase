# `vf-channels` Service Workflow

`services/channels` manages YouTube channel records, AI-generated channel bibles, bible revisions/approval, and the per-channel/per-step model settings registry.

```mermaid
flowchart TD
    Admin["Admin User (Cognito JWT, ADMIN group)"]
    Health["GET /health\n(public, no downstream call)"]

    Admin --> Health
    Admin --> API["channels API Lambda"]

    subgraph Routes["HTTP Routes"]
        R1["POST /channels\n(create channel)"]
        R2["GET /channels\nGET /channels/{id}"]
        R3["POST /channels/{id}/bible/generate\n(202 Accepted)"]
        R4["POST /channels/{id}/bible/comment\n(202 Accepted)"]
        R5["PUT /channels/{id}/bible\n(manual edit)"]
        R6["POST /channels/{id}/bible/approve"]
        R7["GET /models\nGET /channels/{id}/models\nPUT /channels/{id}/models/{step}"]
    end

    API --> R1 & R2 & R3 & R4 & R5 & R6 & R7

    R1 & R2 & R5 & R6 & R7 --> App["application Lambda"]
    R3 & R4 --> AppAsync["application Lambda\n(mark generating + dispatch job)"]
    AppAsync -- "channels.job.requested" --> EB["EventBridge Bus"]
    EB -- "async invoke (IAM)" --> API
    API -- "job.detail.op" --> App

    App --> Dom["domain Lambda\n(validate name, ChannelBible,\ncap revisions to 10, model steps)"]
    App --> Inf["infrastructure Lambda"]

    subgraph Infra["Infrastructure Ops"]
        ChDB[("DynamoDB: Channel Table\n(PK: owner, SK: id)")]
        ModDB[("DynamoDB: ModelSetting Table")]
        OR["OpenRouter / Mock Provider\n(generate / revise bible)"]
    end

    Inf --> ChDB
    Inf --> ModDB
    Inf --> OR
    App -- "on approveBible:\nchannel.bible.approved" --> EB
```
