const SETTINGS_KEY = "mengsu.settings.v1";
const HISTORY_KEY = "mengsu.history.v1";
const MAX_HISTORY = 12;

const MODE_META = {
  analysis: {
    label: "解析模式",
    short: "梦境解析",
    eyebrow: "SYMBOLIC READING",
    title: "梦的回声",
    cta: "开始解析"
  },
  storyboard: {
    label: "影视模式",
    short: "影视分镜",
    eyebrow: "CINEMATIC STORYBOARD",
    title: "一梦入镜",
    cta: "生成分镜"
  },
  all: {
    label: "全部模式",
    short: "解析与分镜",
    eyebrow: "DREAM ATLAS",
    title: "梦里见万象",
    cta: "开始解析与分镜"
  }
};

const loadingPhrases = [
  ["正在追溯梦的纹理", "让零散的片段，在光影中慢慢显形。"],
  ["正在辨认潜藏的回声", "不急着下结论，只让象征自己浮出水面。"],
  ["正在编排梦的镜头", "保留跳跃、错位与不合常理的部分。"],
  ["仍在穿行", "内容较长时，需要一点时间把万象收拢成帧。"]
];

const state = {
  mode: "all",
  duration: "auto",
  colorMode: "realistic",
  currentRecord: null,
  requestController: null,
  configCheckController: null,
  loadingTimer: null,
  toastTimer: null
};

const elements = {
  composeView: document.querySelector("#composeView"),
  resultView: document.querySelector("#resultView"),
  loadingView: document.querySelector("#loadingView"),
  modeButtons: [...document.querySelectorAll(".mode-card")],
  promptChips: [...document.querySelectorAll(".prompt-chips button")],
  storyboardControls: document.querySelector("#storyboardControls"),
  durationButtons: [...document.querySelectorAll("[data-duration]")],
  colorButtons: [...document.querySelectorAll("[data-color]")],
  dreamInput: document.querySelector("#dreamInput"),
  characterCount: document.querySelector("#characterCount"),
  generateButton: document.querySelector("#generateButton"),
  generateLabel: document.querySelector("#generateLabel"),
  configNotice: document.querySelector("#configNotice"),
  settingsButton: document.querySelector("#settingsButton"),
  settingsBackdrop: document.querySelector("#settingsBackdrop"),
  closeSettingsButton: document.querySelector("#closeSettingsButton"),
  settingsForm: document.querySelector("#settingsForm"),
  apiBaseInput: document.querySelector("#apiBaseInput"),
  accessTokenInput: document.querySelector("#accessTokenInput"),
  testConnectionButton: document.querySelector("#testConnectionButton"),
  connectionStatus: document.querySelector("#connectionStatus"),
  connectionDot: document.querySelector("#connectionDot"),
  historySection: document.querySelector("#historySection"),
  historyList: document.querySelector("#historyList"),
  clearHistoryButton: document.querySelector("#clearHistoryButton"),
  backButton: document.querySelector("#backButton"),
  brandButton: document.querySelector("#brandButton"),
  resultDate: document.querySelector("#resultDate"),
  resultEyebrow: document.querySelector("#resultEyebrow"),
  resultTitle: document.querySelector("#resultTitle"),
  resultMode: document.querySelector("#resultMode"),
  resultModel: document.querySelector("#resultModel"),
  resultDream: document.querySelector("#resultDream"),
  resultContent: document.querySelector("#resultContent"),
  refineButtons: [...document.querySelectorAll("[data-refine]")],
  copyButton: document.querySelector("#copyButton"),
  shareButton: document.querySelector("#shareButton"),
  copyJsonButton: document.querySelector("#copyJsonButton"),
  newDreamButton: document.querySelector("#newDreamButton"),
  loadingTitle: document.querySelector("#loadingTitle"),
  loadingCopy: document.querySelector("#loadingCopy"),
  cancelButton: document.querySelector("#cancelButton"),
  toast: document.querySelector("#toast")
};

function defaultApiBase() {
  if (location.protocol === "http:" || location.protocol === "https:") {
    return location.origin;
  }
  return "";
}

function normalizeBase(value) {
  return String(value || "").trim().replace(/\/+$/, "");
}

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "{}");
    return {
      apiBase: normalizeBase(saved.apiBase || defaultApiBase()),
      accessToken: String(saved.accessToken || "")
    };
  } catch {
    return { apiBase: defaultApiBase(), accessToken: "" };
  }
}

function saveSettings(settings) {
  localStorage.setItem(
    SETTINGS_KEY,
    JSON.stringify({
      apiBase: normalizeBase(settings.apiBase),
      accessToken: settings.accessToken || ""
    })
  );
}

function applyConnectionLink() {
  const match = location.hash.match(/^#connect=([A-Za-z0-9_-]+)$/);
  if (!match) return false;
  try {
    const base64 = match[1].replaceAll("-", "+").replaceAll("_", "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const payload = JSON.parse(atob(padded));
    const apiBase = normalizeBase(payload.apiBase);
    const accessToken = String(payload.accessToken || "").trim();
    const parsed = new URL(apiBase);
    if (!["http:", "https:"].includes(parsed.protocol) || !accessToken) return false;
    saveSettings({ apiBase, accessToken });
    history.replaceState(null, "", `${location.pathname}${location.search}`);
    return true;
  } catch {
    return false;
  }
}

function loadHistory() {
  try {
    const history = JSON.parse(localStorage.getItem(HISTORY_KEY) || "[]");
    return Array.isArray(history) ? history.filter(isValidRecord) : [];
  } catch {
    return [];
  }
}

function hasOwn(object, key) {
  return Object.prototype.hasOwnProperty.call(object, key);
}

function createId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (globalThis.crypto?.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let index = 0; index < bytes.length; index += 1) {
      bytes[index] = Math.floor(Math.random() * 256);
    }
  }
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const value = [...bytes].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${value.slice(0, 8)}-${value.slice(8, 12)}-${value.slice(12, 16)}-${value.slice(16, 20)}-${value.slice(20)}`;
}

function isValidRecord(record) {
  return (
    record &&
    typeof record.id === "string" &&
    typeof record.dream === "string" &&
    typeof record.content === "string" &&
    hasOwn(MODE_META, record.mode)
  );
}

function saveHistory(history) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(history.slice(0, MAX_HISTORY)));
}

function authHeaders(settings) {
  const headers = { "Content-Type": "application/json" };
  if (settings.accessToken) {
    headers.Authorization = `Bearer ${settings.accessToken}`;
  }
  return headers;
}

function setMode(mode) {
  if (!hasOwn(MODE_META, mode)) return;
  state.mode = mode;
  for (const button of elements.modeButtons) {
    const selected = button.dataset.mode === mode;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-checked", String(selected));
  }
  elements.generateLabel.textContent = MODE_META[mode].cta;
  elements.storyboardControls.hidden = mode === "analysis";
  updateRefineVisibility(mode);
}

function updateRefineVisibility(mode) {
  for (const button of elements.refineButtons) {
    if (button.dataset.refine === "dark" || button.dataset.refine === "short") {
      button.hidden = mode === "analysis";
    }
  }
}

function selectSegment(buttons, dataKey, value) {
  for (const button of buttons) {
    const selected = button.dataset[dataKey] === value;
    button.classList.toggle("is-selected", selected);
    button.setAttribute("aria-checked", String(selected));
  }
}

function setDuration(duration) {
  if (!["auto", "15", "30", "60"].includes(duration)) return;
  state.duration = duration;
  selectSegment(elements.durationButtons, "duration", duration);
}

function setColorMode(colorMode) {
  if (!["realistic", "dark"].includes(colorMode)) return;
  state.colorMode = colorMode;
  selectSegment(elements.colorButtons, "color", colorMode);
}

function showOnly(viewName) {
  elements.composeView.hidden = viewName !== "compose";
  elements.resultView.hidden = viewName !== "result";
  elements.loadingView.hidden = viewName !== "loading";
  document.body.classList.toggle("is-busy", viewName === "loading");
  window.scrollTo({ top: 0, behavior: "auto" });
}

async function refreshConfigNotice() {
  const settings = loadSettings();
  state.configCheckController?.abort();
  if (!settings.apiBase) {
    elements.configNotice.hidden = false;
    return;
  }

  elements.configNotice.hidden = true;
  const controller = new AbortController();
  state.configCheckController = controller;
  const timeout = window.setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetch(`${settings.apiBase}/api/health`, {
      headers: authHeaders(settings),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    elements.configNotice.hidden = response.ok && data.ready === true;
  } catch {
    elements.configNotice.hidden = false;
  } finally {
    window.clearTimeout(timeout);
    if (state.configCheckController === controller) {
      state.configCheckController = null;
    }
  }
}

function openSettings() {
  const settings = loadSettings();
  elements.apiBaseInput.value = settings.apiBase || defaultApiBase();
  elements.accessTokenInput.value = settings.accessToken;
  elements.connectionDot.className = "status-dot";
  elements.connectionStatus.textContent = "尚未检测";
  elements.settingsBackdrop.hidden = false;
  document.body.classList.add("is-busy");
  window.setTimeout(() => elements.apiBaseInput.focus(), 120);
}

function closeSettings() {
  elements.settingsBackdrop.hidden = true;
  document.body.classList.remove("is-busy");
  elements.settingsButton.focus();
}

function setConnectionStatus(kind, message) {
  elements.connectionDot.className = `status-dot ${kind ? `is-${kind}` : ""}`;
  elements.connectionStatus.textContent = message;
}

async function testConnection() {
  const apiBase = normalizeBase(elements.apiBaseInput.value);
  if (!apiBase) {
    setConnectionStatus("bad", "请先填写代理地址");
    return;
  }

  setConnectionStatus("", "正在连接…");
  elements.testConnectionButton.disabled = true;
  const controller = new AbortController();
  let timedOut = false;
  const timeout = window.setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, 12000);
  try {
    const response = await fetch(`${apiBase}/api/health`, {
      headers: authHeaders({
        apiBase,
        accessToken: elements.accessTokenInput.value.trim()
      }),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `连接失败（HTTP ${response.status}）`);
    }
    if (data.ready) {
      const usage = data.usage;
      const quotaText =
        usage && Number(usage.dailyLimit) > 0
          ? ` · 今日 ${usage.dailyRequests}/${usage.dailyLimit} 次`
          : "";
      setConnectionStatus("good", `连接正常 · ${data.model || "模型已就绪"}${quotaText}`);
    } else {
      setConnectionStatus("bad", "代理在线，但服务端尚未配置模型");
    }
  } catch (error) {
    setConnectionStatus(
      "bad",
      timedOut || error.name === "AbortError" ? "连接超时" : error.message || "无法连接代理"
    );
  } finally {
    window.clearTimeout(timeout);
    elements.testConnectionButton.disabled = false;
  }
}

function getPublicErrorMessage(error) {
  if (error?.name === "AbortError") return "已停止本次生成";
  if (error?.name === "TimeoutError") return "生成超时，请稍后重试或缩短梦境描述";
  if (typeof error?.message === "string" && error.message.trim()) return error.message.trim();
  return "生成失败，请检查连接设置后重试";
}

async function generateDream() {
  const dream = elements.dreamInput.value.trim();
  if (dream.length < 4) {
    showToast("请先写下梦中最想记住的一幕");
    elements.dreamInput.focus();
    return;
  }

  const settings = loadSettings();
  if (!settings.apiBase) {
    openSettings();
    showToast("请先填写模型代理地址");
    return;
  }

  await runGeneration({
    dream,
    mode: state.mode,
    duration: state.duration,
    colorMode: state.colorMode,
    instruction: "",
    failureView: "compose"
  });
}

async function runGeneration({
  dream,
  mode,
  duration = "auto",
  colorMode = "realistic",
  instruction = "",
  failureView = "compose"
}) {
  const settings = loadSettings();
  showOnly("loading");
  startLoadingPhrases();
  state.requestController = new AbortController();

  try {
    const response = await fetch(`${settings.apiBase}/api/generate`, {
      method: "POST",
      headers: authHeaders(settings),
      body: JSON.stringify({
        mode,
        dream,
        duration,
        colorMode,
        instruction
      }),
      signal: state.requestController.signal
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `服务返回错误（HTTP ${response.status}）`);
    }
    if (typeof data.content !== "string" || !data.content.trim()) {
      throw new Error("模型没有返回可用内容");
    }

    const record = {
      id: typeof data.id === "string" && data.id ? data.id : createId(),
      mode,
      dream,
      content: data.content,
      model: typeof data.model === "string" ? data.model : "",
      duration,
      colorMode,
      createdAt: new Date().toISOString()
    };

    const history = [record, ...loadHistory().filter((item) => item.id !== record.id)];
    saveHistory(history);
    renderHistory(history);
    renderRecord(record);
    showOnly("result");
  } catch (error) {
    if (failureView === "result" && state.currentRecord) {
      renderRecord(state.currentRecord);
      showOnly("result");
    } else {
      showOnly("compose");
    }
    showToast(getPublicErrorMessage(error));
  } finally {
    stopLoadingPhrases();
    state.requestController = null;
  }
}

async function refineCurrentRecord(action) {
  const record = state.currentRecord;
  if (!record) return;

  const instructions = {
    concise: "在不省略关键梦境依据的前提下，把内容写得更简洁；合并重复表达，保留核心象征与结论。",
    alternative: "保留原有分析框架，但围绕最突出的意象补充至少一种有区分度的不同解释，不要重复已有段落。",
    dark: "将影视部分的色彩改成氛围感暗调模式：冷灰幽暗、薄雾、柔焦、低照度；梦境事件仍严格忠于原文。",
    short: "将影视方案控制在30秒内，重新分配分段和镜头时长，不删除原文中的关键事件。",
    retry: "保持相同模式与梦境原文，重新生成一版更完整、清楚的结果。"
  };
  if (!hasOwn(instructions, action)) return;

  await runGeneration({
    dream: record.dream,
    mode: record.mode,
    duration: action === "short" ? "30" : record.duration || state.duration,
    colorMode: action === "dark" ? "dark" : record.colorMode || state.colorMode,
    instruction: instructions[action],
    failureView: "result"
  });
}

function startLoadingPhrases() {
  let index = 0;
  setLoadingPhrase(index);
  state.loadingTimer = window.setInterval(() => {
    index = (index + 1) % loadingPhrases.length;
    setLoadingPhrase(index);
  }, 6500);
}

function setLoadingPhrase(index) {
  const [title, copy] = loadingPhrases[index];
  elements.loadingTitle.textContent = title;
  elements.loadingCopy.textContent = copy;
}

function stopLoadingPhrases() {
  if (state.loadingTimer) {
    window.clearInterval(state.loadingTimer);
    state.loadingTimer = null;
  }
}

function cancelGeneration() {
  state.requestController?.abort();
}

function renderHistory(history = loadHistory()) {
  elements.historySection.hidden = history.length === 0;
  elements.historyList.replaceChildren();

  for (const record of history.slice(0, 6)) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "history-item";
    button.dataset.recordId = record.id;

    const excerpt = document.createElement("span");
    excerpt.className = "history-excerpt";
    excerpt.textContent = record.dream;

    const mode = document.createElement("span");
    mode.className = "history-mode";
    mode.textContent = MODE_META[record.mode].short;

    const meta = document.createElement("span");
    meta.className = "history-meta";
    const date = document.createElement("span");
    date.textContent = formatRecordDate(record.createdAt);
    const hint = document.createElement("span");
    hint.textContent = "重读";
    meta.append(date, hint);

    button.append(excerpt, mode, meta);
    button.addEventListener("click", () => {
      renderRecord(record);
      showOnly("result");
    });
    elements.historyList.append(button);
  }
}

function renderRecord(record) {
  state.currentRecord = record;
  const mode = MODE_META[record.mode];
  elements.resultEyebrow.textContent = mode.eyebrow;
  elements.resultTitle.textContent = mode.title;
  elements.resultMode.textContent = mode.label;
  elements.resultModel.textContent = record.model || "梦溯模型代理";
  elements.resultDate.textContent = formatRecordDate(record.createdAt, true);
  elements.resultDream.textContent = record.dream;
  updateRefineVisibility(record.mode);
  renderMarkdown(record.content, elements.resultContent);

  const shotJson = extractJsonBlock(record.content);
  elements.copyJsonButton.hidden = !shotJson;
  elements.copyJsonButton.dataset.json = shotJson || "";
}

function formatRecordDate(value, withTime = false) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const options = withTime
    ? { month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" }
    : { month: "numeric", day: "numeric" };
  return new Intl.DateTimeFormat("zh-CN", options).format(date);
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

function formatInline(value) {
  let text = escapeHtml(value);
  text = text.replace(/`([^`\n]+)`/g, "<code>$1</code>");
  text = text.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>");
  text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '<a href="$2" target="_blank" rel="noreferrer">$1</a>');
  return text;
}

function isTableSeparator(line) {
  return /^\s*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?\s*$/.test(line);
}

function splitTableRow(line) {
  return line
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim());
}

function renderMarkdown(markdown, target) {
  const lines = String(markdown).replaceAll("\r\n", "\n").split("\n");
  const html = [];
  let paragraph = [];
  let listType = "";
  let inCode = false;
  let codeLines = [];
  let codeLanguage = "";

  const flushParagraph = () => {
    if (!paragraph.length) return;
    html.push(`<p>${paragraph.map(formatInline).join("<br>")}</p>`);
    paragraph = [];
  };

  const flushList = () => {
    if (listType) {
      html.push(`</${listType}>`);
      listType = "";
    }
  };

  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index];
    const line = rawLine.trimEnd();
    const fenceMatch = line.match(/^```([\w-]*)\s*$/);

    if (fenceMatch) {
      flushParagraph();
      flushList();
      if (!inCode) {
        inCode = true;
        codeLanguage = fenceMatch[1] || "";
        codeLines = [];
      } else {
        const languageClass = codeLanguage ? ` class="language-${escapeHtml(codeLanguage)}"` : "";
        const encodedCode = escapeHtml(codeLines.join("\n"));
        if (codeLanguage.toLowerCase() === "json") {
          html.push(
            `<details class="technical-result"><summary>shot_custom.json · 已生成，点击查看技术结果</summary><pre><code${languageClass}>${encodedCode}</code></pre></details>`
          );
        } else {
          html.push(`<pre><code${languageClass}>${encodedCode}</code></pre>`);
        }
        inCode = false;
        codeLanguage = "";
      }
      continue;
    }

    if (inCode) {
      codeLines.push(rawLine);
      continue;
    }

    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }

    if (
      line.includes("|") &&
      index + 1 < lines.length &&
      isTableSeparator(lines[index + 1])
    ) {
      flushParagraph();
      flushList();
      const headers = splitTableRow(line);
      const rows = [];
      index += 2;
      while (index < lines.length && lines[index].includes("|") && lines[index].trim()) {
        rows.push(splitTableRow(lines[index]));
        index += 1;
      }
      index -= 1;
      const shotIndex = headers.findIndex((cell) => /镜号|镜头/.test(cell));
      const durationIndex = headers.findIndex((cell) => /时长/.test(cell));
      const hasPicture = headers.some((cell) => /画面/.test(cell));
      if (shotIndex >= 0 && hasPicture) {
        const cards = rows
          .map((row) => {
            const shotId = row[shotIndex] || "镜头";
            const duration = durationIndex >= 0 ? row[durationIndex] || "" : "";
            const fields = headers
              .map((header, cellIndex) => ({ header, value: row[cellIndex] || "" }))
              .filter(({ header }) => header !== headers[shotIndex] && header !== headers[durationIndex])
              .map(
                ({ header, value }) =>
                  `<div class="shot-field"><dt>${formatInline(header)}</dt><dd>${formatInline(value)}</dd></div>`
              )
              .join("");
            return `<article class="shot-card"><header class="shot-card-header"><strong>${formatInline(shotId)}</strong>${duration ? `<span class="shot-duration">${formatInline(duration)}</span>` : ""}</header><dl class="shot-card-body">${fields}</dl></article>`;
          })
          .join("");
        html.push(`<div class="shot-list">${cards}</div>`);
        continue;
      }
      const head = headers.map((cell) => `<th>${formatInline(cell)}</th>`).join("");
      const body = rows
        .map(
          (row) =>
            `<tr>${headers
              .map((_, cellIndex) => `<td>${formatInline(row[cellIndex] || "")}</td>`)
              .join("")}</tr>`
        )
        .join("");
      html.push(
        `<div class="table-scroll"><table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></div>`
      );
      continue;
    }

    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushParagraph();
      flushList();
      const level = heading[1].length;
      html.push(`<h${level}>${formatInline(heading[2])}</h${level}>`);
      continue;
    }

    if (/^\s*(?:-{3,}|\*{3,}|—{3,})\s*$/.test(line)) {
      flushParagraph();
      flushList();
      html.push("<hr>");
      continue;
    }

    if (/^>\s?/.test(line)) {
      flushParagraph();
      flushList();
      html.push(`<blockquote>${formatInline(line.replace(/^>\s?/, ""))}</blockquote>`);
      continue;
    }

    const unordered = line.match(/^\s*[-*]\s+(.+)$/);
    const ordered = line.match(/^\s*\d+[.)]\s+(.+)$/);
    if (unordered || ordered) {
      flushParagraph();
      const nextType = unordered ? "ul" : "ol";
      if (listType !== nextType) {
        flushList();
        html.push(`<${nextType}>`);
        listType = nextType;
      }
      html.push(`<li>${formatInline((unordered || ordered)[1])}</li>`);
      continue;
    }

    flushList();
    paragraph.push(line.trim());
  }

  flushParagraph();
  flushList();
  if (inCode) {
    html.push(`<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
  }

  target.innerHTML = html.join("");
  for (const link of target.querySelectorAll("a")) {
    link.setAttribute("rel", "noopener noreferrer");
  }
}

function extractJsonBlock(content) {
  const match = String(content).match(/```json\s*([\s\S]*?)```/i);
  if (!match) return "";
  const raw = match[1].trim();
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

async function copyText(text, successMessage) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMessage);
  } catch {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    showToast(successMessage);
  }
}

async function shareCurrentRecord() {
  const record = state.currentRecord;
  if (!record) return;
  const text = `${MODE_META[record.mode].label}\n\n${record.content}`;
  if (navigator.share) {
    try {
      await navigator.share({ title: "梦溯 · 梦境记录", text });
      return;
    } catch (error) {
      if (error.name === "AbortError") return;
    }
  }
  await copyText(text, "系统分享不可用，已复制全文");
}

function showToast(message) {
  window.clearTimeout(state.toastTimer);
  elements.toast.textContent = message;
  elements.toast.classList.add("is-visible");
  state.toastTimer = window.setTimeout(() => {
    elements.toast.classList.remove("is-visible");
  }, 2400);
}

function returnHome() {
  state.requestController?.abort();
  stopLoadingPhrases();
  showOnly("compose");
  void refreshConfigNotice();
}

function bindEvents() {
  for (const button of elements.modeButtons) {
    button.addEventListener("click", () => setMode(button.dataset.mode));
  }
  for (const button of elements.durationButtons) {
    button.addEventListener("click", () => setDuration(button.dataset.duration));
  }
  for (const button of elements.colorButtons) {
    button.addEventListener("click", () => setColorMode(button.dataset.color));
  }
  for (const button of elements.promptChips) {
    button.addEventListener("click", () => {
      const current = elements.dreamInput.value.trimEnd();
      const insertion = button.dataset.insert || "";
      elements.dreamInput.value = `${current}${current ? "\n" : ""}${insertion}`;
      elements.dreamInput.dispatchEvent(new Event("input", { bubbles: true }));
      elements.dreamInput.focus();
      elements.dreamInput.setSelectionRange(
        elements.dreamInput.value.length,
        elements.dreamInput.value.length
      );
    });
  }
  for (const button of elements.refineButtons) {
    button.addEventListener("click", () => refineCurrentRecord(button.dataset.refine));
  }

  elements.dreamInput.addEventListener("input", () => {
    elements.characterCount.textContent = `${elements.dreamInput.value.length} / 8000`;
  });

  elements.generateButton.addEventListener("click", generateDream);
  elements.settingsButton.addEventListener("click", openSettings);
  elements.configNotice.addEventListener("click", openSettings);
  elements.closeSettingsButton.addEventListener("click", closeSettings);
  elements.settingsBackdrop.addEventListener("click", (event) => {
    if (event.target === elements.settingsBackdrop) closeSettings();
  });
  elements.testConnectionButton.addEventListener("click", testConnection);
  elements.settingsForm.addEventListener("submit", (event) => {
    event.preventDefault();
    const settings = {
      apiBase: normalizeBase(elements.apiBaseInput.value),
      accessToken: elements.accessTokenInput.value.trim()
    };
    saveSettings(settings);
    closeSettings();
    void refreshConfigNotice();
    showToast(settings.apiBase ? "连接设置已保存" : "已清除代理地址");
  });
  elements.backButton.addEventListener("click", returnHome);
  elements.brandButton.addEventListener("click", returnHome);
  elements.newDreamButton.addEventListener("click", returnHome);
  elements.cancelButton.addEventListener("click", cancelGeneration);
  elements.copyButton.addEventListener("click", () => {
    copyText(state.currentRecord?.content || "", "全文已复制");
  });
  elements.shareButton.addEventListener("click", shareCurrentRecord);
  elements.copyJsonButton.addEventListener("click", () => {
    copyText(elements.copyJsonButton.dataset.json || "", "shot_custom.json 已复制");
  });
  elements.clearHistoryButton.addEventListener("click", () => {
    if (!window.confirm("确定清空当前设备上的全部梦境记录吗？此操作无法撤销。")) return;
    localStorage.removeItem(HISTORY_KEY);
    renderHistory([]);
    showToast("梦迹已清空");
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !elements.settingsBackdrop.hidden) {
      closeSettings();
    }
  });
}

function registerServiceWorker() {
  if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  }
}

function exposeLayoutMetrics() {
  if (!new URLSearchParams(location.search).has("debugLayout")) return;
  requestAnimationFrame(() => {
    const shell = document.querySelector(".app-shell");
    const hero = document.querySelector(".hero-card");
    const modes = document.querySelector(".mode-grid");
    const topbar = document.querySelector(".topbar");
    document.documentElement.setAttribute(
      "data-layout-probe",
      JSON.stringify({
        viewport: window.innerWidth,
        scrollWidth: document.documentElement.scrollWidth,
        shellWidth: shell?.getBoundingClientRect().width,
        shellRight: shell?.getBoundingClientRect().right,
        heroWidth: hero?.getBoundingClientRect().width,
        heroRight: hero?.getBoundingClientRect().right,
        modesWidth: modes?.getBoundingClientRect().width,
        modesRight: modes?.getBoundingClientRect().right,
        topbarWidth: topbar?.getBoundingClientRect().width
      })
    );
  });
}

function initialize() {
  applyConnectionLink();
  bindEvents();
  setMode("all");
  renderHistory();
  void refreshConfigNotice();
  registerServiceWorker();
  exposeLayoutMetrics();
}

initialize();
