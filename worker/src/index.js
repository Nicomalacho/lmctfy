export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/" && request.method === "GET") {
      return handleLandingPage(env);
    }
    if (url.pathname === "/slack/oauth" && request.method === "GET") {
      return handleOAuth(url, env);
    }
    if (url.pathname === "/slack/commands" && request.method === "POST") {
      return handleSlashCommand(request, env);
    }

    return new Response("Not found", { status: 404 });
  },
};

// --- Landing Page ---

function handleLandingPage(env) {
  const slackAuthUrl =
    `https://slack.com/oauth/v2/authorize?` +
    `client_id=${env.SLACK_CLIENT_ID}&` +
    `scope=commands&` +
    `redirect_uri=${encodeURIComponent(env.BASE_URL + "/slack/oauth")}`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>LMGCTFY - Let Me Claude That For You</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
      font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif;
      background: #1a1a2e;
      color: #e0e0e0;
      display: flex;
      justify-content: center;
      align-items: center;
      min-height: 100vh;
    }
    .container {
      text-align: center;
      max-width: 500px;
      padding: 2rem;
    }
    h1 {
      font-size: 2.5rem;
      margin-bottom: 0.5rem;
      background: linear-gradient(135deg, #d4a574, #c4956a);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .tagline {
      font-size: 1.1rem;
      color: #888;
      margin-bottom: 2rem;
    }
    .description {
      font-size: 0.95rem;
      color: #aaa;
      line-height: 1.6;
      margin-bottom: 2rem;
    }
    .demo {
      background: #0d1117;
      border: 1px solid #333;
      border-radius: 8px;
      padding: 1rem 1.5rem;
      margin-bottom: 2rem;
      text-align: left;
      font-family: 'SF Mono', Monaco, monospace;
      font-size: 0.85rem;
    }
    .demo .prompt { color: #7ee787; }
    .demo .cmd { color: #e0e0e0; }
    .slack-btn {
      display: inline-block;
      background: #4A154B;
      color: white;
      padding: 12px 24px;
      border-radius: 8px;
      text-decoration: none;
      font-size: 1rem;
      font-weight: 600;
      transition: background 0.2s;
    }
    .slack-btn:hover { background: #611f69; }
  </style>
</head>
<body>
  <div class="container">
    <h1>LMGCTFY</h1>
    <p class="tagline">Let Me Claude That For You</p>
    <p class="description">
      When someone asks a question they could've just asked Claude Code,
      hit them with <strong>/lmgctfy</strong> in Slack.
    </p>
    <div class="demo">
      <span class="prompt">$</span> <span class="cmd">/lmgctfy how to cancel a pulumi deployment</span>
    </div>
    <a href="${slackAuthUrl}" class="slack-btn">Add to Slack</a>
  </div>
</body>
</html>`;

  return new Response(html, {
    headers: { "Content-Type": "text/html" },
  });
}

// --- OAuth ---

async function handleOAuth(url, env) {
  const code = url.searchParams.get("code");
  if (!code) {
    return new Response("Missing code parameter", { status: 400 });
  }

  const response = await fetch("https://slack.com/api/oauth.v2.access", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: env.SLACK_CLIENT_ID,
      client_secret: env.SLACK_CLIENT_SECRET,
      code,
      redirect_uri: env.BASE_URL + "/slack/oauth",
    }),
  });

  const data = await response.json();
  if (!data.ok) {
    return new Response(`OAuth failed: ${data.error}`, { status: 400 });
  }

  await env.OAUTH_STORE.put(
    `team:${data.team.id}`,
    JSON.stringify({
      team_id: data.team.id,
      team_name: data.team.name,
      access_token: data.access_token,
      installed_at: new Date().toISOString(),
    })
  );

  const html = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>LMGCTFY Installed!</title>
<style>
  body { font-family: -apple-system, sans-serif; background: #1a1a2e; color: #e0e0e0;
    display: flex; justify-content: center; align-items: center; min-height: 100vh; }
  .container { text-align: center; }
  h1 { color: #d4a574; margin-bottom: 1rem; }
  p { color: #aaa; }
  code { background: #0d1117; padding: 2px 8px; border-radius: 4px; }
</style>
</head><body><div class="container">
  <h1>Installed!</h1>
  <p>Try it out: <code>/lmgctfy how do I exit vim</code></p>
</div></body></html>`;

  return new Response(html, {
    headers: { "Content-Type": "text/html" },
  });
}

// --- Slash Command ---

async function handleSlashCommand(request, env) {
  const body = await request.text();
  const params = new URLSearchParams(body);

  // Verify Slack signature
  const timestamp = request.headers.get("x-slack-request-timestamp");
  const signature = request.headers.get("x-slack-signature");
  const isValid = await verifySlackSignature(
    env.SLACK_SIGNING_SECRET,
    timestamp,
    body,
    signature
  );
  if (!isValid) {
    return new Response("Invalid signature", { status: 401 });
  }

  const question = params.get("text") || "";
  if (!question.trim()) {
    return Response.json({
      response_type: "ephemeral",
      text: "Usage: `/lmgctfy <question>`\nExample: `/lmgctfy how to cancel a pulumi deployment`",
    });
  }

  const itermUrl = buildItermUrl(question);

  return Response.json({
    response_type: "in_channel",
    blocks: [
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: "*Let me Claude that for you...* :rolling_eyes:",
        },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `> _"${escapeSlackMrkdwn(question)}"_`,
        },
      },
      {
        type: "actions",
        elements: [
          {
            type: "button",
            text: {
              type: "plain_text",
              text: "Open in Claude Code",
            },
            url: itermUrl,
            style: "primary",
          },
        ],
      },
    ],
  });
}

// --- Helpers (exported for testing) ---

export function buildItermUrl(question) {
  const command = `claude "${question.replace(/"/g, '\\"')}"`;
  return `iterm2://command?c=${encodeURIComponent(command)}`;
}

export function escapeSlackMrkdwn(text) {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

export async function verifySlackSignature(secret, timestamp, body, expectedSig) {
  if (!timestamp || !expectedSig) return false;

  // Reject requests older than 5 minutes
  const now = Math.floor(Date.now() / 1000);
  if (Math.abs(now - Number(timestamp)) > 300) return false;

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

  const computed = `v0=${hex}`;
  // Constant-time comparison
  if (computed.length !== expectedSig.length) return false;
  let mismatch = 0;
  for (let i = 0; i < computed.length; i++) {
    mismatch |= computed.charCodeAt(i) ^ expectedSig.charCodeAt(i);
  }
  return mismatch === 0;
}
