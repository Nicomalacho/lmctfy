import { describe, it, expect } from "vitest";
import { buildItermUrl, escapeSlackMrkdwn, verifySlackSignature } from "../index.js";

describe("buildItermUrl", () => {
  it("encodes a simple question", () => {
    const url = buildItermUrl("what is rust");
    expect(url).toBe(
      `iterm2://command?c=${encodeURIComponent('claude "what is rust"')}`
    );
  });

  it("escapes double quotes in the question", () => {
    const url = buildItermUrl('explain "hello world"');
    expect(url).toContain("claude");
    expect(url).toContain(encodeURIComponent('\\"'));
  });

  it("handles special characters", () => {
    const url = buildItermUrl("how to use && and || in bash");
    expect(url).toContain(encodeURIComponent("&&"));
    expect(url).toContain(encodeURIComponent("||"));
  });

  it("handles empty string", () => {
    const url = buildItermUrl("");
    expect(url).toBe(
      `iterm2://command?c=${encodeURIComponent('claude ""')}`
    );
  });
});

describe("escapeSlackMrkdwn", () => {
  it("escapes ampersands", () => {
    expect(escapeSlackMrkdwn("a & b")).toBe("a &amp; b");
  });

  it("escapes angle brackets", () => {
    expect(escapeSlackMrkdwn("<script>alert(1)</script>")).toBe(
      "&lt;script&gt;alert(1)&lt;/script&gt;"
    );
  });

  it("leaves normal text unchanged", () => {
    expect(escapeSlackMrkdwn("hello world")).toBe("hello world");
  });

  it("escapes all special chars together", () => {
    expect(escapeSlackMrkdwn("a < b & c > d")).toBe("a &lt; b &amp; c &gt; d");
  });
});

describe("verifySlackSignature", () => {
  const secret = "test-signing-secret";

  async function computeSignature(secret, timestamp, body) {
    const sigBasestring = `v0:${timestamp}:${body}`;
    const encoder = new TextEncoder();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(sigBasestring));
    const hex = [...new Uint8Array(sig)]
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    return `v0=${hex}`;
  }

  it("accepts a valid signature", async () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = "text=hello";
    const sig = await computeSignature(secret, timestamp, body);

    const result = await verifySlackSignature(secret, timestamp, body, sig);
    expect(result).toBe(true);
  });

  it("rejects an invalid signature", async () => {
    const timestamp = String(Math.floor(Date.now() / 1000));
    const result = await verifySlackSignature(
      secret,
      timestamp,
      "text=hello",
      "v0=invalidsignature000000000000000000000000000000000000000000000000"
    );
    expect(result).toBe(false);
  });

  it("rejects when timestamp is missing", async () => {
    const result = await verifySlackSignature(secret, null, "body", "v0=abc");
    expect(result).toBe(false);
  });

  it("rejects when signature is missing", async () => {
    const result = await verifySlackSignature(secret, "123456", "body", null);
    expect(result).toBe(false);
  });

  it("rejects requests older than 5 minutes", async () => {
    const oldTimestamp = String(Math.floor(Date.now() / 1000) - 600);
    const body = "text=hello";
    const sig = await computeSignature(secret, oldTimestamp, body);

    const result = await verifySlackSignature(secret, oldTimestamp, body, sig);
    expect(result).toBe(false);
  });
});
