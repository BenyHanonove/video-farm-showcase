// Shared ID generator, response helpers and request context
import { err, newId, ok, type LayerResponse, type RequestContext } from "@vf/shared";

// Runtime CQRS clients and write model
import { DynamoWriteModel, type DynamoReadClient, type DynamoWriteClient } from "@vf/runtime";

// Domain types, DTO projection and read access
import { toArtStyleDto } from "@vf/styles/domain/artStyle/artStyle.rules";
import {
  ArtStyleTableSchema,
  type ArtStyleDto,
  type CreateArtStyleRequest,
  type UpdateArtStyleInput,
} from "@vf/styles/domain/artStyle/artStyle.schema";
import { getArtStyleRecord } from "@vf/styles/infrastructure/artStyle/read.repository";

// Create a style in the caller's library
export async function putArtStyle(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: CreateArtStyleRequest,
  ctx: RequestContext,
): Promise<LayerResponse<ArtStyleDto>> {
  const now = Date.now();
  const model = new DynamoWriteModel(writeClient, tableName, ArtStyleTableSchema);
  const res = await model.put(
    {
      owner: ctx.ownerId,
      id: newId(),
      ...input,
      palette: input.palette ?? [],
      aspectRatio: input.aspectRatio ?? "16:9",
      createdAt: now,
      timestamp: now,
      lastEditor: "api",
    },
    { conditionExpression: "attribute_not_exists(id)" },
  );
  if (!res.ok) return res;
  return ok(toArtStyleDto(res.data));
}

// Edit a style; a stale timestamp is a Conflict
export async function updateArtStyle(
  writeClient: DynamoWriteClient,
  readClient: DynamoReadClient,
  tableName: string,
  input: UpdateArtStyleInput,
  ctx: RequestContext,
): Promise<LayerResponse<ArtStyleDto>> {
  const current = await getArtStyleRecord(readClient, tableName, input.id, ctx);
  if (!current.ok) return current;
  if (current.data.timestamp !== input.timestamp) return err("Conflict", "Stale timestamp");

  const sets = ["#ts = :now", "lastEditor = :ed"];
  const names: Record<string, string> = { "#ts": "timestamp" };
  const values: Record<string, string | number | string[]> = { ":now": Date.now(), ":ed": "api", ":expectedTs": input.timestamp };
  for (const field of ["name", "basePrompt", "negativePrompt", "palette", "aspectRatio"] as const) {
    const value = input[field];
    if (value === undefined || value === null) continue;
    sets.push(`#${field} = :${field}`);
    names[`#${field}`] = field;
    values[`:${field}`] = value;
  }

  const model = new DynamoWriteModel(writeClient, tableName, ArtStyleTableSchema);
  const res = await model.update(
    { owner: ctx.ownerId, id: input.id },
    {
      UpdateExpression: `SET ${sets.join(", ")}${input.negativePrompt === null ? " REMOVE negativePrompt" : ""}`,
      ConditionExpression: "#ts = :expectedTs",
      ExpressionAttributeNames: names,
      ExpressionAttributeValues: values,
      ReturnValues: "ALL_NEW",
    },
  );
  if (!res.ok) return res.error.type === "Conflict" ? err("Conflict", "Stale timestamp") : res;
  if (res.data === null) return err("Upstream", "Art style update did not return the updated item");
  return ok(toArtStyleDto(res.data));
}

// Remove a style; the command checks first that no channel uses it
export async function deleteArtStyle(
  writeClient: DynamoWriteClient,
  tableName: string,
  input: { id: string },
  ctx: RequestContext,
): Promise<LayerResponse<{ deleted: true }>> {
  const model = new DynamoWriteModel(writeClient, tableName, ArtStyleTableSchema);
  const res = await model.delete({ owner: ctx.ownerId, id: input.id });
  if (!res.ok) return res;
  return ok({ deleted: true });
}
