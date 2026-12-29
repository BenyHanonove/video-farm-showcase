// Shared contract other services accept
import type { ArtStyleContract } from "@vf/shared";

// Domain types
import type { ArtStyleDto, ArtStyleRecord } from "@vf/styles/domain/artStyle/artStyle.schema";

// Strip owner and lastEditor before returning a style over HTTP
export function toArtStyleDto(record: ArtStyleRecord): ArtStyleDto {
  return {
    id: record.id,
    name: record.name,
    basePrompt: record.basePrompt,
    ...(record.negativePrompt ? { negativePrompt: record.negativePrompt } : {}),
    palette: record.palette,
    aspectRatio: record.aspectRatio,
    createdAt: record.createdAt,
    timestamp: record.timestamp,
  };
}

// What other services see: the look only, without timestamps
export function toArtStyleContract(style: ArtStyleDto): ArtStyleContract {
  return {
    id: style.id,
    name: style.name,
    basePrompt: style.basePrompt,
    ...(style.negativePrompt ? { negativePrompt: style.negativePrompt } : {}),
    palette: style.palette,
    aspectRatio: style.aspectRatio,
  };
}
