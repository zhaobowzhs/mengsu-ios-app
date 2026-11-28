import test from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAppServer } from "../server/server.mjs";

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  return `http://127.0.0.1:${address.port}`;
}

async function close(server) {
  server.close();
  await once(server, "close");
}

async function createMockModel({ expectedAuthorization = "Bearer test-key" } = {}) {
  const requests = [];
  const server = createHttpServer(async (request, response) => {
    const chunks = [];
    for await (const chunk of request) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    requests.push({
      authorization: request.headers.authorization,
      body
    });

    if (request.headers.authorization !== expectedAuthorization) {
      response.writeHead(401, { "Content-Type": "application/json" });
      response.end(JSON.stringify({ error: { message: "invalid key" } }));
      return;
    }

    response.writeHead(200, { "Content-Type": "application/json" });
    response.end(
      JSON.stringify({
        model: body.model,
        choices: [
          {
            message: {
              role: "assistant",
              content: "## 梦境象征解析\n\n这是一段测试返回内容。"
            }
          }
        ],
        usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 }
      })
    );
  });
  const url = await listen(server);
  return { server, url, requests };
}

test("serves the mobile app shell", async () => {
  const server = createAppServer({
    env: {},
    systemPrompt: "test prompt"
  });
  const base = await listen(server);
  try {
    const response = await fetch(`${base}/`);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/html/);
    const html = await response.text();
    assert.match(html, /梦溯/);
    assert.match(html, /generateButton/);
  } finally {
    await close(server);
  }
});

test("reports an unconfigured model without exposing secrets", async () => {
  const server = createAppServer({
    env: { MODEL_API_KEY: "must-not-leak" }
  });
  const base = await listen(server);
  try {
    const response = await fetch(`${base}/api/health`);
    assert.equal(response.status, 200);
    const data = await response.json();
    assert.equal(data.ready, false);
    assert.equal(data.promptLoaded, true);
    assert.equal(JSON.stringify(data).includes("must-not-leak"), false);
  } finally {
    await close(server);
  }
});

test("enforces the optional app access token", async () => {
  const server = createAppServer({
    env: { APP_ACCESS_TOKEN: "app-secret" },
    systemPrompt: "test prompt"
  });
  const base = await listen(server);
  try {
    const unauthorized = await fetch(`${base}/api/health`);
    assert.equal(unauthorized.status, 401);

    const authorized = await fetch(`${base}/api/health`, {
      headers: { Authorization: "Bearer app-secret" }
    });
    assert.equal(authorized.status, 200);
  } finally {
    await close(server);
  }
});

test("local setup saves model credentials without exposing them", async (t) => {
  const directory = mkdtempSync(join(tmpdir(), "mengsu-setup-"));
  const envPath = join(directory, ".env");
  writeFileSync(envPath, "APP_ACCESS_TOKEN=app-secret\n", "utf8");
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const server = createAppServer({
    env: {
      APP_ACCESS_TOKEN: "app-secret",
      MODEL_BASE_URL: "",
      MODEL_API_KEY: "",
      MODEL_NAME: ""
    },
    envPath,
    systemPrompt: "test prompt"
  });
  const base = await listen(server);

  try {
    const setupResponse = await fetch(`${base}/api/setup`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
        apiKey: "test-secret-key",
        modelName: "ep-test-endpoint"
      })
    });
    assert.equal(setupResponse.status, 200);
    const setupResult = await setupResponse.json();
    assert.equal(setupResult.configured, true);
    assert.equal(JSON.stringify(setupResult).includes("test-secret-key"), false);

    const statusResponse = await fetch(`${base}/api/setup/status`);
    const status = await statusResponse.json();
    assert.equal(status.apiKeyConfigured, true);
    assert.equal(status.model, "ep-test-endpoint");
    assert.equal(JSON.stringify(status).includes("test-secret-key"), false);

    const healthResponse = await fetch(`${base}/api/health`, {
      headers: { Authorization: "Bearer app-secret" }
    });
    const health = await healthResponse.json();
    assert.equal(health.ready, true);
    assert.equal(health.model, "ep-test-endpoint");

    const envContent = readFileSync(envPath, "utf8");
    assert.match(envContent, /MODEL_API_KEY=test-secret-key/);
    assert.match(envContent, /MODEL_NAME=ep-test-endpoint/);

    const tunnelAttempt = await fetch(`${base}/api/setup/status`, {
      headers: { "cf-connecting-ip": "203.0.113.10" }
    });
    assert.equal(tunnelAttempt.status, 403);
  } finally {
    await close(server);
  }
});

test("proxies a valid dream to an OpenAI-compatible model", async () => {
  const mockModel = await createMockModel();
  const env = {
    MODEL_BASE_URL: mockModel.url,
    MODEL_API_KEY: "test-key",
    MODEL_NAME: "test-model",
    APP_ACCESS_TOKEN: "app-secret",
    REQUESTS_PER_10_MINUTES: "50"
  };
  const server = createAppServer({ env, systemPrompt: "COMPLETE AGENT RULES" });
  const base = await listen(server);

  try {
    const response = await fetch(`${base}/api/generate`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer app-secret",
        Origin: "capacitor://localhost"
      },
      body: JSON.stringify({
        mode: "analysis",
        dream: "我走进一座没有门的院子。"
      })
    });

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("access-control-allow-origin"), "capacitor://localhost");
    const data = await response.json();
    assert.match(data.content, /测试返回内容/);
    assert.equal(data.model, "test-model");
    assert.match(data.id, /^[0-9a-f-]{36}$/);

    assert.equal(mockModel.requests.length, 1);
    const upstream = mockModel.requests[0];
    assert.equal(upstream.authorization, "Bearer test-key");
    assert.equal(upstream.body.model, "test-model");
    assert.equal(upstream.body.messages[0].content, "COMPLETE AGENT RULES");
    assert.match(upstream.body.messages[1].content, /仅启用「解析模式」/);
    assert.match(upstream.body.messages[1].content, /没有门的院子/);
  } finally {
    await close(server);
    await close(mockModel.server);
  }
});

test("rejects invalid modes and short dreams", async () => {
  const mockModel = await createMockModel();
  const env = {
    MODEL_BASE_URL: mockModel.url,
    MODEL_API_KEY: "test-key",
    MODEL_NAME: "test-model"
  };
  const server = createAppServer({ env, systemPrompt: "test prompt" });
  const base = await listen(server);

  try {
    const invalidMode = await fetch(`${base}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "unknown", dream: "足够长的梦境描述" })
    });
    assert.equal(invalidMode.status, 400);

    const shortDream = await fetch(`${base}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: "all", dream: "梦" })
    });
    assert.equal(shortDream.status, 400);

    const invalidDuration = await fetch(`${base}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "storyboard",
        dream: "足够长的梦境描述",
        duration: "99",
        colorMode: "realistic"
      })
    });
    assert.equal(invalidDuration.status, 400);
    assert.equal(mockModel.requests.length, 0);
  } finally {
    await close(server);
    await close(mockModel.server);
  }
});

test("passes storyboard timing and color controls to the model", async () => {
  const mockModel = await createMockModel();
  const env = {
    MODEL_BASE_URL: mockModel.url,
    MODEL_API_KEY: "test-key",
    MODEL_NAME: "test-model"
  };
  const server = createAppServer({ env, systemPrompt: "test prompt" });
  const base = await listen(server);

  try {
    const response = await fetch(`${base}/api/generate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        mode: "storyboard",
        dream: "车辆在水面上奔跑，随后水柱化作银龙。",
        duration: "30",
        colorMode: "dark",
        instruction: "改成更适合手机的简短镜头描述。"
      })
    });
    assert.equal(response.status, 200);
    const upstreamPrompt = mockModel.requests[0].body.messages[1].content;
    assert.match(upstreamPrompt, /只输出影视分镜创作/);
    assert.match(upstreamPrompt, /总时长：影视总时长控制在30秒/);
    assert.match(upstreamPrompt, /氛围感暗调模式/);
    assert.match(upstreamPrompt, /改成更适合手机的简短镜头描述/);
  } finally {
    await close(server);
    await close(mockModel.server);
  }
});

test("enforces the daily request quota before exceeding the key budget", async () => {
  const mockModel = await createMockModel();
  const env = {
    MODEL_BASE_URL: mockModel.url,
    MODEL_API_KEY: "test-key",
    MODEL_NAME: "test-model",
    DAILY_REQUEST_LIMIT: "1",
    MONTHLY_REQUEST_LIMIT: "2",
    REQUESTS_PER_10_MINUTES: "20"
  };
  const server = createAppServer({ env, systemPrompt: "test prompt" });
  const base = await listen(server);
  const request = {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "analysis",
      dream: "我梦见一扇打开的门。"
    })
  };

  try {
    const first = await fetch(`${base}/api/generate`, request);
    assert.equal(first.status, 200);

    const second = await fetch(`${base}/api/generate`, request);
    assert.equal(second.status, 429);
    const secondBody = await second.json();
    assert.match(secondBody.error, /今日模型额度已用完/);

    const health = await fetch(`${base}/api/health`);
    const healthBody = await health.json();
    assert.equal(healthBody.usage.dailyRequests, 1);
    assert.equal(healthBody.usage.dailyLimit, 1);
    assert.equal(mockModel.requests.length, 1);
  } finally {
    await close(server);
    await close(mockModel.server);
  }
});
