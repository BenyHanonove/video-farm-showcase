# `videos`: the production pipeline

Turns an approved pitch into a video with a Step Functions state machine: research, script, scene plan, images and narration, render, archive.

## HTTP Routes

| Route | Purpose |
| --- | --- |
| `GET /videos, /videos/{id}` | List and read |
| `GET, PUT /videos/{id}/script; POST .../approve, rewrite` | Script review |
| `POST /videos/{id}/approve, changes, reject, mark-published` | Video review |
| `POST /videos/{id}/retry, rerender, archive` | Recovery and Drive |
| `GET, POST /videos/{id}/chat ...` | Discuss changes with AI |
| `GET /costs` | Spend per video |
| `GET /videos/health` | Health check |

## Data

Tables for videos and their chat, and an S3 bucket for assets and finished videos.

## Talks To

- **Calls:** `pitches`, `channels`, `ai`, `styles`, `account`, `render`.
- **Called by:** the render machine (`render.inputs`, `render.outputUrl`).
- **Events:** consumes `pitch.approved`; publishes `video.package.ready`, `video.approved`, `video.published`, `video.failed`.

## Worth Knowing

- The build waits for the owner to approve the script before spending on images.
- Each video has a spend cap; a build stops when it is reached.
- A reconciler job repairs builds whose execution ended without updating the video.

Layout and layer rules are described in [services/README.md](../README.md).
