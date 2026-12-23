// External AWS Cognito and SSM SDK clients
import {
  ListUsersCommand,
  type CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";
import { GetParameterCommand, PutParameterCommand, type SSMClient } from "@aws-sdk/client-ssm";

// Admin creation, model defaults writer, and the config type
import { createAdminUser } from "@vf/scripts/createAdmin/index";
import { writeModelDefaults } from "@vf/scripts/setModelDefaults/index";
import type { LiveConfig } from "@vf/scripts/syncLiveConfig/src/types/liveEnv.types";

const USER_POOL_ID_PARAM = "/vf/live/cognito/user-pool-id";
const API_KEY_PARAM = "/vf/live/openrouter/api-key";
const ALLOWLIST_PARAM = "/vf/live/auth/allowed-emails";

// Report a failed AWS call by error name only, since AWS messages may echo a value
async function awsStep<T>(action: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err: unknown) {
    const name = err instanceof Error ? err.name : "UnknownError";
    throw new Error(`${action} failed: ${name}.`, { cause: err });
  }
}

// Copy the validated live configuration into SSM and Cognito (log lines never contain values)
export async function applyLiveConfig(
  deps: {
    ssm: Pick<SSMClient, "send">;
    cognito: CognitoIdentityProviderClient;
    log: (line: string) => void;
  },
  cfg: LiveConfig,
): Promise<void> {
  const { ssm, cognito, log } = deps;

  const pool = await awsStep(`Reading ${USER_POOL_ID_PARAM}`, () =>
    ssm.send(new GetParameterCommand({ Name: USER_POOL_ID_PARAM })),
  );
  const userPoolId = pool.Parameter?.Value?.trim();
  if (!userPoolId) {
    throw new Error(`Missing SSM parameter ${USER_POOL_ID_PARAM}.`);
  }

  await awsStep(`Writing ${API_KEY_PARAM}`, () =>
    ssm.send(
      new PutParameterCommand({
        Name: API_KEY_PARAM,
        Type: "SecureString",
        Value: cfg.openRouterKey,
        Overwrite: true,
      }),
    ),
  );
  log(`Wrote ${API_KEY_PARAM}.`);

  await awsStep("Writing model defaults", () => writeModelDefaults(ssm, "live", cfg.defaults));
  log("Wrote /vf/live/defaults/*.");

  // Create the admin only in an empty pool, so an existing password is never reset
  const listed = await awsStep("Listing users", () =>
    cognito.send(new ListUsersCommand({ UserPoolId: userPoolId, Limit: 2 })),
  );
  const users = listed.Users ?? [];
  if (users.length === 0) {
    await awsStep("Creating the admin user", () =>
      createAdminUser(cognito, { userPoolId, email: cfg.email, password: cfg.password }),
    );
    log("Created the admin user.");
  } else {
    log("A user already exists; left unchanged.");
  }

  // A disabled user means the owner was revoked: keep the allowlist closed
  if (users.some((user) => user.Enabled === false)) {
    log(`The user is disabled; ${ALLOWLIST_PARAM} not written.`);
    return;
  }

  // Allowlisting another address would lock the existing admin out: fail without printing either one
  const email = cfg.email.toLowerCase();
  const isOtherUser = users.some(
    (user) => user.Attributes?.find((a) => a.Name === "email")?.Value?.toLowerCase() !== email,
  );
  if (isOtherUser) {
    throw new Error("VF_EMAIL does not match the existing admin user.");
  }

  await awsStep(`Writing ${ALLOWLIST_PARAM}`, () =>
    ssm.send(
      new PutParameterCommand({
        Name: ALLOWLIST_PARAM,
        Type: "String",
        Value: cfg.email,
        Overwrite: true,
      }),
    ),
  );
  log(`Wrote ${ALLOWLIST_PARAM}.`);
}
