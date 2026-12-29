# Video Farm: Project Showcase

## What It Does

Video Farm runs several YouTube channels for one owner. It proposes video ideas, researches and writes the script, generates images and narration, renders the video and archives it, stopping for approval where judgment matters.

## Pipeline

```mermaid
flowchart LR
  P[Pitch] -->|approve| R[Research]
  R --> S[Script]
  S -->|approve| SC[Scene plan]
  SC --> M[Images and narration per scene]
  M --> V[Render]
  V --> REV[Review]
  REV --> DR[Drive archive]
```

## Cloud Architecture

```mermaid
flowchart TB
  W[Vue dashboard] --> API[Shared HTTP API with Cognito JWT]
  API --> SVC[account, ai, styles, channels, pitches, videos, youtube]
  SVC --> DB[(DynamoDB and S3 per service)]
  SVC --> BUS[EventBridge]
  SVC --> SFN[Step Functions build in videos]
  SFN -->|task token| RQ[render: SQS queue]
  RQ --> EC2[EC2 FFmpeg worker]
  SVC --> OR[OpenRouter models]
```

`core` owns the login, the API, the event bus and the alerts.

## Cost and Time

| Item | Estimated (8-minute video) | Measured |
| --- | --- | --- |
| Script (Claude Sonnet 5.6) | $0.40 | |
| 41 images (Seedream Flash) | $0.75 | |
| Narration, 7,500 characters (Inworld TTS 2) | $0.15 | |
| Render machine (`c7g.xlarge`, about $0.155 an hour) | a few cents | |
| Whole video | about $1.30 of AI | $0.29 for a 1-minute, images-only video |
| Approve to ready | | 10.5 minutes for that video, about 7 of them lost to a one-time AWS account setup issue |

The measured video was produced before the split into nine services. Prices are from the [model list](MODELS.md).

## Engineering Decisions and Trade-offs

- **Four layers and CQRS, enforced by a script.** More files per feature, in exchange for boundaries that do not erode.
- **One render machine instead of a fleet.** Jobs queue up; for a single owner that costs waiting time, not money.
- **Nine services.** For a solo project a modular monolith would ship faster. The split was chosen to practise isolated serverless services: separate deployments, data and permissions.
- **Invoke and events instead of shared tables.** Extra Lambda calls, but each service can change its storage alone.
- **What is not there yet.** YouTube publishing is manual, YouTube analytics run on fixtures only, and video quality is still being improved.
