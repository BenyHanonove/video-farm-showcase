# `vf-core` Service Workflow

`services/core` provisions shared foundation resources that all other services read via SSM Parameter Store.

```mermaid
flowchart TD
    subgraph Deploy["Deploy Order: First (vf-core)"]
        SSM["SSM Parameter Store\n(/vf/stage/...)"]
    end

    subgraph Auth["Authentication (auth.infrastructure.ts)"]
        Cognito["Cognito User Pool + Client"]
        PreSignUp["auth-guard: PreSignUp\n(blocks self-signup;\nallows AdminCreateUser only)"]
        PreAuth["auth-guard: PreAuthentication\n(allows only emails in\nallowed list, case-insensitive)"]
        Cognito --> PreSignUp
        Cognito --> PreAuth
    end

    subgraph Storage["Storage (storage.infrastructure.ts)"]
        S3["S3 Assets Bucket\n(images, audio, manifests, final.mp4)"]
    end

    subgraph Events["Messaging (events.infrastructure.ts)"]
        Bus["EventBridge Custom Bus\n(channels, pitches, production events)"]
    end

    subgraph Obs["Alerts & Budget (alarms / budget.infrastructure.ts)"]
        AlertsTopic["SNS Topic: vf-alerts\n(email sub via ALERT_EMAIL;\nrequired on live)"]
        Budget["AWS Budget Alerts\n(email sub via ALERT_EMAIL;\nrequired on live)"]
    end

    subgraph Defaults["Defaults (defaults.infrastructure.ts)"]
        Params["Default SSM params\n(model/stage defaults)"]
    end

    Cognito --> SSM
    S3 --> SSM
    Bus --> SSM
    AlertsTopic --> SSM
    Defaults --> SSM

    Services["vf-channels / vf-pitches /\nvf-production / vf-insights"] -. "read config/ARNs" .-> SSM
    Services -. "publish & subscribe" .-> Bus
    Services -. "CloudWatch alarm actions" .-> AlertsTopic
    Production["vf-production + Render Worker"] -. "read/write assets" .-> S3
```
