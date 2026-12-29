# `render`: the render machine

One on-demand EC2 machine per stage that runs FFmpeg. It starts when there is work and stops after 15 idle minutes.

## HTTP Routes

| Route | Purpose |
| --- | --- |
| `GET /render/fleet` | Machine and queue status |
| `GET /render/health` | Health check |

## Data

A render job table, an SQS queue with a dead-letter queue, and a bucket for the worker bundle and background music.

## Talks To

- **Calls:** `videos` (inputs and upload URLs).
- **Called by:** the `videos` state machine (`render.request` with a task token).

## Worth Knowing

- The machine never holds bucket write access: it uploads through presigned URLs.
- A lease per job means a stopped or replaced machine does not lose work.
- Folders: `request/` accepts jobs, `worker/` runs on EC2. More in [docs/RENDER-FLEET.md](../../docs/RENDER-FLEET.md).

Layout and layer rules are described in [services/README.md](../README.md).
