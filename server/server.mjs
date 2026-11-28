import { createServer } from "node:http";
import { randomUUID, timingSafeEqual } from "node:crypto";
import {
  createReadStream,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  statSync,
  writeFileSync
} from "node:fs";
import { dirname, extname, join, normalize, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const SERVER_DIR = fileURLToPath(new URL(".", import.meta.url));
const PROJECT_DIR = resolve(SERVER_DIR, "..");
const DEFAULT_STATIC_ROOT = join(PROJECT_DIR, "www");
const DEFAULT_PROMPT_PATH = join(PROJECT_DIR, "agent", "AGENT.md");
const RATE_WINDOW_MS = 10 * 60 * 1000;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
  ".txt": "text/plain; charset=utf-8",
  ".woff2": "font/woff2"
};

const MODE_INSTRUCTIONS = {
  analysis: "本轮仅启用「解析模式」。只输出梦境象征解析，不输出任何影视相关内容。",
  storyboard: "本轮仅启用「影视模式」。只输出影视分镜创作，不输出任何解梦、心理分析或象征文字。",
  all: "本轮启用「全部模式」。先输出完整梦境象征解析，使用分割线隔离，再输出完整影视分镜创作。"
};

const DURATION_INSTRUCTIONS = {
  auto: "根据梦境信息量自动选择紧凑时长，优先控制在30秒内。",
  "15": "影视总时长控制在15秒。",
  "30": "影视总时长控制在30秒。",
  "60": "影视总时长控制在60秒。"
};

const COLOR_INSTRUCTIONS = {
  realistic:
    "写实电影色彩还原：低饱和、真实环境固有色、自然肤色、细腻胶片颗粒，依靠光影和薄雾营造氛围。",
  dark: "氛围感暗调模式：冷灰幽暗、低照度、薄雾、柔焦，贴合梦境压抑或诡谲的气氛。"
};

function sendJson(response, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  response.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(body),
    "Cache-Control": "no-store",
    ...extraHeaders
  });
  response.end(body);
}

function splitOrigins(value) {
  return String(value || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function applyCors(request, response, env) {
  const origin = request.headers.origin;
  if (!origin) return true;

  let sameHost = false;
  try {
    sameHost = new URL(origin).host === request.headers.host;
  } catch {
    sameHost = false;
  }
  const allowedOrigins = splitOrigins(
    env.ALLOWED_ORIGINS ||
      "http://localhost:8787,http://127.0.0.1:8787,capacitor://localhost"
  );

  if (sameHost) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  } else if (allowedOrigins.includes("*")) {
    response.setHeader("Access-Control-Allow-Origin", "*");
  } else if (allowedOrigins.includes(origin)) {
    response.setHeader("Access-Control-Allow-Origin", origin);
    response.setHeader("Vary", "Origin");
  } else {
    sendJson(response, 403, { error: "当前来源未被允许访问梦溯代理" });
    return false;
  }

  response.setHeader("Access-Control-Allow-Methods", "GET,POST,OPTIONS");
  response.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type,Authorization,X-Request-Id"
  );
  response.setHeader("Access-Control-Max-Age", "86400");
  return true;
}

function secureTokenEquals(actual, expected) {
  const actualBuffer = Buffer.from(String(actual || ""));
  const expectedBuffer = Buffer.from(String(expected || ""));
  return (
    actualBuffer.length === expectedBuffer.length &&
    timingSafeEqual(actualBuffer, expectedBuffer)
  );
}

function requireAccessToken(request, response, env) {
  if (!env.APP_ACCESS_TOKEN) return true;
  const authorization = request.headers.authorization || "";
  const suppliedToken = authorization.startsWith("Bearer ")
    ? authorization.slice("Bearer ".length)
    : "";
  if (secureTokenEquals(suppliedToken, env.APP_ACCESS_TOKEN)) return true;
  sendJson(
    response,
    401,
    { error: "访问口令不正确，请在 App 的连接设置中检查" },
    { "WWW-Authenticate": "Bearer" }
  );
  return false;
}

async function readJsonBody(request, maxBytes = 1024 * 1024) {
  let size = 0;
  const chunks = [];
  for await (const chunk of request) {
    size += chunk.length;
    if (size > maxBytes) {
      throw new Error("BODY_TOO_LARGE");
    }
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new Error("INVALID_JSON");
  }
}

function getClientKey(request) {
  const forwarded = request.headers["x-forwarded-for"];
  if (typeof forwarded === "string" && forwarded.trim()) {
    return forwarded.split(",")[0].trim();
  }
  return request.socket.remoteAddress || "unknown";
}

function isDirectLocalRequest(request) {
  if (request.headers["cf-connecting-ip"]) return false;
  const host = String(request.headers.host || "").split(":")[0].toLowerCase();
  const remoteAddress = request.socket.remoteAddress || "";
  const hostAllowed = host === "127.0.0.1" || host === "localhost" || host === "[::1]";
  const remoteAllowed =
    remoteAddress === "127.0.0.1" ||
    remoteAddress === "::1" ||
    remoteAddress === "::ffff:127.0.0.1";
  return hostAllowed && remoteAllowed;
}

function setEnvValue(content, key, value) {
  const line = `${key}=${String(value).replace(/[\r\n]/g, "")}`;
  const matcher = new RegExp(`^${key}=.*$`, "m");
  if (matcher.test(content)) return content.replace(matcher, line);
  return `${content.trimEnd()}${content.trim() ? "\n" : ""}${line}\n`;
}

function persistModelConfiguration(envPath, modelConfig) {
  let content = "";
  if (existsSync(envPath)) {
    content = readFileSync(envPath, "utf8");
  }
  content = setEnvValue(content, "MODEL_BASE_URL", modelConfig.baseUrl);
  content = setEnvValue(content, "MODEL_API_KEY", modelConfig.apiKey);
  content = setEnvValue(content, "MODEL_NAME", modelConfig.name);
  writeFileSync(envPath, content, "utf8");
}

function createRateLimiter(limit) {
  const buckets = new Map();
  return {
    check(key) {
      if (!Number.isFinite(limit) || limit <= 0) return { allowed: true };
      const now = Date.now();
      const current = buckets.get(key);
      if (!current || now - current.startedAt >= RATE_WINDOW_MS) {
        buckets.set(key, { count: 1, startedAt: now });
        return { allowed: true };
      }
      if (current.count >= limit) {
        return {
          allowed: false,
          retryAfter: Math.ceil((RATE_WINDOW_MS - (now - current.startedAt)) / 1000)
        };
      }
      current.count += 1;
      return { allowed: true };
    }
  };
}

function quotaDateKey(timestamp, timeZone = "Asia/Shanghai") {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).format(new Date(timestamp));
}

function createRequestQuota({
  storagePath,
  dailyLimit,
  monthlyLimit,
  timeZone = "Asia/Shanghai"
}) {
  const emptyUsage = () => ({
    date: quotaDateKey(Date.now(), timeZone),
    month: quotaDateKey(Date.now(), timeZone).slice(0, 7),
    dailyRequests: 0,
    monthlyRequests: 0,
    dailyTokens: 0,
    monthlyTokens: 0
  });

  let usage = emptyUsage();
  if (storagePath && existsSync(storagePath)) {
    try {
      const saved = JSON.parse(readFileSync(storagePath, "utf8"));
      if (saved && typeof saved === "object") usage = { ...usage, ...saved };
    } catch {
      usage = emptyUsage();
    }
  }

  const normalizeWindow = () => {
    const today = quotaDateKey(Date.now(), timeZone);
    const month = today.slice(0, 7);
    if (usage.date !== today) {
      usage.date = today;
      usage.dailyRequests = 0;
      usage.dailyTokens = 0;
    }
    if (usage.month !== month) {
      usage.month = month;
      usage.monthlyRequests = 0;
      usage.monthlyTokens = 0;
    }
  };

  const persist = () => {
    if (!storagePath) return;
    mkdirSync(dirname(storagePath), { recursive: true });
    const temporaryPath = `${storagePath}.tmp`;
    writeFileSync(temporaryPath, JSON.stringify(usage, null, 2), "utf8");
    renameSync(temporaryPath, storagePath);
  };

  return {
    reserve() {
      normalizeWindow();
      if (dailyLimit > 0 && usage.dailyRequests >= dailyLimit) {
        return {
          allowed: false,
          message: `今日模型额度已用完（${dailyLimit} 次），请明天再试`
        };
      }
      if (monthlyLimit > 0 && usage.monthlyRequests >= monthlyLimit) {
        return {
          allowed: false,
          message: `本月模型额度已用完（${monthlyLimit} 次），请调整额度或等待下月`
        };
      }
      usage.dailyRequests += 1;
      usage.monthlyRequests += 1;
      persist();
      return { allowed: true };
    },
    recordTokens(tokenUsage) {
      const total = Number(tokenUsage?.total_tokens || 0);
      if (!Number.isFinite(total) || total <= 0) return;
      usage.dailyTokens += total;
      usage.monthlyTokens += total;
      persist();
    },
    snapshot() {
      normalizeWindow();
      return {
        date: usage.date,
        month: usage.month,
        dailyRequests: usage.dailyRequests,
        dailyLimit,
        monthlyRequests: usage.monthlyRequests,
        monthlyLimit,
        dailyTokens: usage.dailyTokens,
        monthlyTokens: usage.monthlyTokens
      };
    }
  };
}

function modelEndpoint(baseUrl) {
  const base = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!base) return "";
  return base.endsWith("/chat/completions") ? base : `${base}/chat/completions`;
}

function extractMessageContent(messageContent) {
  if (typeof messageContent === "string") return messageContent;
  if (Array.isArray(messageContent)) {
    return messageContent
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part.text === "string") return part.text;
        return "";
      })
      .join("");
  }
  return "";
}

async function callModel({
  modelConfig,
  systemPrompt,
  mode,
  dream,
  duration,
  colorMode,
  instruction
}) {
  const endpoint = modelEndpoint(modelConfig.baseUrl);
  const timeoutMs = Number(modelConfig.timeoutMs || 120000);
  const maxTokens = Number(modelConfig.maxTokens || 7000);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  const productionParameters =
    mode === "analysis"
      ? "本轮没有影视制作参数。"
      : `影视制作参数：
- 总时长：${DURATION_INSTRUCTIONS[duration]}
- 色彩模式：${COLOR_INSTRUCTIONS[colorMode]}`;
  const refinement = instruction
    ? `\n\n用户对本次结果的额外要求：\n${instruction}`
    : "";

  try {
    const upstreamResponse = await fetch(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${modelConfig.apiKey}`,
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        model: modelConfig.name,
        messages: [
          { role: "system", content: systemPrompt },
          {
            role: "user",
            content: `${MODE_INSTRUCTIONS[mode]}\n\n${productionParameters}${refinement}\n\n以下是用户提供的梦境文字原文。请严格以原文为梦境事实来源：\n\n<dream>\n${dream}\n</dream>`
          }
        ],
        temperature: 0.7,
        max_tokens: maxTokens,
        stream: false
      }),
      signal: controller.signal
    });

    const data = await upstreamResponse.json().catch(() => ({}));
    if (!upstreamResponse.ok) {
      const upstreamMessage =
        data?.error?.message || data?.message || `模型接口返回 HTTP ${upstreamResponse.status}`;
      const error = new Error(String(upstreamMessage).slice(0, 500));
      error.statusCode = upstreamResponse.status === 401 ? 502 : 502;
      error.publicMessage =
        upstreamResponse.status === 401
          ? "模型接口认证失败，请检查服务端 MODEL_API_KEY"
          : "模型服务暂时不可用，请稍后重试";
      throw error;
    }

    const messageContent =
      data?.choices?.[0]?.message?.content ??
      data?.output?.choices?.[0]?.message?.content ??
      "";
    const content = extractMessageContent(messageContent).trim();
    if (!content) {
      const error = new Error("模型返回内容为空");
      error.publicMessage = "模型没有返回可用内容，请重试";
      throw error;
    }

    return {
      content,
      model: data.model || modelConfig.name,
      usage: data.usage || null
    };
  } catch (error) {
    if (error.name === "AbortError") {
      const timeoutError = new Error("MODEL_TIMEOUT");
      timeoutError.publicMessage = "模型生成超时，请稍后重试";
      throw timeoutError;
    }
    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function resolveStaticPath(staticRoot, pathname) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decodedPath === "/") decodedPath = "/index.html";
  const normalizedPath = normalize(decodedPath).replace(/^(\.\.(\/|\\|$))+/, "");
  const absolutePath = resolve(staticRoot, `.${normalizedPath}`);
  if (!absolutePath.startsWith(resolve(staticRoot))) return null;
  return absolutePath;
}

function serveStatic(request, response, staticRoot, pathname) {
  const filePath = resolveStaticPath(staticRoot, pathname);
  if (!filePath || !existsSync(filePath)) {
    sendJson(response, 404, { error: "页面不存在" });
    return;
  }

  const stats = statSync(filePath);
  if (!stats.isFile()) {
    sendJson(response, 404, { error: "页面不存在" });
    return;
  }

  const contentType = MIME_TYPES[extname(filePath).toLowerCase()] || "application/octet-stream";
  const cacheControl =
    pathname === "/" || pathname.endsWith(".html")
      ? "no-cache"
      : "public, max-age=3600";
  response.writeHead(200, {
    "Content-Type": contentType,
    "Content-Length": stats.size,
    "Cache-Control": cacheControl
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  createReadStream(filePath).pipe(response);
}

export function createAppServer(options = {}) {
  const env = options.env || process.env;
  const staticRoot = options.staticRoot || DEFAULT_STATIC_ROOT;
  const envPath = options.envPath || join(PROJECT_DIR, ".env");
  const promptPath = options.promptPath || env.SYSTEM_PROMPT_PATH || DEFAULT_PROMPT_PATH;
  let systemPrompt = options.systemPrompt || "";
  if (!systemPrompt && existsSync(promptPath)) {
    systemPrompt = readFileSync(promptPath, "utf8");
  }

  const rateLimit = Number(env.REQUESTS_PER_10_MINUTES || 20);
  const limiter = createRateLimiter(rateLimit);
  const requestQuota = createRequestQuota({
    storagePath: options.usagePath || null,
    dailyLimit: Number(env.DAILY_REQUEST_LIMIT ?? 20),
    monthlyLimit: Number(env.MONTHLY_REQUEST_LIMIT ?? 300),
    timeZone: env.QUOTA_TIME_ZONE || "Asia/Shanghai"
  });
  const modelConfig = {
    baseUrl: String(env.MODEL_BASE_URL || "").trim(),
    apiKey: String(env.MODEL_API_KEY || "").trim(),
    name: String(env.MODEL_NAME || "").trim(),
    timeoutMs: Number(env.MODEL_TIMEOUT_MS || 120000),
    maxTokens: Number(env.MODEL_MAX_TOKENS || 7000)
  };
  const isReady = () =>
    Boolean(
      modelConfig.baseUrl &&
        modelConfig.apiKey &&
        modelConfig.name &&
        systemPrompt.trim()
    );

  return createServer(async (request, response) => {
    if (!applyCors(request, response, env)) return;
    if (request.method === "OPTIONS") {
      response.writeHead(204);
      response.end();
      return;
    }

    const requestUrl = new URL(request.url || "/", `http://${request.headers.host || "localhost"}`);
    const pathname = requestUrl.pathname;

    if (pathname === "/setup" && request.method === "GET") {
      if (!isDirectLocalRequest(request)) {
        sendJson(response, 403, { error: "配置页仅允许从本机访问" });
        return;
      }
      serveStatic(request, response, staticRoot, "/setup.html");
      return;
    }

    if (pathname === "/api/setup/status" && request.method === "GET") {
      if (!isDirectLocalRequest(request)) {
        sendJson(response, 403, { error: "配置接口仅允许从本机访问" });
        return;
      }
      sendJson(response, 200, {
        configured: isReady(),
        apiKeyConfigured: Boolean(modelConfig.apiKey),
        baseUrl: modelConfig.baseUrl,
        model: modelConfig.name || null
      });
      return;
    }

    if (pathname === "/api/setup" && request.method === "POST") {
      if (!isDirectLocalRequest(request)) {
        sendJson(response, 403, { error: "配置接口仅允许从本机访问" });
        return;
      }

      let body;
      try {
        body = await readJsonBody(request, 256 * 1024);
      } catch (error) {
        sendJson(response, error.message === "BODY_TOO_LARGE" ? 413 : 400, {
          error: "配置内容格式不正确"
        });
        return;
      }

      const baseUrl = String(body?.baseUrl || "").trim().replace(/\/+$/, "");
      const apiKey = String(body?.apiKey || "").trim();
      const name = String(body?.modelName || "").trim();
      let parsedBaseUrl;
      try {
        parsedBaseUrl = new URL(baseUrl);
      } catch {
        parsedBaseUrl = null;
      }
      if (
        !parsedBaseUrl ||
        !["http:", "https:"].includes(parsedBaseUrl.protocol) ||
        apiKey.length < 8 ||
        apiKey.length > 4096 ||
        !name ||
        name.length > 256 ||
        /[\r\n]/.test(apiKey) ||
        /[\r\n]/.test(name)
      ) {
        sendJson(response, 400, {
          error: "请检查模型代理地址、API Key 和模型/接入点 ID"
        });
        return;
      }

      const nextConfig = {
        ...modelConfig,
        baseUrl,
        apiKey,
        name
      };
      try {
        persistModelConfiguration(envPath, nextConfig);
      } catch {
        sendJson(response, 500, {
          error: "无法保存 .env，请检查项目目录写入权限"
        });
        return;
      }
      modelConfig.baseUrl = nextConfig.baseUrl;
      modelConfig.apiKey = nextConfig.apiKey;
      modelConfig.name = nextConfig.name;

      sendJson(response, 200, {
        ok: true,
        configured: isReady(),
        model: modelConfig.name
      });
      return;
    }

    if (pathname === "/api/health" && request.method === "GET") {
      if (!requireAccessToken(request, response, env)) return;
      sendJson(response, 200, {
        ok: true,
        ready: isReady(),
        model: isReady() ? modelConfig.name : null,
        promptLoaded: Boolean(systemPrompt.trim()),
        usage: requestQuota.snapshot(),
        version: "1.0.0"
      });
      return;
    }

    if (pathname === "/api/generate" && request.method === "POST") {
      if (!requireAccessToken(request, response, env)) return;

      const rate = limiter.check(getClientKey(request));
      if (!rate.allowed) {
        sendJson(
          response,
          429,
          { error: "生成请求过于频繁，请稍后再试" },
          { "Retry-After": String(rate.retryAfter) }
        );
        return;
      }

      if (!isReady()) {
        sendJson(response, 503, {
          error: "模型代理尚未配置，请检查服务端 MODEL_BASE_URL、MODEL_API_KEY、MODEL_NAME 和提示词文件"
        });
        return;
      }

      let body;
      try {
        body = await readJsonBody(request);
      } catch (error) {
        sendJson(response, error.message === "BODY_TOO_LARGE" ? 413 : 400, {
          error:
            error.message === "BODY_TOO_LARGE"
              ? "梦境文字过长"
              : "请求内容不是合法 JSON"
        });
        return;
      }

      const mode = body?.mode;
      const dream = typeof body?.dream === "string" ? body.dream.trim() : "";
      const duration = String(body?.duration || "auto");
      const colorMode = String(body?.colorMode || "realistic");
      const instruction =
        typeof body?.instruction === "string" ? body.instruction.trim() : "";
      if (!Object.hasOwn(MODE_INSTRUCTIONS, mode)) {
        sendJson(response, 400, { error: "请选择解析、影视或全部模式" });
        return;
      }
      if (!Object.hasOwn(DURATION_INSTRUCTIONS, duration)) {
        sendJson(response, 400, { error: "成片时长参数无效" });
        return;
      }
      if (!Object.hasOwn(COLOR_INSTRUCTIONS, colorMode)) {
        sendJson(response, 400, { error: "色彩模式参数无效" });
        return;
      }
      if (instruction.length > 500) {
        sendJson(response, 400, { error: "额外修改要求不能超过500个字符" });
        return;
      }
      if (dream.length < 4) {
        sendJson(response, 400, { error: "梦境描述过短" });
        return;
      }
      if (dream.length > 8000) {
        sendJson(response, 413, { error: "梦境描述不能超过 8000 个字符" });
        return;
      }

      const quota = requestQuota.reserve();
      if (!quota.allowed) {
        sendJson(response, 429, {
          error: quota.message,
          usage: requestQuota.snapshot()
        });
        return;
      }

      const requestId = randomUUID();
      try {
        const result = await callModel({
          modelConfig,
          systemPrompt,
          mode,
          dream,
          duration,
          colorMode,
          instruction
        });
        requestQuota.recordTokens(result.usage);
        sendJson(
          response,
          200,
          {
            id: requestId,
            content: result.content,
            model: result.model,
            usage: result.usage
          },
          { "X-Request-Id": requestId }
        );
      } catch (error) {
        sendJson(
          response,
          error.statusCode || 502,
          {
            error: error.publicMessage || "生成失败，请稍后重试",
            requestId
          },
          { "X-Request-Id": requestId }
        );
      }
      return;
    }

    if (request.method === "GET" || request.method === "HEAD") {
      serveStatic(request, response, staticRoot, pathname);
      return;
    }

    sendJson(response, 405, { error: "不支持的请求方法" });
  });
}

const isMain =
  process.argv[1] &&
  pathToFileURL(resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const env = process.env;
  const port = Number(env.PORT || 8787);
  const host = env.HOST || "0.0.0.0";
  const server = createAppServer({
    env,
    usagePath: env.QUOTA_STORAGE_PATH || join(PROJECT_DIR, "data", "usage.json")
  });
  server.listen(port, host, () => {
    const ready = Boolean(
      env.MODEL_BASE_URL && env.MODEL_API_KEY && env.MODEL_NAME
    );
    console.log(`梦溯 App: http://localhost:${port}`);
    console.log(ready ? "模型代理已配置" : "模型代理未配置，请复制 .env.example 为 .env");
  });
}
