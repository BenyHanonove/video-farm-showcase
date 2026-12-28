import type { IChannel, IUpdateChannelRequest } from '@channels/types/IChannel.types'

export interface IChannelSettingsForm {
  name: string
  nicheSeed: string
  artStyleId: string | null
}

// Only the changed fields; null when there is nothing to save
export function buildChannelPatch(
  channel: IChannel,
  form: IChannelSettingsForm,
  styleIds: string[],
): IUpdateChannelRequest | null {
  const patch: IUpdateChannelRequest = { timestamp: channel.timestamp }
  const name = form.name.trim()
  const nicheSeed = form.nicheSeed.trim()
  if (name && name !== channel.name) patch.name = name
  if (nicheSeed && nicheSeed !== channel.nicheSeed) patch.nicheSeed = nicheSeed
  // A saved style that no longer resolves shows as "bible style"; keep it unless the user picks another
  const shown = styleIds.includes(channel.defaultArtStyleId ?? '') ? channel.defaultArtStyleId! : null
  if (form.artStyleId !== shown) patch.defaultArtStyleId = form.artStyleId
  return Object.keys(patch).length > 1 ? patch : null
}
