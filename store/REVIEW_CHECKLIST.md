# iOS 上架清单

## 工程

- [x] Capacitor iOS 工程已生成
- [x] Bundle Identifier：`com.zhaobowzhs.mengsu`
- [x] 版本号：`1.0.0 (1)`
- [x] iPhone/iPad 竖屏
- [x] 1024×1024 App Icon
- [x] 简体中文应用名称
- [x] 隐私清单 `PrivacyInfo.xcprivacy`
- [x] 不跟踪声明
- [x] 非豁免加密声明为否
- [ ] 在 macOS/Xcode 完成编译
- [ ] 配置 Apple Developer Team
- [ ] 真机测试网络、分享、复制和键盘
- [ ] Archive 并上传 TestFlight

## 服务端

- [ ] 部署 Docker 镜像到 HTTPS 域名
- [ ] 配置 `MODEL_BASE_URL`
- [ ] 配置 `MODEL_NAME`
- [ ] 在服务端设置 `MODEL_API_KEY`
- [ ] 设置高强度 `APP_ACCESS_TOKEN`
- [ ] 核对 `ALLOWED_ORIGINS`
- [ ] 验证 `/api/health`
- [ ] 验证三种模式的完整生成
- [ ] 核对实际模型服务商的数据保存政策

## App Store Connect

- [ ] 创建 App 记录
- [ ] 填写名称、副标题、描述和关键词
- [ ] 选择 Lifestyle / Entertainment 分类
- [ ] 填写年龄分级问卷
- [ ] 填写 App 隐私问卷
- [ ] 提供隐私政策 HTTPS 网址
- [ ] 提供支持网址
- [ ] 上传截图
- [ ] 填写版权信息
- [ ] 填写审核联系信息
- [ ] 在审核备注中提供可用代理与访问口令
- [ ] 判断是否需要中国大陆相关备案或生成式 AI 合规材料

## 审核备注模板

```text
梦溯是一款梦境象征探索与文化创作工具。

进入 App 后点击“设置”，填写已配置的模型代理地址和审核访问口令，再选择模式、输入梦境并点击“入梦”。

审核环境：
代理地址：[App Store Connect 中填写]
访问口令：[App Store Connect 中填写]

梦境分析仅作心理探索与文化意象参考，不作医疗诊断、吉凶预测或命运判断。
```
