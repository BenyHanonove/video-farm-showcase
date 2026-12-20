# Video Farm — Service Workflow Diagrams

This folder contains Mermaid workflow diagrams for the entire Video Farm backend and each of its 5 SST microservices. Open any `.md` file in VS Code, GitHub, or any Mermaid-compatible viewer to see the rendered diagrams.

## Diagram Index

| File | Service | What it covers |
|---|---|---|
| [core.md](./core.md) | `vf-core` | Shared Cognito auth guard, S3 assets bucket, EventBridge bus, SNS `vf-alerts`, budget alerts, SSM defaults |
| [channels.md](./channels.md) | `vf-channels` | Channel CRUD, async EventBridge bible generation/revision, bible approval, per-step model registry |
| [pitches.md](./pitches.md) | `vf-pitches` | Pitch generation, comment revision loop, batch/approve/reject, `pitch.approved` trigger |
| [production.md](./production.md) | `vf-production` | Step Functions build pipeline (`ResumeRouter` → `Render` → `MarkReady`/`MarkFailed`), EC2 render fleet (`FleetScaler`, `FleetReaper`, `DLQ`), reconciler, review loop |
| [insights.md](./insights.md) | `vf-insights` | YouTube OAuth link/callback (501 in `live`), ownership checks, paginated DynamoDB metric queries |

## End-to-End Architecture

```mermaid
flowchart LR
    Admin["Admin User (JWT / Cognito ADMIN)"]

    subgraph Core["vf-core (Shared Foundation)"]
        Cognito["Cognito User Pool + auth-guard"]
        Bus["EventBridge Bus"]
        S3["S3 Assets Bucket"]
        Alerts["SNS vf-alerts + Budget Alerts"]
        SSM["SSM Parameter Store (/vf/stage/...)"]
    end

    subgraph Channels["vf-channels"]
        ChAPI["Channels API"]
    end

    subgraph Pitches["vf-pitches"]
        PiAPI["Pitches API"]
    end

    subgraph Production["vf-production"]
        PrAPI["Production API"]
        SFN["Step Functions Build Workflow"]
        SQS["RenderQueue + DLQ"]
        EC2["EC2 Render Worker Fleet"]
    end

    subgraph Insights["vf-insights"]
        InAPI["Insights API"]
    end

    Admin --> Cognito
    Admin --> ChAPI
    Admin --> PiAPI
    Admin --> PrAPI
    Admin --> InAPI

    ChAPI -- "channels.job.requested" --> Bus
    Bus -- "async invoke" --> ChAPI
    ChAPI -- "channel.bible.approved" --> Bus

    PiAPI -- "pitches.job.requested" --> Bus
    Bus -- "async invoke" --> PiAPI
    PiAPI -- "pitch.approved" --> Bus
    Bus -- "starts build" --> PrAPI

    PrAPI --> SFN
    SFN -- "waitForTaskToken" --> SQS
    SQS --> EC2
    EC2 --> S3
    SFN --> S3
    PrAPI -- "video.ready / failed / approved / published" --> Bus

    ChAPI & PiAPI & PrAPI & InAPI -. "alarms (Errors, Throttles, DLQ, SFN, Instances)" .-> Alerts
    Core -. "exports ARNs/names via SSM" .-> Channels & Pitches & Production & Insights
```

## Standard 4-Layer + CQRS + DTO/ORM Pattern (All Feature Services)

Every feature service (`channels`, `pitches`, `production`, `insights`) enforces strict 4-layer isolation **and** strict CQRS read/write separation via `npm run layer-check` (`layerCheck.script.ts`), runtime Zod v4 DTO validation on API boundaries (`@vf/shared/base.dto`), typed DynamoDB table-model ORM validation (`@vf/shared/dynamo.schema` + `@vf/runtime/dynamo.orm`) verified against IaC by `dynamo-schema-parity.test.ts` (9/9 tables), and camelCase role-suffix filenames (`<name>.<role>.ts`, zero hyphens; only `index.ts` bare). Repo-wide ESLint (`eslint.config.mjs`) bans `any` everywhere and restricts `unknown` strictly to `catch` clause parameters (`@vf/shared/json.types` provides `JsonValue`/`JsonObject`).

```mermaid
flowchart LR
    Caller["API Gateway / EventBridge / Step Functions"] --> API["api.handler.ts Lambda\n(auth, *.routes.ts,\nparseInputDto / validateOutputDto)"]
    API -- "GET -> query\nPOST/PUT/DELETE -> command" --> APP_Q["application/*.query.ts\n(read-only ops)"]
    API -- "mutations / async jobs" --> APP_C["application/*.command.ts\n(write ops)"]
    APP_Q & APP_C -- "LambdaInvoker" --> DOM["domain.handler.ts Lambda\n(*.contract.ts Zod DTOs,\n*TableSchema, *.domain.ts rules)"]
    APP_Q -- "reads only\n(layer-check enforced)" --> INF_R["infrastructure/*.readRepo.ts\n(DynamoReadClient / DynamoReadModel)"]
    APP_C -- "reads + writes" --> INF_W["infrastructure/*.writeRepo.ts\n(DynamoWriteClient / DynamoWriteModel)"]
    INF_R -. "GetItem / Query\n(Zod validated)" .-> DDB[("DynamoDB Tables\n(9/9 IaC parity tested)")]
    INF_W -. "Put / Update / Delete / TransactWrite\n(Zod validated pre-write)" .-> DDB
```
