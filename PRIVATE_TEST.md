# 梦溯本地私测

## 当前测试入口

电脑本机：

```text
http://127.0.0.1:8787/
```

同一局域网：

```text
http://192.168.1.9:8787/
```

临时手机 HTTPS：

```text
https://chelsea-pharmaceuticals-leadership-papua.trycloudflare.com/
```

临时隧道只在电脑、Node 服务与 cloudflared 均运行时有效。如果域名变化，需要重新生成本页入口和二维码。

## 获取私测口令

在本项目目录运行：

```powershell
Get-Content .env | Select-String '^APP_ACCESS_TOKEN='
```

不要把口令发到公开群聊、Issue、截图或代码仓库。旧口令已经失效，私测手机需要重新填写当前口令。

## 手机连接

1. iPhone 使用 Safari 打开 HTTPS 测试地址。
2. 点击右上角连接设置。
3. 检查模型代理地址为当前 HTTPS 地址。
4. 填写当前 `APP_ACCESS_TOKEN`。
5. 点击“测试连接”，应显示模型名称及今日额度。
6. 返回首页选择模式并输入梦境。
7. 在 Safari 分享菜单选择“添加到主屏幕”可以安装 PWA 快捷入口。

### 一键连接二维码

本机可以使用：

```text
iphone-private-connect-qr.png
```

二维码包含当前隧道地址和私测口令，只能在本机展示给受信任的测试设备。App 打开后会保存配置并立即清除地址栏中的连接参数。不要把这张二维码发到公开群聊或网络。

## 私测检查清单

- [ ] 解析模式只返回象征解析
- [ ] 影视模式不包含心理分析
- [ ] 全部模式包含两个隔离板块
- [ ] 15秒、30秒、60秒与智能时长均可用
- [ ] 写实电影与氛围暗调参数均生效
- [ ] 原始梦境可以展开对照
- [ ] 手机端分镜显示为纵向卡片
- [ ] `shot_custom.json` 默认折叠并可复制
- [ ] 快速重做可以生成新结果
- [ ] 清空历史会弹出确认
- [ ] 今日额度达到20次后停止调用
- [ ] 手机切后台、锁屏和恢复后的表现正常

## 服务状态

```powershell
$token = (Get-Content .env | Select-String '^APP_ACCESS_TOKEN=').Line -replace '^APP_ACCESS_TOKEN=',''
Invoke-RestMethod http://127.0.0.1:8787/api/health -Headers @{ Authorization = "Bearer $token" } | ConvertTo-Json -Depth 5
```

正常结果应包含：

```json
{
  "ready": true,
  "model": "doubao-seed-2-1-lite-260915",
  "promptLoaded": true
}
```

## 启动与停止

启动梦溯服务：

```powershell
cd G:\AI知识库\梦溯iOSAPP
npm start
```

启动临时手机隧道：

```powershell
& 'C:\Program Files (x86)\cloudflared\cloudflared.exe' tunnel --url http://127.0.0.1:8787 --no-autoupdate
```

关闭对应终端窗口即可停止服务或隧道。

## 额度

当前私测额度：

```text
每天：20次
每月：300次
时区：Asia/Shanghai
记录：data/usage.json
```

如需重置私测用量，在确认服务停止后删除 `data/usage.json`。正式运营时不应依赖临时文件重置。

## 隐私边界

- 临时公网隧道仍会让数据经过 Cloudflare 和政府模型接口。
- 仅邀请你信任的测试者。
- 测试结束后更换访问口令并关闭临时隧道。
- 不要把 API Key 输入到手机、网页、Issue 或任何公开表单。
