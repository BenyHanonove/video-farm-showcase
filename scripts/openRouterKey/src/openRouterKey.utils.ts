// External AWS SSM SDK commands
import { DeleteParameterCommand, PutParameterCommand, type SSMClient } from "@aws-sdk/client-ssm";

// The parameter the services read the key from
const keyParam = (stage: "dev" | "live") => `/vf/${stage}/openrouter/api-key`;

// Store or replace the key, encrypted
export async function putOpenRouterKey(
  ssm: Pick<SSMClient, "send">,
  stage: "dev" | "live",
  key: string,
): Promise<void> {
  const value = key.trim();
  if (!value) throw new Error("The key is empty.");
  await ssm.send(
    new PutParameterCommand({ Name: keyParam(stage), Type: "SecureString", Value: value, Overwrite: true }),
  );
}

// Remove the key; a key that is already gone is fine
export async function deleteOpenRouterKey(ssm: Pick<SSMClient, "send">, stage: "dev" | "live"): Promise<void> {
  try {
    await ssm.send(new DeleteParameterCommand({ Name: keyParam(stage) }));
  } catch (err: unknown) {
    if (!(err instanceof Error) || err.name !== "ParameterNotFound") throw err;
  }
}
