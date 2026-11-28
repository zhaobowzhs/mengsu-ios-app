const elements = {
  form: document.querySelector("#setupForm"),
  baseUrl: document.querySelector("#baseUrl"),
  apiKey: document.querySelector("#apiKey"),
  modelName: document.querySelector("#modelName"),
  revealButton: document.querySelector("#revealButton"),
  submitButton: document.querySelector("#submitButton"),
  statusDot: document.querySelector("#statusDot"),
  statusText: document.querySelector("#statusText"),
  message: document.querySelector("#message"),
  backLink: document.querySelector("#backLink")
};

function setStatus(kind, text) {
  elements.statusDot.className = `status-dot ${kind || ""}`;
  elements.statusText.textContent = text;
}

function setMessage(kind, text) {
  elements.message.className = `message show ${kind}`;
  elements.message.textContent = text;
}

function clearMessage() {
  elements.message.className = "message";
  elements.message.textContent = "";
}

async function loadStatus() {
  try {
    const response = await fetch("/api/setup/status", {
      headers: { Accept: "application/json" },
      cache: "no-store"
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "无法读取配置状态");
    if (data.baseUrl) elements.baseUrl.value = data.baseUrl;
    if (data.model) elements.modelName.value = data.model;

    if (data.configured) {
      setStatus("good", `已配置 · ${data.model}`);
      setMessage("success", "模型已经可用。可以直接返回梦溯开始生成。");
      elements.backLink.classList.add("show");
    } else if (data.apiKeyConfigured) {
      setStatus("bad", "API Key 已保存，但模型 ID 尚未完成");
    } else {
      setStatus("", "等待填写模型凭据");
    }
  } catch (error) {
    setStatus("bad", error.message || "配置服务不可用");
  }
}

elements.revealButton.addEventListener("click", () => {
  const reveal = elements.apiKey.type === "password";
  elements.apiKey.type = reveal ? "text" : "password";
  elements.revealButton.textContent = reveal ? "隐藏" : "显示";
});

elements.form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearMessage();
  elements.submitButton.disabled = true;
  elements.submitButton.textContent = "正在保存…";
  setStatus("", "正在验证配置");

  try {
    const response = await fetch("/api/setup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      body: JSON.stringify({
        baseUrl: elements.baseUrl.value.trim(),
        apiKey: elements.apiKey.value.trim(),
        modelName: elements.modelName.value.trim()
      })
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(data.error || `保存失败（HTTP ${response.status}）`);
    }

    elements.apiKey.value = "";
    setStatus("good", `配置成功 · ${data.model}`);
    setMessage("success", "模型已启用，进入梦溯即可开始生成。");
    elements.backLink.classList.add("show");
  } catch (error) {
    setStatus("bad", "配置尚未保存");
    setMessage("error", error.message || "保存失败，请稍后重试");
  } finally {
    elements.submitButton.disabled = false;
    elements.submitButton.textContent = "保存并启用";
  }
});

loadStatus();
