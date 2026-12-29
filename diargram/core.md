# `vf-core` Service Workflow

`services/core` deploys first and provisions shared AWS resources exported via SSM Parameter Store (`/vf/<stage>/...`).

## 1. Shared Foundation Map

```mermaid
flowchart LR
    Core["services/core/sst.config.ts"]

    Core --> Auth["auth.infrastructure.ts\nCognito User Pool + auth-guard"]
    Core --> S3["storage.infrastructure.ts\nPrivate S3 Assets Bucket"]
    Core --> Bus["events.infrastructure.ts\nEventBridge Bus + 30d Archive"]
    Core --> Alerts["alarms + budget.infrastructure.ts\nSNS vf-alerts + Spend Budget"]
    Core --> Defaults["defaults.infrastructure.ts\nDefault AI Model Steps (SSM)"]

    Auth & S3 & Bus & Alerts & Defaults --> SSM[("SSM Parameter Store\n/vf/stage/...")]
    SSM -. "consumed by" .-> Svcs["account / ai / styles / channels /\npitches / videos / render / youtube"]

    classDef core fill:#312e81,stroke:#a78bfa,color:#fff
    classDef res fill:#1f2937,stroke:#60a5fa,color:#fff
    classDef ssm fill:#065f46,stroke:#34d399,color:#fff
    class Core core
    class Auth,S3,Bus,Alerts,Defaults res
    class SSM,Svcs ssm
```

---

## 2. Cognito `auth-guard` Flow

```mermaid
flowchart LR
    SignUp(["PreSignUp Trigger"]) --> AdminCheck{"AdminCreateUser?"}
    AdminCheck -- "yes" --> Allow1(["Allow"])
    AdminCheck -- "no (self-signup)" --> Block1(["Reject"])

    SignIn(["PreAuthentication Trigger"]) --> EmailCheck{"Email in SSM\nallowed-emails?"}
    EmailCheck -- "yes (case-insensitive)" --> Allow2(["Allow"])
    EmailCheck -- "no / empty" --> Block2(["Reject"])

    classDef ok fill:#065f46,stroke:#34d399,color:#fff
    classDef bad fill:#7f1d1d,stroke:#f87171,color:#fff
    class Allow1,Allow2 ok
    class Block1,Block2 bad
```

---

## Files

| File | Responsibility |
| --- | --- |
| `auth-guard/index.ts` | Blocks self-signup; enforces allowed email list from SSM |
| `infra/auth.infrastructure.ts` | Cognito User Pool, `ADMIN` group, app client, auth-guard trigger |
| `infra/storage.infrastructure.ts` | Private S3 assets bucket + lifecycle rules |
| `infra/events.infrastructure.ts` | Shared EventBridge bus + 30-day archive |
| `infra/alarms.infrastructure.ts` | Shared SNS `vf-alerts` topic + email subscription |
| `infra/budget.infrastructure.ts` | Monthly AWS spend ceiling alarm |
| `infra/defaults.infrastructure.ts` | Seeds default model params using `MODEL_STEP_VALUES` |
