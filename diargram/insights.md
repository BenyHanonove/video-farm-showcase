# `vf-insights` Service Workflow

`services/insights` manages YouTube channel linking state, ownership-checked analytics queries, and paginated DynamoDB reads. Unimplemented real Google OAuth token exchange and YouTube sync fail loudly with `501 NOT_IMPLEMENTED` in `live`.

```mermaid
flowchart TD
    Public["Public Browser Redirect"] --> CB["GET /youtube/oauth/callback\n(API Gateway throttled)"]
    Admin["Admin User (Cognito JWT, ADMIN)"] --> API["insights API Lambda"]
    CB --> API

    subgraph Routes["HTTP Routes"]
        R1["POST /channels/{channelId}/youtube/link"]
        R2["DELETE /channels/{channelId}/youtube/link"]
        R3["POST /channels/{channelId}/youtube/sync"]
        R4["GET /channels/{channelId}/metrics?from&to"]
        R5["GET /videos/{videoId}/metrics?channelId&from&to"]
        R6["GET /insights/summary?days&channelIds"]
    end

    API --> R1 & R2 & R3 & R4 & R5 & R6
    API --> App["application Lambda"]

    App --> Owner{"assertChannelOwner\n(reads CHANNEL_TABLE_NAME\nKey: owner, id)"}
    Owner -- "mismatch" --> Forbidden["403 Forbidden"]
    Owner -- "match" --> Inf["infrastructure Lambda"]

    subgraph Honesty["Stage Behavior (live vs dev fixture)"]
        CB --> LiveCheck{"STAGE === live?"}
        LiveCheck -- "yes" --> NotImpl1["501 NOT_IMPLEMENTED\n(OAuth state NOT consumed)"]
        LiveCheck -- "no (dev fixture)" --> Consume["Validate -> Write (source: fixture)\n-> Delete OAuth state"]

        R3 --> SyncCheck{"fixture mode?"}
        SyncCheck -- "no" --> NotImpl2["501 NOT_IMPLEMENTED"]
        SyncCheck -- "yes" --> SyncDev["Fixture sync"]
    end

    subgraph Storage["DynamoDB (Paginated Query, No Scans)"]
        ChTbl[("Channel Table\n(PK: owner, SK: id)")]
        StateTbl[("OAuth State Table")]
        MetTbl[("Metrics Table\nGSIs: byChannelDate, byVideoDate\n(queryAll + BETWEEN from/to)")]
    end

    Owner --> ChTbl
    Consume --> StateTbl
    R4 & R5 & R6 --> Inf --> MetTbl
```
