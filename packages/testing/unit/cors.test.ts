// Node built-in test runner and assertions
import assert from "node:assert/strict";
import { describe, it } from "node:test";

// CORS builder under test
import { ConfigError, EnvKey } from "@vf/shared";
import { buildCorsConfiguration } from "@vf/runtime/infra/index";

describe("buildCorsConfiguration", () => {
  it("is off for an unset, empty or blank value", () => {
    for (const raw of [undefined, "", "   ", "\n", " , ,"]) {
      assert.equal(buildCorsConfiguration(raw), undefined);
    }
  });

  it("allows exactly the listed origins, methods and headers, without credentials", () => {
    assert.deepEqual(buildCorsConfiguration("https://app.example.com"), {
      allowOrigins: ["https://app.example.com"],
      allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
      allowHeaders: ["authorization", "content-type"],
      maxAge: 3600,
    });
  });

  it("tolerates spaces, a trailing slash and uppercase, and removes duplicates", () => {
    const cors = buildCorsConfiguration(
      " https://app.example.com/ , https://APP.example.com,\nhttps://b.example.com:8443,http://localhost:5173/,",
    );
    assert.deepEqual(cors?.allowOrigins, [
      "https://app.example.com",
      "https://b.example.com:8443",
      "http://localhost:5173",
    ]);
  });

  const rejected = [
    // Wildcards
    "*", "https://*", "http://*", "https://*.example.com", "https://app.*.com", "https://app.example.com:*", "https://%2a.example.com",
    // Not an origin
    "null", "app.example.com", "//app.example.com", "https://", "https:app.example.com", "https:/app.example.com",
    "https://app.example.com/path", "https://app.example.com//", "https://app.example.com/.", "https://app.example.com?", "https://app.example.com?a=1", "https://app.example.com#x",
    "https://app.example.com\\x", "https://a.example.com https://b.example.com", "https://app.exa\nmple.com", "https://a.example.com;https://b.example.com",
    // Userinfo
    "https://user@app.example.com", "https://user:pass@app.example.com", "https://app.example.com@evil.com", "https://@app.example.com",
    // Schemes
    "http://app.example.com", "http://127.0.0.1:5173", "http://localhost.evil.com", "http://localhost@evil.com", "http://sub.localhost",
    "ftp://app.example.com", "file://app", "javascript:alert(1)", "chrome-extension://abc",
    // Hosts and ports a browser would write differently
    "https://[::1]", "http://[::1]:5173", "https://app.example.com.", "https://.example.com", "https://a..com", "https://bücher.example",
    "https://app.example.com:443", "http://localhost:80", "https://app.example.com:", "https://app.example.com:99999", "https://app.example.com:08443", "https://0x7f.1",
  ];
  for (const entry of rejected) {
    it(`rejects ${JSON.stringify(entry)}, also next to a valid origin`, () => {
      assert.throws(() => buildCorsConfiguration(entry), ConfigError);
      assert.throws(() => buildCorsConfiguration(`https://ok.example.com,${entry}`), ConfigError);
    });
  }

  it("names the variable and the position, and does not print the value", () => {
    assert.throws(
      () => buildCorsConfiguration("https://ok.example.com,https://user:hunter2@app.example.com"),
      (err: Error) =>
        err instanceof ConfigError &&
        err.keys.includes(EnvKey.WebOrigins) &&
        /WEB_ORIGINS entry 2/.test(err.message) &&
        !err.message.includes("hunter2"),
    );
  });
});
