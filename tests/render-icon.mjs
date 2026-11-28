import { writeFile } from "node:fs/promises";

const port = process.env.EDGE_DEBUG_PORT || "9337";
const size = Number(process.env.MENGSU_ICON_SIZE || 180);
const targetUrl =
  process.env.MENGSU_ICON_URL || "http://127.0.0.1:8787/assets/icon-render.html";
const output =
  process.env.MENGSU_ICON_OUTPUT ||
  "www/assets/apple-touch-icon.png";

async function findTarget() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/json/list`);
      if (response.ok) {
        const targets = await response.json();
        const target = targets.find((item) => item.type === "page");
        if (target) return target;
      }
    } catch {
      // Edge is still starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Edge DevTools endpoint did not become available");
}

const target = await findTarget();
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => {
  socket.addEventListener("open", resolve, { once: true });
  socket.addEventListener("error", reject, { once: true });
});

let id = 0;
const pending = new Map();
socket.addEventListener("message", (event) => {
  const message = JSON.parse(event.data);
  if (!message.id || !pending.has(message.id)) return;
  const { resolve, reject } = pending.get(message.id);
  pending.delete(message.id);
  if (message.error) reject(new Error(message.error.message));
  else resolve(message.result);
});

function command(method, params = {}) {
  id += 1;
  const commandId = id;
  return new Promise((resolve, reject) => {
    pending.set(commandId, { resolve, reject });
    socket.send(JSON.stringify({ id: commandId, method, params }));
  });
}

await command("Page.enable");
await command("Emulation.setDeviceMetricsOverride", {
  width: size,
  height: size,
  deviceScaleFactor: 1,
  mobile: false,
  screenWidth: size,
  screenHeight: size
});
await command("Page.navigate", { url: targetUrl });
await new Promise((resolve) => setTimeout(resolve, 1200));
const screenshot = await command("Page.captureScreenshot", {
  format: "png",
  fromSurface: true,
  captureBeyondViewport: false
});
await writeFile(output, Buffer.from(screenshot.data, "base64"));
socket.close();
console.log(`ICON_RENDERED: ${output}`);
