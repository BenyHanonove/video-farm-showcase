// External schema validation library
import { z } from "zod";

// Shared typed failure
import { DomainException } from "@vf/shared";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const FILES_URL = "https://www.googleapis.com/drive/v3/files";
const UPLOAD_URL = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER_MIME = "application/vnd.google-apps.folder";

// One chunk may take much longer than a metadata request
const REQUEST_TIMEOUT_MS = 30_000;
const CHUNK_TIMEOUT_MS = 60_000;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 1_000;
const RATE_LIMIT_REASONS: ReadonlySet<string> = new Set(["rateLimitExceeded", "userRateLimitExceeded"]);

export const DRIVE_LINK_EXPIRED = "Drive link expired, run linkDrive again";

export const DriveCredentialsSchema = z.object({
  clientId: z.string().min(1),
  clientSecret: z.string().min(1),
  refreshToken: z.string().min(1),
});
export type DriveCredentials = z.infer<typeof DriveCredentialsSchema>;

// Where a resumable upload stands
export type UploadState =
  | { kind: "done"; fileId: string }
  | { kind: "partial"; offset: number }
  | { kind: "expired" }
  | { kind: "retry" };

const IdSchema = z.object({ id: z.string().min(1) });
const FileSchema = IdSchema.extend({ trashed: z.boolean().optional() });
const FileListSchema = z.object({ files: z.array(IdSchema) });
const TokenSchema = z.object({ access_token: z.string().min(1) });
const ReasonsSchema = z.object({ error: z.object({ errors: z.array(z.object({ reason: z.string() })) }) });
const TokenErrorSchema = z.object({ error: z.string() });

// Quote a value for a Drive search query
function quoted(value: string): string {
  return `'${value.replace(/[\\']/g, "\\$&")}'`;
}

// Read a reply body; a body of another shape is reported without its content
async function readBody<T>(res: Response, schema: z.ZodType<T>): Promise<T> {
  const parsed = schema.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw new DomainException("Upstream", "Google Drive sent an unexpected reply");
  return parsed.data;
}

// Worth another try: too many requests (Drive also says it with 403) or a server problem
async function isTemporary(res: Response): Promise<boolean> {
  if (res.status === 429 || res.status >= 500) return true;
  if (res.status !== 403) return false;
  const body = ReasonsSchema.safeParse(await res.clone().json().catch(() => null));
  return body.success && body.data.error.errors.some((e) => RATE_LIMIT_REASONS.has(e.reason));
}

const refused = (status: number) => new DomainException("Upstream", `Google Drive refused the request (${status})`);

// Drive API v3 over fetch. Errors never include a URL, a reply body or the original cause: those can hold secrets
export function createDriveClient(fetchFn: typeof fetch, credentials: DriveCredentials, sleep: (ms: number) => Promise<void>) {
  let accessToken: string | undefined;

  // One request; undefined after a temporary failure or without an answer
  async function send(url: string, init: RequestInit, timeoutMs = REQUEST_TIMEOUT_MS): Promise<Response | undefined> {
    try {
      const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
      return (await isTemporary(res)) ? undefined : res;
    } catch {
      return undefined;
    }
  }

  async function withRetries<T>(attempt: () => Promise<T | undefined>): Promise<T> {
    for (let tries = 1; ; tries += 1) {
      const result = await attempt();
      if (result !== undefined) return result;
      if (tries >= MAX_ATTEMPTS) throw new DomainException("Upstream", "Google Drive is not answering, try again later");
      await sleep(RETRY_DELAY_MS * 2 ** (tries - 1));
    }
  }

  async function authorize(): Promise<string> {
    if (accessToken) return accessToken;
    const body = new URLSearchParams({
      client_id: credentials.clientId,
      client_secret: credentials.clientSecret,
      refresh_token: credentials.refreshToken,
      grant_type: "refresh_token",
    });
    const res = await withRetries(() => send(TOKEN_URL, { method: "POST", body }));
    if (!res.ok) {
      const failure = TokenErrorSchema.safeParse(await res.json().catch(() => null));
      if (failure.success && failure.data.error === "invalid_grant") throw new DomainException("Upstream", DRIVE_LINK_EXPIRED);
      throw new DomainException("Upstream", `Google refused the Drive credentials (${res.status})`);
    }
    accessToken = (await readBody(res, TokenSchema)).access_token;
    return accessToken;
  }

  interface CallInit {
    method?: string;
    json?: object;
    headers?: Record<string, string>;
  }

  async function callOnce(url: string, init: CallInit): Promise<Response | undefined> {
    return send(url, {
      method: init.method ?? "GET",
      headers: {
        authorization: `Bearer ${await authorize()}`,
        ...(init.json ? { "content-type": "application/json; charset=UTF-8" } : {}),
        ...init.headers,
      },
      ...(init.json ? { body: JSON.stringify(init.json) } : {}),
    });
  }

  const call = async (url: string, init: CallInit = {}): Promise<Response> => {
    await authorize();
    return withRetries(() => callOnce(url, init));
  };

  // A session address is its own credential, so chunks carry no token
  async function putSession(sessionUri: string, contentRange: string, body?: Uint8Array<ArrayBuffer>): Promise<UploadState> {
    const res = await send(sessionUri, { method: "PUT", headers: { "content-range": contentRange }, ...(body ? { body } : {}) }, CHUNK_TIMEOUT_MS);
    if (!res) return { kind: "retry" };
    if (res.ok) return { kind: "done", fileId: (await readBody(res, IdSchema)).id };
    if (res.status === 308) {
      const last = /^bytes=0-(\d+)$/.exec(res.headers.get("range") ?? "")?.[1];
      return { kind: "partial", offset: last === undefined ? 0 : Number(last) + 1 };
    }
    // Any other answer means this session will never work again
    return { kind: "expired" };
  }

  return {
    // The oldest folder of that name the app created, or a new one
    async findOrCreateFolder(name: string, parentId?: string): Promise<string> {
      const conditions = [`name = ${quoted(name)}`, `mimeType = '${FOLDER_MIME}'`, "trashed = false"];
      if (parentId) conditions.push(`${quoted(parentId)} in parents`);
      const params = new URLSearchParams({ q: conditions.join(" and "), fields: "files(id)", orderBy: "createdTime", pageSize: "1" });
      // A create whose answer was lost may have worked, so every try starts with the search
      return withRetries(async () => {
        const found = await call(`${FILES_URL}?${params}`);
        if (!found.ok) throw refused(found.status);
        const existing = (await readBody(found, FileListSchema)).files[0];
        if (existing) return existing.id;
        const created = await callOnce(`${FILES_URL}?fields=id`, {
          method: "POST",
          json: { name, mimeType: FOLDER_MIME, ...(parentId ? { parents: [parentId] } : {}) },
        });
        if (!created) return undefined;
        if (!created.ok) throw refused(created.status);
        return (await readBody(created, IdSchema)).id;
      });
    },

    async folderExists(folderId: string): Promise<boolean> {
      const res = await call(`${FILES_URL}/${encodeURIComponent(folderId)}?fields=id,trashed`);
      if (res.status === 404) return false;
      if (!res.ok) throw refused(res.status);
      return !(await readBody(res, FileSchema)).trashed;
    },

    // Open a resumable session: new content for an existing file, or a new file when it is gone
    async startUpload(input: { name: string; folderId: string; size: number; contentType: string; fileId?: string }): Promise<string> {
      const headers = { "x-upload-content-type": input.contentType, "x-upload-content-length": String(input.size) };
      let res = input.fileId
        ? await call(`${UPLOAD_URL}/${encodeURIComponent(input.fileId)}?uploadType=resumable&fields=id`, {
            method: "PATCH",
            headers,
            json: { name: input.name, trashed: false },
          })
        : undefined;
      if (!res || res.status === 404) {
        res = await call(`${UPLOAD_URL}?uploadType=resumable&fields=id`, {
          method: "POST",
          headers,
          json: { name: input.name, parents: [input.folderId] },
        });
      }
      if (!res.ok) throw refused(res.status);
      const location = res.headers.get("location");
      if (!location?.startsWith("https://www.googleapis.com/")) throw new DomainException("Upstream", "Google Drive sent an unexpected reply");
      return location;
    },

    // Send the bytes from `start`
    sendChunk(sessionUri: string, start: number, size: number, body: Uint8Array<ArrayBuffer>): Promise<UploadState> {
      return putSession(sessionUri, `bytes ${start}-${start + body.length - 1}/${size}`, body);
    },

    // Ask how much of the file has arrived
    queryUpload(sessionUri: string, size: number): Promise<UploadState> {
      return putSession(sessionUri, `bytes */${size}`);
    },
  };
}

export type DriveClient = ReturnType<typeof createDriveClient>;
