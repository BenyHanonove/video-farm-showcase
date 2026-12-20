# Video Farm — Architecture Diagrams

Human-readable workflow diagrams for the Video Farm monorepo and its 5 SST microservices.

## Service Index

| Diagram | Service | Responsibility |
| --- | --- | --- |
| [core.md](./core.md) | `vf-core` | Shared Cognito auth, S3 assets bucket, EventBridge bus, SNS alerts, budgets, SSM defaults |
| [channels.md](./channels.md) | `vf-channels` | Channels CRUD, async AI channel bible generation/revision, per-step model settings |
| [pitches.md](./pitches.md) | `vf-pitches` | AI pitch generation, comment revision loop, batch decisions, `pitch.approved` trigger |
| [production.md](./production.md) | `vf-production` | Step Functions video build pipeline, EC2 FFmpeg render fleet, SQS/DLQ, human review loop |
| [insights.md](./insights.md) | `vf-insights` | YouTube OAuth link/callback, ownership checks, paginated analytics queries |

---

## 1. System Overview

```mermaid
flowchart LR
    User(["Admin User\n(Cognito JWT)"])

    subgraph Services["Feature Microservices (Separate SST Apps + HTTP APIs)"]
        direction TB
        Ch["vf-channels"]
        Pi["vf-pitches"]
        Pr["vf-production"]
        In["vf-insights"]
    end

    subgraph Shared["vf-core (Shared AWS Foundation)"]
        direction TB
        Auth["Cognito + auth-guard"]
        Bus["EventBridge Bus"]
        S3[("S3 Assets Bucket")]
        SSM["SSM Parameter Store"]
        Alerts["SNS vf-alerts"]
    end

    User --> Auth
    User --> Ch & Pi & Pr & In

    Ch -- "channel.bible.approved" --> Bus
    Pi -- "pitch.approved" --> Bus
    Bus -- "triggers build" --> Pr
    Pr -- "video.* events" --> Bus
    Pr <--> S3
    Services -. "reads config & ARNs" .-> SSM
    Services -. "CloudWatch alarms" .-> Alerts

    classDef user fill:#1e3a5f,stroke:#60a5fa,color:#fff
    classDef svc fill:#1f2937,stroke:#34d399,color:#fff
    classDef core fill:#312e81,stroke:#a78bfa,color:#fff
    class User user
    class Ch,Pi,Pr,In svc
    class Auth,Bus,S3,SSM,Alerts core
```

---

## 2. Standard 4-Layer + CQRS Architecture

Every feature service (`channels`, `pitches`, `production`, `insights`) follows the same 4-layer Lambda isolation enforced by `npm run layer-check`:

```mermaid
flowchart LR
    HTTP(["HTTP / EventBridge / SFN"]) --> API["api/index.ts\n(createHttpRouter +\nroutes/src/*.ts)"]

    API -- "GET" --> Q["application/queries/\n(read-only)"]
    API -- "POST / PUT / DELETE" --> C["application/commands/\n(mutations + jobs)"]

    Q & C --> DOM["domain/\n(Zod schemas + pure rules)"]
    Q --> R["infrastructure/\n*/read.repository.ts"]
    C --> W["infrastructure/\n*/write.repository.ts"]

    R -. "Get / Query" .-> DB[("DynamoDB\n(Zod validated)")]
    W -. "Put / Update / Delete" .-> DB

    classDef entry fill:#1e3a5f,stroke:#60a5fa,color:#fff
    classDef app fill:#065f46,stroke:#34d399,color:#fff
    classDef dom fill:#581c87,stroke:#c084fc,color:#fff
    classDef inf fill:#78350f,stroke:#fbbf24,color:#fff
    class HTTP,API entry
    class Q,C app
    class DOM dom
    class R,W,DB inf
```

---

## 3. Shared Workspace Packages

| Package | Subjects | Purpose |
| --- | --- | --- |
| `@vf/shared` | `config`, `contracts`, `errors`, `json`, `observability`, `utils` | Zero-AWS shared types, Zod primitives, `EnvKey`, `MODEL_STEP_VALUES`, logger, `dispatchAsyncJob`, `publishEvent` |
| `@vf/runtime` | `auth`, `db`, `http`, `infra`, `lambda`, `retry` | `RolesGuard` + `UserRole`, `DynamoReadModel`/`DynamoWriteModel`, `createHttpRouter`, `createServiceHttpApi`, `LambdaInvoker`, `withRetry` |
| `@vf/providers` | `clients`, `prompts` | OpenRouter & Mock chat/image/speech providers, `ModelsCache`, prompt builders |
