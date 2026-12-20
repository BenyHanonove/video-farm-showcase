# `vf-pitches` Service Workflow

`services/pitches` generates cheap pitch cards (title, brief, concept thumbnail), supports owner comments/revisions, and emits `pitch.approved` to kick off video production.

```mermaid
flowchart TD
    Admin["Admin User (Cognito JWT, ADMIN group)"]
    Admin --> API["pitches API Lambda"]

    subgraph Routes["HTTP Routes"]
        R1["POST /channels/{channelId}/pitches/generate\n(202 Accepted)"]
        R2["GET /pitches?status&channelId&limit\nGET /pitches/{id}"]
        R3["POST /pitches/{id}/comment\n(202 Accepted)"]
        R4["POST /pitches/batch"]
        R5["POST /pitches/{id}/approve"]
        R6["POST /pitches/{id}/reject"]
    end

    API --> R1 & R2 & R3 & R4 & R5 & R6

    R1 & R3 --> AppAsync["application Lambda\n(dispatch async job)"]
    AppAsync -- "pitches.job.requested" --> EB["EventBridge Bus"]
    EB -- "async invoke (IAM)" --> API
    API -- "job.detail.op" --> App

    R2 & R4 & R5 & R6 --> App["application Lambda"]
    App --> Dom["domain Lambda\n(pitch validation & state transitions)"]
    App --> Inf["infrastructure Lambda"]

    subgraph Infra["Infrastructure Ops"]
        DB[("DynamoDB: Pitch Table")]
        OR["OpenRouter / Mock Provider\n(pitch text & concept thumbnail)"]
        S3["S3 Assets Bucket\n(concept thumbnails)"]
    end

    Inf --> DB
    Inf --> OR
    Inf --> S3

    R5 -- "on approve:\npitch.approved" --> EB
    EB -. "triggers startBuild" .-> Prod["vf-production"]
```
