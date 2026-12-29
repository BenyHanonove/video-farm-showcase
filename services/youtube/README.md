# `youtube`: channel links and analytics

Links a channel to YouTube and serves views and performance numbers.

## HTTP Routes

| Route | Purpose |
| --- | --- |
| `GET /youtube/links` | Which channels are linked |
| `POST, DELETE /channels/{channelId}/youtube/link` | Link and unlink |
| `GET /youtube/oauth/callback` | Google redirect (public, single-use state) |
| `POST /channels/{channelId}/youtube/sync` | Fetch metrics |
| `GET /channels/{channelId}/metrics, /videos/{videoId}/metrics, /insights/summary` | Read metrics |
| `GET /youtube/health` | Health check |

## Data

Tables for links, OAuth state and daily channel and video metrics.

## Talks To

- **Calls:** `channels` (ownership).
- **Called by:** nothing else.

## Worth Knowing

- **Not implemented against the real YouTube API yet:** `live` returns `501`, and `dev` can use fixtures. Publishing is manual.

Layout and layer rules are described in [services/README.md](../README.md).
