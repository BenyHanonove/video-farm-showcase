# Architecture Diagrams

## Services and Calls

Solid arrows are direct Lambda invokes (the full list is `SERVICE_CALLS`); dotted arrows are events.

```mermaid
flowchart LR
  channels --> account
  channels --> ai
  channels --> styles
  pitches --> account
  pitches --> ai
  pitches --> styles
  pitches --> channels
  videos --> account
  videos --> ai
  videos --> styles
  videos --> channels
  videos --> pitches
  videos --> render
  render --> videos
  ai --> channels
  styles --> channels
  youtube --> channels
  pitches -. pitch.approved .-> videos
```

| Service | Responsibility |
| --- | --- |
| `core` | Cognito, shared HTTP API and authorizer, event bus, alerts, budget |
| `account` | User settings, OpenRouter key, Google Drive link and archive |
| `ai` | Model catalog and selections, custom prompts |
| `styles` | Art styles |
| `channels` | Channels and their bibles |
| `pitches` | Idea generation, revision, approval |
| `videos` | The build state machine, costs, review |
| `render` | Render queue and EC2 machine |
| `youtube` | Account link and analytics |

## Build and Render

```mermaid
sequenceDiagram
  participant SF as videos state machine
  participant RR as render request
  participant Q as SQS
  participant W as EC2 worker
  SF->>RR: render.request with task token
  RR->>RR: start the machine
  RR->>Q: queue the job
  W->>Q: receive
  W->>W: fetch inputs, run FFmpeg, upload
  W->>SF: SendTaskSuccess
```

## Layers Inside a Service

```mermaid
flowchart LR
  API[api routes] --> APP[application commands and queries]
  APP --> DOM[domain rules and schemas]
  APP --> INF[infrastructure repositories]
  INF --> DB[(DynamoDB)]
```
