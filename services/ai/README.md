# `ai`: models and prompts

Answers one question for the other services: which model and prompt should this step use, for this user and channel?

## HTTP Routes

| Route | Purpose |
| --- | --- |
| `GET /models` | Models available from the provider |
| `GET, POST /models/catalog` | The owner's model catalog |
| `GET, PUT /me/models` | Default model per capability |
| `GET /channels/{id}/models, PUT .../{step}` | Per-channel override |
| `GET /prompts, PUT and DELETE /prompts/{key}` | Custom prompts |
| `GET /ai/health` | Health check |

## Data

Tables for the catalog, user selections, channel overrides and prompts.

## Talks To

- **Calls:** `channels` (to check a channel's owner).
- **Called by:** `channels`, `pitches`, `videos` (`ai.resolve`).

Layout and layer rules are described in [services/README.md](../README.md).
