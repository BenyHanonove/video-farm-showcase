// External AWS Cognito SDK commands and client type
import {
  AdminGetUserCommand,
  ListUsersCommand,
  type CognitoIdentityProviderClient,
} from "@aws-sdk/client-cognito-identity-provider";

const TOTP_MFA_SETTING = "SOFTWARE_TOKEN_MFA";

// Check whether a Cognito user record has TOTP software-token MFA activated
export function ownerHasTotp(user: {
  UserMFASettingList?: string[];
  PreferredMfaSetting?: string;
}): boolean {
  return Boolean(user.UserMFASettingList?.includes(TOTP_MFA_SETTING));
}

// Verify every user in the Cognito pool has SOFTWARE_TOKEN_MFA enabled
export async function assertOwnerHasMfa(
  client: Pick<CognitoIdentityProviderClient, "send">,
  userPoolId: string,
): Promise<void> {
  const usernames: string[] = [];
  let paginationToken: string | undefined;

  do {
    const page = await client.send(
      new ListUsersCommand({
        UserPoolId: userPoolId,
        ...(paginationToken ? { PaginationToken: paginationToken } : {}),
      }),
    );
    for (const user of page.Users ?? []) {
      if (user.Username) usernames.push(user.Username);
    }
    paginationToken = page.PaginationToken;
  } while (paginationToken);

  if (usernames.length === 0) {
    throw new Error(`No users found in Cognito pool ${userPoolId}; cannot verify owner MFA.`);
  }

  let missingTotpCount = 0;
  for (const username of usernames) {
    const details = await client.send(
      new AdminGetUserCommand({
        UserPoolId: userPoolId,
        Username: username,
      }),
    );
    if (!ownerHasTotp(details)) {
      missingTotpCount += 1;
    }
  }

  if (missingTotpCount > 0) {
    throw new Error(
      `${missingTotpCount} user(s) in Cognito pool ${userPoolId} do not have ${TOTP_MFA_SETTING} enabled.`,
    );
  }
}
