// External schema validation library
import { z } from "zod";

// Shared DTO primitives and DynamoDB table schema helper
import { defineDynamoTable, LastEditorSchema, TimestampSchema, UlidSchema } from "@vf/shared";

const StyleNameSchema = z.string().trim().min(1, "Name is required").max(80);
const BasePromptSchema = z.string().trim().min(1, "basePrompt is required").max(2000);
const NegativePromptSchema = z.string().trim().min(1).max(1000);
const PaletteSchema = z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/, "palette entries must be #RRGGBB hex colors")).max(8);
const AspectRatioSchema = z.enum(["16:9", "9:16", "1:1"]);

// Inbound request DTO schemas; a null negativePrompt clears it
export const CreateArtStyleRequestSchema = z
  .object({
    name: StyleNameSchema,
    basePrompt: BasePromptSchema,
    negativePrompt: NegativePromptSchema.optional(),
    palette: PaletteSchema.optional(),
    aspectRatio: AspectRatioSchema.optional(),
  })
  .strict();

export const UpdateArtStyleRequestSchema = z
  .object({
    name: StyleNameSchema.optional(),
    basePrompt: BasePromptSchema.optional(),
    negativePrompt: NegativePromptSchema.nullable().optional(),
    palette: PaletteSchema.optional(),
    aspectRatio: AspectRatioSchema.optional(),
    timestamp: TimestampSchema,
  })
  .strict()
  .refine(
    (v) => [v.name, v.basePrompt, v.negativePrompt, v.palette, v.aspectRatio].some((field) => field !== undefined),
    "Nothing to update",
  );

// Outbound public DTO schema (excludes storage-only owner and lastEditor)
export const ArtStyleDtoSchema = z
  .object({
    id: UlidSchema,
    name: z.string().min(1).max(80),
    basePrompt: z.string().min(1).max(2000),
    negativePrompt: z.string().max(1000).optional(),
    palette: PaletteSchema,
    aspectRatio: AspectRatioSchema,
    createdAt: TimestampSchema,
    timestamp: TimestampSchema,
  })
  .strict();

// Full DynamoDB record schema, one per owner and art style
export const ArtStyleRecordSchema = z
  .object({
    owner: z.string().min(1),
    id: UlidSchema,
    name: z.string().min(1).max(80),
    basePrompt: z.string().min(1).max(2000),
    negativePrompt: z.string().max(1000).optional(),
    palette: PaletteSchema,
    aspectRatio: AspectRatioSchema,
    createdAt: TimestampSchema,
    timestamp: TimestampSchema,
    lastEditor: LastEditorSchema,
  })
  .strict();

// Declarative DynamoDB table schema
export const ArtStyleTableSchema = defineDynamoTable({
  logicalName: "StylesStyle",
  hashKey: "owner",
  rangeKey: "id",
  recordSchema: ArtStyleRecordSchema,
  buildKey: (key: { owner: string; id: string }) => ({ owner: key.owner, id: key.id }),
});

export type CreateArtStyleRequest = z.infer<typeof CreateArtStyleRequestSchema>;
export type ArtStyleDto = z.infer<typeof ArtStyleDtoSchema>;
export type UpdateArtStyleInput = z.infer<typeof UpdateArtStyleRequestSchema> & { id: string };
export type ArtStyleRecord = z.infer<typeof ArtStyleRecordSchema>;

// Payload of the style.get op other services call
export const GetStyleRequestSchema = z.object({ id: UlidSchema }).strict();
