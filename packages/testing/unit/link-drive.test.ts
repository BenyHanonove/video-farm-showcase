// Node built-in test runner, assertions and hashing
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

// Loopback consent flow helpers under test
import {
  buildConsentUrl,
  buildDriveSecret,
  createPkce,
  exchangeConsentCode,
  parseConsentCallback,
} from "@vf/scripts/linkDrive/src/linkDrive.utils";
import { startConsentListener, storeDriveSecret } from "@vf/scripts/linkDrive/index";

// The shape the archive operation accepts
import { DriveCredentialsSchema } from "@vf/production/infrastructure/drive/driveClient.ops";
import type { SecretsManagerClient } from "@aws-sdk/client-secrets-manager";

const CREDENTIALS = { clientId: "client-id", clientSecret: "client-secret-value", refreshToken: "refresh-token-value" };
const EXCHANGE = { clientId: "client-id", clientSecret: "client-secret-value", code: "auth-code", codeVerifier: "verifier", redirectUri: "http://127.0.0.1:5000" };

describe("linkDrive consent URL", () => {
  it("asks for offline drive.file access with PKCE and state", () => {
    const url = new URL(buildConsentUrl({ clientId: "client-id", redirectUri: "http://127.0.0.1:5000", state: "st", codeChallenge: "ch" }));
    assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
    assert.deepEqual(Object.fromEntries(url.searchParams), {
      client_id: "client-id",
      redirect_uri: "http://127.0.0.1:5000",
      response_type: "code",
      scope: "https://www.googleapis.com/auth/drive.file",
      access_type: "offline",
      prompt: "consent",
      state: "st",
      code_challenge: "ch",
      code_challenge_method: "S256",
    });
  });

  it("creates a fresh S256 verifier and challenge", () => {
    const a = createPkce();
    assert.match(a.verifier, /^[A-Za-z0-9_-]{43,128}$/);
    assert.equal(a.challenge, createHash("sha256").update(a.verifier).digest("base64url"));
    assert.notEqual(a.verifier, createPkce().verifier);
  });
});

describe("linkDrive callback", () => {
  it("accepts a code only with the expected state", () => {
    assert.deepEqual(parseConsentCallback("/?state=st&code=abc", "st"), { kind: "code", code: "abc" });
    assert.deepEqual(parseConsentCallback("/?state=other&code=abc", "st"), { kind: "ignore" });
    assert.deepEqual(parseConsentCallback("/?code=abc", "st"), { kind: "ignore" });
    assert.deepEqual(parseConsentCallback("/favicon.ico", "st"), { kind: "ignore" });
    assert.deepEqual(parseConsentCallback("/?state=st", "st"), { kind: "ignore" });
  });

  it("reports a refused consent", () => {
    assert.deepEqual(parseConsentCallback("/?state=st&error=access_denied", "st"), { kind: "denied", reason: "access_denied" });
  });

  it("listens on 127.0.0.1 and keeps waiting after a forged callback", async () => {
    const listener = await startConsentListener("st", 5_000);
    assert.match(listener.redirectUri, /^http:\/\/127\.0\.0\.1:\d+$/);
    assert.equal((await fetch(`${listener.redirectUri}/?state=forged&code=bad`)).status, 404);
    assert.equal((await fetch(`${listener.redirectUri}/?state=st&code=good`)).status, 200);
    assert.equal(await listener.code, "good");
  });

  it("fails when consent is refused or never arrives", async () => {
    const denied = await startConsentListener("st", 5_000);
    const rejected = assert.rejects(denied.code, /access_denied/);
    await fetch(`${denied.redirectUri}/?state=st&error=access_denied`);
    await rejected;
    const idle = await startConsentListener("st", 20);
    await assert.rejects(idle.code, /timed out/i);
  });
});

describe("linkDrive token exchange and secret", () => {
  it("sends the code with the PKCE verifier and returns the refresh token", async () => {
    let sent: URLSearchParams | undefined;
    const fakeFetch = (async (url: string, init: RequestInit) => {
      assert.equal(url, "https://oauth2.googleapis.com/token");
      sent = init.body as URLSearchParams;
      return Response.json({ access_token: "a", refresh_token: "refresh-token-value" });
    }) as typeof fetch;
    assert.equal(await exchangeConsentCode(fakeFetch, EXCHANGE), "refresh-token-value");
    assert.deepEqual(Object.fromEntries(sent!), {
      grant_type: "authorization_code",
      client_id: "client-id",
      client_secret: "client-secret-value",
      code: "auth-code",
      code_verifier: "verifier",
      redirect_uri: "http://127.0.0.1:5000",
    });
  });

  it("fails without a refresh token and never echoes secrets", async () => {
    for (const reply of [Response.json({ access_token: "a" }), new Response("client-secret-value auth-code", { status: 400 })]) {
      const fakeFetch = (async () => reply) as typeof fetch;
      await assert.rejects(exchangeConsentCode(fakeFetch, EXCHANGE), (error: Error) => {
        assert.doesNotMatch(error.message, /client-secret-value|auth-code/);
        return true;
      });
    }
  });

  it("builds the JSON secret the archive reads", () => {
    assert.deepEqual(DriveCredentialsSchema.parse(JSON.parse(buildDriveSecret(CREDENTIALS))), CREDENTIALS);
    assert.throws(() => buildDriveSecret({ ...CREDENTIALS, refreshToken: "" }));
  });

  it("stores the secret under the stage, creating it when missing", async () => {
    const calls: Array<{ name: string; input: { SecretId?: string; Name?: string; SecretString?: string } }> = [];
    const send: SecretsManagerClient["send"] = (async (cmd: { input: object }) => {
      calls.push({ name: cmd.constructor.name, input: cmd.input });
      if (cmd.constructor.name === "PutSecretValueCommand") {
        throw Object.assign(new Error("not found"), { name: "ResourceNotFoundException" });
      }
      return {};
    }) as SecretsManagerClient["send"];
    const id = await storeDriveSecret({ send } as SecretsManagerClient, "dev", CREDENTIALS);
    assert.equal(id, "vf/dev/drive/refresh-token");
    assert.deepEqual(calls.map((c) => c.name), ["PutSecretValueCommand", "CreateSecretCommand"]);
    assert.equal(calls[1]!.input.Name, id);
    assert.deepEqual(JSON.parse(calls[1]!.input.SecretString!), CREDENTIALS);
  });
});
