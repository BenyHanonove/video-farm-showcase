# `styles`: art style library

Reusable visual styles (base prompt, negative prompt, aspect ratio, palette). Every channel needs one, so its images look consistent.

## HTTP Routes

| Route | Purpose |
| --- | --- |
| `GET, POST /art-styles` | List and create |
| `PATCH, DELETE /art-styles/{id}` | Edit and delete |
| `GET /styles/health` | Health check |

## Data

One table of styles.

## Talks To

- **Calls:** `channels` (a style in use cannot be deleted).
- **Called by:** `channels`, `pitches`, `videos` (`style.get`).

Layout and layer rules are described in [services/README.md](../README.md).
