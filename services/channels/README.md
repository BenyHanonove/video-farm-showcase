# `channels`: channels and their bibles

A channel is a niche, an art style and a voice. Its **bible** (audience, tone, narrator, length) is written by AI, revised with comments and approved by the owner.

## HTTP Routes

| Route | Purpose |
| --- | --- |
| `GET, POST /channels` | List and create |
| `GET, PATCH /channels/{id}` | Read and edit |
| `POST /channels/{id}/pause, resume, archive, unarchive` | Lifecycle |
| `POST /channels/{id}/bible/generate, comment, approve` | Bible workflow |
| `PUT /channels/{id}/bible` | Edit the bible by hand |
| `GET /channels/health` | Health check |

## Data

One table of channels, the bible included.

## Talks To

- **Calls:** `ai`, `styles`, `account`.
- **Called by:** `ai`, `styles`, `pitches`, `videos`, `youtube`.
- **Events:** publishes `channel.bible.approved`.

## Worth Knowing

- Generating and revising a bible are asynchronous jobs.

Layout and layer rules are described in [services/README.md](../README.md).
