// Domain types
import type { ArtStyleDto, ArtStyleRecord } from "@vf/channels/domain/artStyle/artStyle.schema";

// Strip owner and lastEditor before returning a style over HTTP
export function toArtStyleDto(record: ArtStyleRecord): ArtStyleDto {
  return {
    id: record.id,
    name: record.name,
    basePrompt: record.basePrompt,
    ...(record.negativePrompt ? { negativePrompt: record.negativePrompt } : {}),
    createdAt: record.createdAt,
    timestamp: record.timestamp,
  };
}
