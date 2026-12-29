import type { IChannel, IUpdateChannelRequest } from '@channels/types/IChannel.types'

export interface IChannelSettingsForm {
  name: string
  nicheSeed: string
  artStyleId: string
  voiceId: string
}

// Only the changed fields; null when there is nothing to save
export function buildChannelPatch(
  channel: IChannel,
  form: IChannelSettingsForm,
): IUpdateChannelRequest | null {
  const patch: IUpdateChannelRequest = { timestamp: channel.timestamp }
  const name = form.name.trim()
  const nicheSeed = form.nicheSeed.trim()
  const voiceId = form.voiceId.trim()
  if (name && name !== channel.name) patch.name = name
  if (nicheSeed && nicheSeed !== channel.nicheSeed) patch.nicheSeed = nicheSeed
  if (form.artStyleId && form.artStyleId !== channel.artStyleId) patch.artStyleId = form.artStyleId
  if (voiceId && voiceId !== (channel.voiceId ?? '')) patch.voiceId = voiceId
  return Object.keys(patch).length > 1 ? patch : null
}
