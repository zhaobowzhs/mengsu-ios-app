import { writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";

const port = process.env.EDGE_DEBUG_PORT || "9335";
const targetUrl = process.env.MENGSU_PREVIEW_URL || "http://127.0.0.1:8787/";
const screenshotPath = process.env.MENGSU_SCREENSHOT || "";
const uiTestContent = [
  "## 梦的象征",
  "",
  "梦境中的河流可以被理解为情绪流动与时间感的交叠。",
  "",
  "| 镜号 | 时长 | 画面 |",
  "|---|---:|---|",
  "| S01 | 3秒 | 河水逆向流过夜色中的桥。 |",
  "",
  "```json",
  '[{"shot_id":"S01","duration":3,"camera_move":"固定","scene_desc":"倒流的河","light":"冷灰","audio_suggest":"水声","positive_prompt":"16:9倒流的河","negative_prompt":"文字"}]',
  "```"
].join("\n");

function readLocalAccessToken() {
  if (process.env.MENGSU_TEST_ACCESS_TOKEN) {
    return process.env.MENGSU_TEST_ACCESS_TOKEN.trim();
  }
  try {
    const content = readFileSync(".env", "utf8");
    return (content.match(/^APP_ACCESS_TOKEN=(.*)$/m)?.[1] || "").trim();
  } catch {
    return "";
  }
}

async function waitForDevtools() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) return await response.json();
    } catch {
      // Edge is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Edge DevTools endpoint did not become available");
}

function connect(webSocketUrl) {
  const socket = new WebSocket(webSocketUrl);
  const pending = new Map();
  const events = [];
  let sequence = 0;

  socket.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      const { resolve, reject } = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) reject(new Error(message.error.message));
      else resolve(message.result);
      return;
    }
    events.push(message);
  });

  return {
    socket,
    events,
    async ready() {
      if (socket.readyState === WebSocket.OPEN) return;
      await new Promise((resolve, reject) => {
        socket.addEventListener("open", resolve, { once: true });
        socket.addEventListener("error", reject, { once: true });
      });
    },
    send(method, params = {}) {
      sequence += 1;
      const id = sequence;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        socket.send(JSON.stringify({ id, method, params }));
      });
    }
  };
}

async function evaluate(client, expression) {
  const result = await client.send("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (result.exceptionDetails) {
    throw new Error(result.exceptionDetails.text || "Browser evaluation failed");
  }
  return result.result.value;
}

const targets = await waitForDevtools();
const pageTarget =
  targets.find((target) => target.type === "page" && target.url.startsWith("http")) ||
  targets.find((target) => target.type === "page");
if (!pageTarget) throw new Error("No browser page target found");

const client = connect(pageTarget.webSocketDebuggerUrl);
await client.ready();
await client.send("Runtime.enable");
await client.send("Page.enable");
await client.send("Log.enable");
const accessToken = readLocalAccessToken();
if (accessToken) {
  await client.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
      try {
        const saved = JSON.parse(localStorage.getItem("mengsu.settings.v1") || "{}");
        localStorage.setItem("mengsu.settings.v1", JSON.stringify({
          apiBase: location.origin,
          accessToken: ${JSON.stringify(accessToken)}
        }));
      } catch {}
    `
  });
}
await client.send("Emulation.setDeviceMetricsOverride", {
  width: 390,
  height: 844,
  deviceScaleFactor: 3,
  mobile: true,
  screenWidth: 390,
  screenHeight: 844
});
if (accessToken) {
  const connectPayload = Buffer.from(
    JSON.stringify({
      apiBase: new URL(targetUrl).origin,
      accessToken
    })
  ).toString("base64url");
  await client.send("Page.navigate", {
    url: `${targetUrl}#connect=${connectPayload}`
  });
  await new Promise((resolve) => setTimeout(resolve, 900));
  const connectionLink = await evaluate(
    client,
    `(() => {
      const saved = JSON.parse(localStorage.getItem("mengsu.settings.v1") || "{}");
      return {
        hashCleared: location.hash === "",
        settingsSaved: Boolean(saved.accessToken),
        apiBase: saved.apiBase
      };
    })()`
  );
  if (
    !connectionLink.hashCleared ||
    !connectionLink.settingsSaved ||
    connectionLink.apiBase !== new URL(targetUrl).origin
  ) {
    throw new Error("Private connection link was not applied and cleared correctly");
  }
}
await client.send("Page.navigate", { url: targetUrl });
await new Promise((resolve) => setTimeout(resolve, 1800));

const metrics = await evaluate(
  client,
  `(() => {
    const shell = document.querySelector(".app-shell");
    const hero = document.querySelector(".hero-card");
    const modes = document.querySelector(".mode-grid");
    return {
      title: document.title,
      readyState: document.readyState,
      viewport: window.innerWidth,
      scrollWidth: document.documentElement.scrollWidth,
      shellWidth: shell?.getBoundingClientRect().width,
      heroRight: hero?.getBoundingClientRect().right,
      modesRight: modes?.getBoundingClientRect().right,
      selectedMode: document.querySelector(".mode-card.is-selected")?.dataset.mode,
      hasSettingsButton: Boolean(document.querySelector("#settingsButton")),
      hasGenerateButton: Boolean(document.querySelector("#generateButton"))
    };
  })()`
);

if (metrics.scrollWidth > metrics.viewport + 1) {
  throw new Error(
    `Horizontal overflow detected: viewport=${metrics.viewport}, scrollWidth=${metrics.scrollWidth}`
  );
}
if (metrics.selectedMode !== "all") {
  throw new Error(`Expected default mode "all", received "${metrics.selectedMode}"`);
}
if (!metrics.hasSettingsButton || !metrics.hasGenerateButton) {
  throw new Error("Required app controls are missing");
}

let initialScreenshot = null;
if (screenshotPath) {
  initialScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
}

const interaction = await evaluate(
  client,
  `(async () => {
    document.querySelector('[data-mode="storyboard"]').click();
    const selected = document.querySelector(".mode-card.is-selected")?.dataset.mode;
    document.querySelector('[data-duration="30"]').click();
    document.querySelector('[data-color="dark"]').click();
    const controlsVisible = !document.querySelector("#storyboardControls").hidden;
    const selectedDuration = document.querySelector("[data-duration].is-selected")?.dataset.duration;
    const selectedColor = document.querySelector("[data-color].is-selected")?.dataset.color;
    document.querySelector("#generateButton").click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const emptyFormToast = document.querySelector("#toast").textContent;
    document.querySelector("#dreamInput").value = "我梦见自己站在一条倒流的河边。";
    document.querySelector("#dreamInput").dispatchEvent(new Event("input", { bubbles: true }));
    return {
      selected,
      controlsVisible,
      selectedDuration,
      selectedColor,
      emptyFormToast,
      characterCount: document.querySelector("#characterCount").textContent,
      composeVisible: !document.querySelector("#composeView").hidden,
      generateLabel: document.querySelector("#generateLabel").textContent
    };
  })()`
);

if (interaction.selected !== "storyboard") {
  throw new Error("Mode selection did not update");
}
if (
  !interaction.controlsVisible ||
  interaction.selectedDuration !== "30" ||
  interaction.selectedColor !== "dark"
) {
  throw new Error("Storyboard controls did not update");
}
if (!interaction.characterCount.startsWith("15 /")) {
  throw new Error(`Unexpected character count: ${interaction.characterCount}`);
}
if (!interaction.emptyFormToast) {
  throw new Error("Empty generation did not surface a validation message");
}
if (interaction.generateLabel !== "生成分镜") {
  throw new Error("Generate button label changed unexpectedly");
}

const generationInteraction = await evaluate(
  client,
  `(async () => {
    const nativeFetch = window.fetch;
    window.__mengsuRequests = [];
    window.fetch = async (url, options) => {
      if (String(url).endsWith("/api/generate")) {
        window.__mengsuRequests.push(JSON.parse(options.body));
        await new Promise((resolve) => setTimeout(resolve, 220));
        return new Response(JSON.stringify({
          id: "browser-generation-check",
          content: ${JSON.stringify(uiTestContent)},
          model: "浏览器测试模型"
        }), {
          status: 200,
          headers: { "Content-Type": "application/json" }
        });
      }
      return nativeFetch(url, options);
    };
    document.querySelector("#generateButton").click();
    const loadingShown = !document.querySelector("#loadingView").hidden;
    await new Promise((resolve) => setTimeout(resolve, 750));
    const firstRequest = window.__mengsuRequests[0] || {};
    document.querySelector('[data-refine="concise"]').click();
    await new Promise((resolve) => setTimeout(resolve, 750));
    return {
      loadingShown,
      resultVisible: !document.querySelector("#resultView").hidden,
      hasShotCards: document.querySelectorAll("#resultContent .shot-card").length > 0,
      hasJsonAction: !document.querySelector("#copyJsonButton").hidden,
      hasOriginalDream: Boolean(document.querySelector("#resultDream").textContent),
      model: document.querySelector("#resultModel").textContent,
      firstRequest,
      requestCount: window.__mengsuRequests.length,
      lastInstruction: window.__mengsuRequests.at(-1)?.instruction || "",
      scrollWidth: document.documentElement.scrollWidth,
      viewport: window.innerWidth
    };
  })()`
);

if (
  !generationInteraction.loadingShown ||
  !generationInteraction.resultVisible ||
  !generationInteraction.hasShotCards ||
  !generationInteraction.hasOriginalDream ||
  !generationInteraction.hasJsonAction
) {
  throw new Error("Successful browser generation did not render the complete result");
}
if (generationInteraction.model !== "浏览器测试模型") {
  throw new Error("Model name was not rendered from the proxy response");
}
if (
  generationInteraction.firstRequest.duration !== "30" ||
  generationInteraction.firstRequest.colorMode !== "dark"
) {
  throw new Error("Storyboard parameters were not sent to the API");
}
if (
  generationInteraction.requestCount !== 2 ||
  !generationInteraction.lastInstruction.includes("更简洁")
) {
  throw new Error("Quick refinement did not trigger a revised generation");
}
if (generationInteraction.scrollWidth > generationInteraction.viewport + 1) {
  throw new Error("Generated result introduced horizontal page overflow");
}
await evaluate(client, `document.querySelector("#backButton").click()`);

if (screenshotPath) {
  await writeFile(screenshotPath, Buffer.from(initialScreenshot.data, "base64"));

  await evaluate(
    client,
    `(() => {
      document.querySelector("#settingsButton").click();
      return !document.querySelector("#settingsBackdrop").hidden;
    })()`
  );
  await new Promise((resolve) => setTimeout(resolve, 2700));
  const settingsScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    screenshotPath.replace(/\.png$/i, "-settings.png"),
    Buffer.from(settingsScreenshot.data, "base64")
  );
  await evaluate(client, `document.querySelector("#closeSettingsButton").click()`);

  await evaluate(
    client,
    `localStorage.setItem("mengsu.history.v1", JSON.stringify([{
      id: "visual-check",
      mode: "storyboard",
      dream: "我梦见一条倒流的河。",
      content: ${JSON.stringify(uiTestContent)},
      model: "测试模型",
      createdAt: new Date().toISOString()
    }]))`
  );
  await client.send("Page.reload");
  await new Promise((resolve) => setTimeout(resolve, 1200));
  const resultInteraction = await evaluate(
    client,
    `(async () => {
      document.querySelector(".history-item")?.click();
      await new Promise((resolve) => setTimeout(resolve, 250));
      return {
        resultVisible: !document.querySelector("#resultView").hidden,
        hasShotCards: document.querySelectorAll("#resultContent .shot-card").length > 0,
        hasJsonAction: !document.querySelector("#copyJsonButton").hidden,
        scrollWidth: document.documentElement.scrollWidth,
        viewport: window.innerWidth
      };
    })()`
  );
  if (
    !resultInteraction.resultVisible ||
    !resultInteraction.hasShotCards ||
    !resultInteraction.hasJsonAction
  ) {
    throw new Error("Result view did not render mobile shot cards and the JSON action");
  }
  if (resultInteraction.scrollWidth > resultInteraction.viewport + 1) {
    throw new Error("Result view introduced horizontal page overflow");
  }
  const resultScreenshot = await client.send("Page.captureScreenshot", {
    format: "png",
    captureBeyondViewport: false
  });
  await writeFile(
    screenshotPath.replace(/\.png$/i, "-result.png"),
    Buffer.from(resultScreenshot.data, "base64")
  );
}

const browserErrors = client.events
  .filter(
    (event) =>
      event.method === "Runtime.exceptionThrown" ||
      (event.method === "Log.entryAdded" && event.params?.entry?.level === "error")
  )
  .map((event) => event.params?.entry?.text || event.params?.exceptionDetails?.text)
  .filter(Boolean);
if (browserErrors.length) {
  throw new Error(`Browser errors: ${browserErrors.join(" | ")}`);
}

console.log(
  JSON.stringify(
    {
      result: "BROWSER_SMOKE_PASSED",
      metrics,
      interaction,
      screenshotPath: screenshotPath || null
    },
    null,
    2
  )
);
client.socket.close();
