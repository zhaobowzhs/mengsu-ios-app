# 梦溯 iOS App

梦溯的 iPhone/iPad 客户端工程。前端使用原生 HTML/CSS/JavaScript，Capacitor 8 负责 iOS 原生壳，Node.js 代理负责安全调用豆包、火山方舟或其他 OpenAI 兼容模型。

## 已实现

- 解析、影视、全部三种模式
- 影视时长与写实/暗调色彩控制
- 原始梦境对照与结果快速重做
- 手机端分镜卡片、折叠式JSON技术结果
- 移动端国风界面与 iPhone 安全区适配
- 梦境原地保存，最近 12 条历史记录
- 模型代理连接测试与应用访问口令
- 安全 Markdown 渲染，包括分镜表格与 JSON 代码块
- 一键复制全文、单独复制 `shot_custom.json`、系统分享
- PWA 离线外壳与桌面安装支持
- Capacitor iOS 工程配置
- 模型 API Key 仅保留在服务端
- 请求限流、来源校验、访问口令与请求大小限制
- 服务端每日/每月请求硬限额与Token用量记录

## 界面预览

| 首页 | 连接设置 | 分镜结果 |
|---|---|---|
| ![梦溯首页](./preview-home.png) | ![梦溯设置](./preview-home-settings.png) | ![梦溯分镜结果](./preview-home-result.png) |

## 本地预览

需要 Node.js 22 或更高版本。

```powershell
Copy-Item .env.example .env
npm install
npm start
```

打开：

```text
http://localhost:8787
```

然后点击右上角设置按钮。若 App 与服务端运行在同一地址，代理地址会自动填写。

### 本机模型配置向导

启动服务后，在电脑浏览器打开：

```text
http://127.0.0.1:8787/setup
```

填写 API Key、模型或推理接入点 ID 后，配置会写入本机 `.env` 并立即生效。该页面和保存接口只允许本机 loopback 地址访问，通过公网隧道访问会返回 `403`。

## 配置豆包或火山方舟

编辑 `.env`：

```dotenv
MODEL_BASE_URL=https://ark.cn-beijing.volces.com/api/v3
MODEL_API_KEY=你的服务端API密钥
MODEL_NAME=你的推理接入点ID或模型ID
APP_ACCESS_TOKEN=自行生成的应用访问口令
```

`MODEL_NAME` 根据火山方舟控制台实际显示填写。`APP_ACCESS_TOKEN` 不是模型 API Key，只用于防止公开代理被陌生人调用。

默认读取：

```text
./agent/AGENT.md
```

部署到其他目录时，通过 `SYSTEM_PROMPT_PATH` 指定完整的 Agent 提示词路径。

## 构建 iOS App

iOS 原生工程必须在 macOS 上编译和签名。Windows 可以完成界面开发、网页预览与服务端测试，但不能生成 `.ipa`。

本目录已经包含预生成的 `ios/App/App.xcodeproj`。在 Mac 上：

```bash
npm install
npm run ios:sync
npm run ios:open
```

Xcode 打开后：

1. 选择 `App` 项目。
2. 在 Signing & Capabilities 中选择自己的 Apple Developer Team。
3. 检查 Bundle Identifier：`com.zhaobowzhs.mengsu`。
4. 选择连接的 iPhone 或模拟器运行。
5. 将 App 内“模型代理地址”设置为部署后的 HTTPS 地址。

后续每次修改 `www/` 后运行：

```bash
npm run ios:sync
```

若修改了 `resources/icon.png`，再执行：

```bash
npm run assets:ios
```

## 部署模型代理

推荐部署到 Render、Railway、Fly.io 或国内云服务器，必须使用 HTTPS。部署时至少设置：

```text
MODEL_BASE_URL
MODEL_API_KEY
MODEL_NAME
APP_ACCESS_TOKEN
SYSTEM_PROMPT_PATH
ALLOWED_ORIGINS
```

环境变量 `ALLOWED_ORIGINS` 默认允许：

```text
http://localhost:8787,http://127.0.0.1:8787,capacitor://localhost
```

生产域名会自动作为同源请求被允许。不要把 `.env` 提交到 Git。

### 模型调用额度

`.env` 默认限制为每天 20 次、每月 300 次：

```dotenv
DAILY_REQUEST_LIMIT=20
MONTHLY_REQUEST_LIMIT=300
QUOTA_TIME_ZONE=Asia/Shanghai
QUOTA_STORAGE_PATH=./data/usage.json
```

只有通过参数校验并准备调用模型的请求才计入次数。计数按上海时区自动跨日、跨月重置，并持久化到 `data/usage.json`。额度用完后服务端返回 `429`，不会继续调用模型。

也可以使用内置 Dockerfile：

```bash
docker build -t mengsu-agent-api .
docker run --rm --env-file .env -p 8787:8787 mengsu-agent-api
```

## 上架前准备

- Apple Developer Program 账号
- 隐私政策网址
- App Store 截图与描述
- 数据安全说明
- 在中国大陆提供服务时，按实际业务确认备案、内容与生成式 AI 合规要求
- 梦境分析明确标注为心理探索与文化意象参考，不作医疗诊断或命运判断

App Store 文案、隐私政策模板和提审清单位于 `store/`。隐私政策中的运营主体、联系邮箱和网址必须在提交前替换。

## 测试

```powershell
npm test
```

测试覆盖 iOS 元数据与隐私清单、资源同步、App Icon、静态页面、健康检查、访问口令、参数校验、CORS 和模拟模型代理调用。

## GitHub macOS 云构建

`.github/workflows/ios-build.yml` 会在 macOS runner 上执行：

1. 安装依赖并运行全部测试
2. 同步 Web 资源到 iOS
3. 编译未签名 iOS 模拟器 App
4. 上传 `mengsu-ios-simulator` 构建产物

云构建不包含 Apple 签名，也不能直接生成可上架或安装到真机的 `.ipa`。正式签名仍需 Apple Developer Team、证书和描述文件。
