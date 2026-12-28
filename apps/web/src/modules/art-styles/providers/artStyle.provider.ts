import { StatusCodes } from 'http-status-codes'
import { BaseProvider, type IProviderResult } from '@shared/providers/base.provider'
import artStyleRepository from '@art-styles/repository/artStyle.repository'
import type {
  IArtStyle,
  ICreateArtStyleRequest,
  IUpdateArtStyleRequest,
} from '@art-styles/types/IArtStyle.types'

class ArtStyleProvider extends BaseProvider {
  list(): Promise<IProviderResult<IArtStyle[]>> {
    return this.safeCall(artStyleRepository.list(), StatusCodes.OK)
  }

  create(payload: ICreateArtStyleRequest): Promise<IProviderResult<IArtStyle | null>> {
    return this.safeCall(artStyleRepository.create(payload), StatusCodes.CREATED)
  }

  update(id: string, payload: IUpdateArtStyleRequest): Promise<IProviderResult<IArtStyle | null>> {
    return this.safeCall(artStyleRepository.update(id, payload), StatusCodes.OK)
  }

  remove(id: string): Promise<IProviderResult<null>> {
    return this.safeCall(artStyleRepository.remove(id), StatusCodes.OK)
  }
}

export const artStyleProvider = new ArtStyleProvider()
