import { writeFile } from "node:fs/promises";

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
await client.send("Emulation.setDeviceMetricsOverride", {
  width: 390,
  height: 844,
  deviceScaleFactor: 3,
  mobile: true,
  screenWidth: 390,
  screenHeight: 844
});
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
    document.querySelector("#generateButton").click();
    await new Promise((resolve) => setTimeout(resolve, 100));
    const emptyFormToast = document.querySelector("#toast").textContent;
    document.querySelector("#dreamInput").value = "我梦见自己站在一条倒流的河边。";
    document.querySelector("#dreamInput").dispatchEvent(new Event("input", { bubbles: true }));
    return {
      selected,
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
if (!interaction.characterCount.startsWith("15 /")) {
  throw new Error(`Unexpected character count: ${interaction.characterCount}`);
}
if (!interaction.emptyFormToast) {
  throw new Error("Empty generation did not surface a validation message");
}
if (interaction.generateLabel !== "入梦") {
  throw new Error("Generate button label changed unexpectedly");
}

const generationInteraction = await evaluate(
  client,
  `(async () => {
    const nativeFetch = window.fetch;
    window.fetch = async (url, options) => {
      if (String(url).endsWith("/api/generate")) {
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
    return {
      loadingShown,
      resultVisible: !document.querySelector("#resultView").hidden,
      hasTable: Boolean(document.querySelector("#resultContent table")),
      hasJsonAction: !document.querySelector("#copyJsonButton").hidden,
      model: document.querySelector("#resultModel").textContent,
      scrollWidth: document.documentElement.scrollWidth,
      viewport: window.innerWidth
    };
  })()`
);

if (
  !generationInteraction.loadingShown ||
  !generationInteraction.resultVisible ||
  !generationInteraction.hasTable ||
  !generationInteraction.hasJsonAction
) {
  throw new Error("Successful browser generation did not render the complete result");
}
if (generationInteraction.model !== "浏览器测试模型") {
  throw new Error("Model name was not rendered from the proxy response");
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
        hasTable: Boolean(document.querySelector("#resultContent table")),
        hasJsonAction: !document.querySelector("#copyJsonButton").hidden,
        scrollWidth: document.documentElement.scrollWidth,
        viewport: window.innerWidth
      };
    })()`
  );
  if (!resultInteraction.resultVisible || !resultInteraction.hasTable || !resultInteraction.hasJsonAction) {
    throw new Error("Result view did not render the table and JSON action");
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
