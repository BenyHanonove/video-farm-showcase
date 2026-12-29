# `account`: per-user secrets and Google Drive

Keeps the owner's OpenRouter key and Google Drive link, so no other service ever stores them.

## HTTP Routes

| Route | Purpose |
| --- | --- |
| `GET, PUT, DELETE /me/openrouter-key` | Show status, save or remove the OpenRouter key |
| `GET, DELETE /me/drive` | Drive link status and disconnect |
| `POST /me/drive/authorize, /me/drive/complete` | Google OAuth flow |
| `GET /account/health` | Health check |

## Data

A settings table. The secrets themselves are encrypted SSM parameters under the user's id and are never returned by the API.

## Talks To

- **Calls:** Google OAuth and Drive.
- **Called by:** `channels`, `pitches`, `videos` (OpenRouter key); `videos` (Drive access token). Each secret has its own small Lambda.

Layout and layer rules are described in [services/README.md](../README.md).
