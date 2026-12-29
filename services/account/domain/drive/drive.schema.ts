// External schema validation library
import { z } from "zod";

// Shared timestamp primitive
import { TimestampSchema } from "@vf/shared";

const LOCAL_HOSTS: ReadonlySet<string> = new Set(["localhost", "127.0.0.1"]);

// https anywhere, or http on this computer; nothing that could carry other data
function isAllowedRedirectUri(value: string): boolean {
  if (!/^https?:\/\/[\x21-\x7e]+$/.test(value) || /[?#@\\]/.test(value) || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === "https:" || LOCAL_HOSTS.has(url.hostname);
}

const printable = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .regex(/^[\x21-\x7e]+$/, "must be printable ASCII without spaces");

// Inbound requests (fixed messages, because Zod quotes unknown field names and one could be a secret)
export const AuthorizeDriveRequestSchema = z
  .object(
    {
      redirectUri: z
        .string()
        .max(500)
        .refine(isAllowedRedirectUri, "must be an https address, or http on localhost or 127.0.0.1, without a query"),
      clientId: printable(200)
        .regex(/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/, "must end with .apps.googleusercontent.com")
        .optional(),
      clientSecret: printable(256).optional(),
    },
    "body must contain only redirectUri, clientId and clientSecret",
  )
  .strict()
  .refine((body) => (body.clientId === undefined) === (body.clientSecret === undefined), "clientId and clientSecret go together");

export const CompleteDriveRequestSchema = z
  .object({ code: printable(2048), state: printable(200) }, "body must contain only code and state")
  .strict();

// Outbound DTO schemas (never carry the client or a token)
export const DriveStatusDtoSchema = z
  .object({ connected: z.boolean(), connectedAt: TimestampSchema.optional(), hasClientId: z.boolean() })
  .strict();
export const DriveConsentDtoSchema = z.object({ consentUrl: z.string().startsWith("https://accounts.google.com/") }).strict();
export const DriveConnectedDtoSchema = z.object({ connected: z.literal(true), connectedAt: TimestampSchema }).strict();
export const DriveDisconnectedDtoSchema = z.object({ connected: z.literal(false) }).strict();

export type AuthorizeDriveInput = z.output<typeof AuthorizeDriveRequestSchema>;
export type CompleteDriveInput = z.output<typeof CompleteDriveRequestSchema>;
export type DriveStatusDto = z.infer<typeof DriveStatusDtoSchema>;
export type DriveConsentDto = z.infer<typeof DriveConsentDtoSchema>;
export type DriveConnectedDto = z.infer<typeof DriveConnectedDtoSchema>;
export type DriveDisconnectedDto = z.infer<typeof DriveDisconnectedDtoSchema>;
