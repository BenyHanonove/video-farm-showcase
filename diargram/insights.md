# `vf-insights` Service Workflow

`services/insights` manages YouTube channel linking state, ownership-checked analytics queries, and paginated DynamoDB reads, using Zod DTOs (`domain/contracts.ts`), typed DynamoDB ORM models for all 4 tables, and strict CQRS read/write separation. Unimplemented real Google OAuth token exchange and YouTube sync fail loudly with `501 NOT_IMPLEMENTED` in `live`.

```mermaid
flowchart TD
    Public["Public Browser Redirect"] --> CB["GET /youtube/oauth/callback\n(API Gateway throttled;\nCQRS allowlist: OAuth 2.0 redirect)"]
    Admin["Admin User (Cognito JWT, ADMIN)"] --> API["insights API Lambda\n(parseInputDto / validateOutputDto)"]
    CB --> API

    subgraph Routes["HTTP Routes (Zod Request/Response DTOs)"]
        R1["POST /channels/{channelId}/youtube/link\n(LinkYoutubeRequestSchema)"]
        R2["DELETE /channels/{channelId}/youtube/link"]
        R3["POST /channels/{channelId}/youtube/sync"]
        R4["GET /channels/{channelId}/metrics?from&to\n(MetricsQuerySchema -> ChannelMetricDtoSchema)"]
        R5["GET /videos/{videoId}/metrics?channelId&from&to\n(MetricsQuerySchema -> VideoMetricDtoSchema)"]
        R6["GET /insights/summary?days&channelIds\n(SummaryQuerySchema -> InsightsSummaryDtoSchema)"]
    end

    API --> R1 & R2 & R3 & R4 & R5 & R6
    R4 & R5 & R6 --> AppQ["application/queries.ts\n(read-only)"]
    R1 & R2 & R3 & CB --> AppC["application/commands.ts"]

    AppQ & AppC --> Owner{"assertChannelOwner\n(DynamoReadModel ONLY,\nCHANNEL_TABLE_NAME)"}
    Owner -- "mismatch" --> Forbidden["403 Forbidden"]
    Owner -- "match" --> InfR["infrastructure/insights-read-repo.ts\n(DynamoReadModel)"]
    AppC --> InfW["infrastructure/insights-write-repo.ts\n(DynamoWriteModel)"]

    subgraph Honesty["Stage Behavior (live vs dev fixture)"]
        CB --> LiveCheck{"STAGE === live?"}
        LiveCheck -- "yes" --> NotImpl1["501 NOT_IMPLEMENTED\n(OAuth state NOT consumed)"]
        LiveCheck -- "no (dev fixture)" --> Consume["Validate -> Write (source: fixture)\n-> Delete OAuth state"]

        R3 --> SyncCheck{"fixture mode?"}
        SyncCheck -- "no" --> NotImpl2["501 NOT_IMPLEMENTED"]
        SyncCheck -- "yes" --> SyncDev["Fixture sync"]
    end

    subgraph Storage["DynamoDB ORM Schemas (Paginated Query, No Scans)"]
        ChTbl[("Channel Table (read-only)\n(PK: owner, SK: id)")]
        LinkTbl[("YoutubeLink Table\n(YoutubeLinkTableSchema: channelId)")]
        StateTbl[("OAuth State Table\n(OAuthStateTableSchema: state, TTL expiresAt)")]
        MetTbl[("ChannelMetricDaily & VideoMetricDaily\nGSIs: byChannelDate, byVideoDate\n(queryModelAll + BETWEEN from/to)")]
    end

    Owner --> ChTbl
    Consume --> InfW --> StateTbl & LinkTbl
    R4 & R5 & R6 --> InfR --> MetTbl
```
