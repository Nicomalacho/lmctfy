import { describe, it, expect, beforeAll } from "vitest";
import { SELF, fetchMock } from "cloudflare:test";

describe("Worker routes", () => {
  beforeAll(() => {
    fetchMock.activate();
    fetchMock.disableNetConnect();
  });

  describe("GET /", () => {
    it("returns the landing page", async () => {
      const response = await SELF.fetch("https://lmgctfy.workers.dev/");
      expect(response.status).toBe(200);
      expect(response.headers.get("content-type")).toBe("text/html");

      const html = await response.text();
      expect(html).toContain("LMGCTFY");
      expect(html).toContain("Let Me Claude That For You");
      expect(html).toContain("Add to Slack");
      expect(html).toContain("slack.com/oauth/v2/authorize");
    });
  });

  describe("GET /slack/oauth", () => {
    it("returns 400 when code is missing", async () => {
      const response = await SELF.fetch(
        "https://lmgctfy.workers.dev/slack/oauth"
      );
      expect(response.status).toBe(400);
      const text = await response.text();
      expect(text).toBe("Missing code parameter");
    });

    it("exchanges code for token and stores in KV", async () => {
      fetchMock
        .get("https://slack.com")
        .intercept({ path: "/api/oauth.v2.access", method: "POST" })
        .reply(
          200,
          JSON.stringify({
            ok: true,
            access_token: "xoxb-test-token",
            team: { id: "T12345", name: "Test Team" },
          })
        );

      const response = await SELF.fetch(
        "https://lmgctfy.workers.dev/slack/oauth?code=test-code"
      );
      expect(response.status).toBe(200);
      const html = await response.text();
      expect(html).toContain("Installed!");
    });

    it("returns 400 when Slack OAuth fails", async () => {
      fetchMock
        .get("https://slack.com")
        .intercept({ path: "/api/oauth.v2.access", method: "POST" })
        .reply(
          200,
          JSON.stringify({
            ok: false,
            error: "invalid_code",
          })
        );

      const response = await SELF.fetch(
        "https://lmgctfy.workers.dev/slack/oauth?code=bad-code"
      );
      expect(response.status).toBe(400);
      const text = await response.text();
      expect(text).toContain("invalid_code");
    });
  });

  describe("POST /slack/commands", () => {
    it("returns 401 for requests without signature", async () => {
      const response = await SELF.fetch(
        "https://lmgctfy.workers.dev/slack/commands",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: "text=hello",
        }
      );
      expect(response.status).toBe(401);
    });

    it("returns usage when text is empty (with valid sig)", async () => {
      const body = "text=";
      const timestamp = String(Math.floor(Date.now() / 1000));
      const sig = await signRequest("test-signing-secret", timestamp, body);

      const response = await SELF.fetch(
        "https://lmgctfy.workers.dev/slack/commands",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "x-slack-request-timestamp": timestamp,
            "x-slack-signature": sig,
          },
          body,
        }
      );
      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.response_type).toBe("ephemeral");
      expect(json.text).toContain("Usage");
    });

    it("returns sarcastic message with iTerm2 link for valid question", async () => {
      const body = "text=how+to+cancel+a+pulumi+deployment";
      const timestamp = String(Math.floor(Date.now() / 1000));
      const sig = await signRequest("test-signing-secret", timestamp, body);

      const response = await SELF.fetch(
        "https://lmgctfy.workers.dev/slack/commands",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "x-slack-request-timestamp": timestamp,
            "x-slack-signature": sig,
          },
          body,
        }
      );
      expect(response.status).toBe(200);
      const json = await response.json();
      expect(json.response_type).toBe("in_channel");
      expect(json.blocks[0].text.text).toContain("Let me Claude that for you");
      expect(json.blocks[1].text.text).toContain(
        "how to cancel a pulumi deployment"
      );
      expect(json.blocks[2].elements[0].url).toContain("iterm2://command");
      expect(json.blocks[2].elements[0].url).toContain("claude");
    });
  });

  describe("unknown routes", () => {
    it("returns 404 for unknown paths", async () => {
      const response = await SELF.fetch(
        "https://lmgctfy.workers.dev/unknown"
      );
      expect(response.status).toBe(404);
    });
  });
});

// Helper to generate valid Slack signatures for tests
async function signRequest(secret, timestamp, body) {
  const sigBasestring = `v0:${timestamp}:${body}`;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(sigBasestring)
  );
  const hex = [...new Uint8Array(sig)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `v0=${hex}`;
}
