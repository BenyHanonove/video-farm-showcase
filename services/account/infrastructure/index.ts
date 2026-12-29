// External AWS SDK clients
import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import { DynamoDBDocumentClient } from "@aws-sdk/lib-dynamodb";
import { SSMClient } from "@aws-sdk/client-ssm";

// Shared env keys, stage resolver, and types
import { EnvKey, requireStage, type Stage } from "@vf/shared";

// Runtime layer handler wrapper, secret reader, and CQRS DynamoDB client interfaces
import { createLayerHandler, createSsmSecureReader, type DynamoReadClient, type DynamoWriteClient } from "@vf/runtime";

// Domain types
import type { AuthorizeDriveInput, CompleteDriveInput } from "@vf/account/domain/drive/drive.schema";

// Infrastructure CQRS read/write repositories, key storage and Drive link operations
import { authorizeDrive, completeDrive, disconnectDrive, getDriveLink, type DriveLinkDeps } from "@vf/account/infrastructure/drive/driveLink.ops";
import { deleteUserKey, getUserKeyStatus, saveUserKey } from "@vf/account/infrastructure/key/key.ops";
import { getDriveLinkedAt } from "@vf/account/infrastructure/user/read.repository";
import { setDriveLinkedAt, setHasOpenRouterKey } from "@vf/account/infrastructure/user/write.repository";

// Shared AWS clients reused across warm invocations
const doc = DynamoDBDocumentClient.from(new DynamoDBClient({}));
const readClient = doc as object as DynamoReadClient;
const writeClient = doc as object as DynamoWriteClient;
const ssm = new SSMClient({});

const settingsTable = process.env[EnvKey.AccountSettingsTableName] ?? "";
const stage: Stage = requireStage(process.env[EnvKey.Stage]);
// Uncached, so a secret that was just replaced is the one read
const secretReader = createSsmSecureReader(ssm);
const driveDeps: DriveLinkDeps = { ssm, read: secretReader, stage, fetch: globalThis.fetch };

// Composition root for vf-[dev-]account-infrastructure
export const handler = createLayerHandler({
  "userKey.save": (payload, ctx) => saveUserKey(ssm, stage, (payload as { apiKey: string }).apiKey, ctx),
  "userKey.delete": (_payload, ctx) => deleteUserKey(ssm, stage, ctx),
  "userKey.status": (_payload, ctx) => getUserKeyStatus(secretReader, stage, ctx),
  "userDrive.authorize": (payload, ctx) => authorizeDrive(driveDeps, payload as AuthorizeDriveInput, ctx),
  "userDrive.complete": (payload, ctx) => completeDrive(driveDeps, payload as CompleteDriveInput, ctx),
  "userDrive.disconnect": (_payload, ctx) => disconnectDrive(driveDeps, ctx),
  "userDrive.status": (_payload, ctx) => getDriveLink(driveDeps, ctx),
  "userRead.driveLinkedAt": (_payload, ctx) => getDriveLinkedAt(readClient, settingsTable, ctx),
  "userRepo.setHasOpenRouterKey": (_payload, ctx) => setHasOpenRouterKey(writeClient, settingsTable, ctx),
  "userRepo.clearHasOpenRouterKey": (_payload, ctx) => setHasOpenRouterKey(writeClient, settingsTable, ctx, false),
  "userRepo.setDriveLinkedAt": (payload, ctx) =>
    setDriveLinkedAt(writeClient, settingsTable, ctx, (payload as { linkedAt: number }).linkedAt),
  "userRepo.clearDriveLinkedAt": (_payload, ctx) => setDriveLinkedAt(writeClient, settingsTable, ctx),
});
