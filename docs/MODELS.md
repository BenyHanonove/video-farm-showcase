# Models

Prices from the OpenRouter public API, 2026-12-23. Per-video figures assume about 8 minutes: 41 images, 7,500 narration characters. They are estimates, not measurements.

## Candidates

### Text (`capability: text`): script, scenes, pitch, channel bible
| Model id | $ per 1M in / out | ≈ per video | Note |
|---|---|---|---|
| `anthropic/claude-sonnet-5.6` | 2 / 10 | $0.40 | **suggested**: best writing |
| `openai/gpt-5.6-terra` | 2 / 12 | $0.45 | strong alternative |
| `google/gemini-3.8-flash` | 0.83 / 4.13 | $0.15 | middle |
| `openai/gpt-5.6-luna` | 0.20 / 1.20 | $0.04 | cheap |
| `anthropic/claude-haiku-5.5` | 0.10 / 0.50 | $0.02 | cheapest, for tests |

### Image (`capability: image`): scenes and thumbnail
| Model id | $ per image | ≈ per video | Note |
|---|---|---|---|
| `bytedance-seed/seedream-5-0-flash` | 0.018 | $0.75 | **suggested** |
| `qwen/qwen-image-2.1-turbo` | 0.018 | $0.75 | alternative |
| `black-forest-labs/flux-3-image-klein` | 0.009 | $0.37 | cheapest, for tests |
| `google/gemini-nano-banana-2.1` | ~0.035 | $1.45 | higher quality |

### Speech (`capability: speech`): narration
| Model id | $ per 1M chars | ≈ per video | Voices |
|---|---|---|---|
| `inworld/inworld-tts-2` | 20 | $0.15 | 499, **suggested** |
| `inworld/inworld-tts-2-flash` | 15 | $0.11 | same voices |
| `mistralai/voxtral-mini-tts-3-1` | 13 | $0.10 | 66, with moods (`en_paul_neutral`) |
| `elevenlabs/eleven-v3` | 80 | $0.60 | 21 (`george`, `sarah`) |
| `hexgrad/kokoro-82m` | 1 | $0.01 | 54, for tests |

Voice ids belong to their model. Set `speechVoice` when you select the speech model (step 4); without it the channel bible's `voiceId` (default `onyx`) is sent, which none of these have.

**Suggested set ≈ $1.30 per video** (Sonnet 5.6, Seedream flash, Inworld TTS 2).

When the voice cost lookup fails, the ledger records an estimate of $20 per 1M characters, whichever speech model is selected. The per-video spend cap defaults to $8; an SSM `video-max-usd` value overrides it (see the [runbook](RUNBOOK.md#video-spend-cap)).

## Set them up on `live` (owner, once)

Run from the repo with your AWS profile (`export AWS_PROFILE=benjamin AWS_REGION=eu-west-1`).

1. Create your user and allow it to sign in:
```bash
USER_POOL_ID=$(aws ssm get-parameter --name /vf/live/cognito/user-pool-id --query Parameter.Value --output text) npx tsx scripts/createAdmin/index.ts
```
```bash
read -rp "Email: " EMAIL && aws ssm put-parameter --name /vf/live/auth/allowed-emails --type String --overwrite --value "$EMAIL"
```
2. Sign in:
```bash
npm run vf -- login --stage live
```
3. Store the OpenRouter key (typed hidden):
```bash
read -rsp "OpenRouter key: " K && npm run vf -- call PUT /me/openrouter-key "{\"apiKey\":\"$K\"}" --stage live --service channels; unset K
```
4. Add the three models and select them:
```bash
for m in anthropic/claude-sonnet-5.6:text bytedance-seed/seedream-5-0-flash:image inworld/inworld-tts-2:speech; do npm run vf -- call POST /models/catalog "{\"modelId\":\"${m%:*}\",\"capability\":\"${m##*:}\"}" --stage live --service channels; done
```
```bash
npm run vf -- call PUT /me/models '{"textModelId":"anthropic/claude-sonnet-5.6","imageModelId":"bytedance-seed/seedream-5-0-flash","speechModelId":"inworld/inworld-tts-2","speechVoice":"Dennis"}' --stage live --service channels
```
To change only the narration voice later:
```bash
npm run vf -- call PUT /me/models '{"speechVoice":"Ashley"}' --stage live --service channels
```
