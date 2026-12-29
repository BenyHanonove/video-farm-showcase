# `pitches`: video ideas

Generates ideas for a channel, drops near-duplicates, lets the owner discuss and change them, and turns an approved one into a video.

## HTTP Routes

| Route | Purpose |
| --- | --- |
| `POST /channels/{channelId}/pitches/generate` | Generate ideas |
| `POST /channels/{channelId}/pitches` | Write your own |
| `GET /pitches, GET, PATCH, DELETE /pitches/{id}` | Manage |
| `POST /pitches/{id}/chat, comment, thumbnail` | Revise with AI |
| `POST /pitches/{id}/approve, reject, /pitches/batch` | Decide |
| `GET /pitches/health` | Health check |

## Data

Tables for pitches and their chat, and an S3 bucket for concept thumbnails.

## Talks To

- **Calls:** `channels`, `ai`, `styles`, `account`.
- **Called by:** `videos` (`pitch.get`).
- **Events:** publishes `pitch.approved`, which starts a video build.

## Worth Knowing

- Duplicate ideas are detected by Jaccard similarity.

Layout and layer rules are described in [services/README.md](../README.md).
