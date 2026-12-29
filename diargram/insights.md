# `vf-youtube` Service Workflow

> Renamed from `vf-insights` to `vf-youtube` (`services/youtube`, `VF-*-Youtube-*` tables) in the 9-service refactor.

`services/youtube` manages YouTube channel linking state, ownership-checked analytics queries, and paginated DynamoDB reads. Unimplemented real Google OAuth token exchange and YouTube sync return `501 NOT_IMPLEMENTED` in `live`.

## 1. Request & Ownership Check Flow

```mermaid
flowchart LR
    Admin(["Admin JWT"]) --> API["api/index.ts\n(routes/src/*.ts)"]
    Browser(["Browser Redirect"]) -- "public, throttled" --> API

    API -- "GET" --> Q["application/queries/\nchannel/ summary/ video/"]
    API -- "POST / DELETE" --> C["application/commands/\nlink/ youtube/"]

    Q & C --> Own{"channelOwner.assert\n(read-only Channel Table)"}
    Own -- "mismatch" --> F403(["403 Forbidden"])
    Own -- "match" --> Repo["infrastructure/insights/\n{read,write}.repository.ts"]
    Repo --> DB[("DynamoDB\nYoutubeLink, OAuthState,\nChannelMetricDaily, VideoMetricDaily")]

    classDef api fill:#1e3a5f,stroke:#60a5fa,color:#fff
    classDef app fill:#065f46,stroke:#34d399,color:#fff
    classDef inf fill:#78350f,stroke:#fbbf24,color:#fff
    classDef bad fill:#7f1d1d,stroke:#f87171,color:#fff
    class Admin,Browser,API api
    class Q,C app
    class Repo,DB inf
    class F403 bad
```

---

## 2. Live vs Dev Fixture Honesty Guard

```mermaid
flowchart LR
    CB["GET /youtube/oauth/callback"] --> S1{"STAGE === live?"}
    S1 -- "yes" --> E1(["501 NOT_IMPLEMENTED\n(state NOT consumed)"])
    S1 -- "no (dev)" --> D1["Write fixture link\n+ delete OAuth state"]

    Sync["POST /channels/:id/youtube/sync"] --> S2{"fixture mode?"}
    S2 -- "no" --> E2(["501 NOT_IMPLEMENTED"])
    S2 -- "yes (dev)" --> D2["Write fixture metrics"]

    classDef ok fill:#065f46,stroke:#34d399,color:#fff
    classDef bad fill:#7f1d1d,stroke:#f87171,color:#fff
    class D1,D2 ok
    class E1,E2 bad
```

---

## 3. HTTP Routes & Handlers

| Method & Path | Route File (`api/routes/src/`) | Application Handler |
| --- | --- | --- |
| `GET /youtube/oauth/callback` | `youtubeOauthCallback.get.ts` (public) | `commands/link/link.complete.ts` |
| `POST /channels/:channelId/youtube/link` | `youtubeLink.post.ts` | `commands/link/link.start.ts` |
| `DELETE /channels/:channelId/youtube/link` | `youtubeLink.delete.ts` | `commands/youtube/youtube.unlink.ts` |
| `POST /channels/:channelId/youtube/sync` | `youtubeSync.post.ts` | `commands/youtube/youtube.sync.ts` |
| `GET /channels/:channelId/metrics` | `channelMetrics.get.ts` | `queries/channel/channelMetrics.get.ts` |
| `GET /videos/:videoId/metrics` | `videoMetrics.get.ts` | `queries/video/videoMetrics.get.ts` |
| `GET /insights/summary` | `insightsSummary.get.ts` | `queries/summary/summary.get.ts` |
