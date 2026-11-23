# DSH-The-Model-List

[![CI](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml/badge.svg)](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml) [![MIT](https://img.shields.io/badge/License-MIT-3da639)](LICENSE)

面向 DeepSeek Harness 的模型目录与协议适配开发仓库，从 **模型显示 v1.16.1** 的最终维护版继续。旧版用户无需随仓库迁移：只需要模型显隐、能力目录和用量功能，可以继续安装 [`@tzyc/dsh-model-visibility`](https://www.npmjs.com/package/@tzyc/dsh-model-visibility)，或在[旧仓库的发布页](https://github.com/TZYCeng/dsh-model-visibility/releases/tag/v1.16.1)下载。

## 开发方向

1. **协议转换**：先定义统一的流事件，再接入不同上游的请求和响应格式。
2. **thinking 与正文分离**：适配器明确标记的推理、最终正文、工具调用和用量分别处理，不把推理内容混进用户可见正文；未标记或格式不明时采用可解释的降级策略。
3. **可选的响应兼容层**：围绕协议差异和响应质量做明确、可开关和可测试的修正。新功能与旧版菜单管理分开，不改变旧版用户的安装。

以上是路线，不是已实现的功能。本仓库当前只继承旧版代码和修复，尚未发布新插件。

## 开发基线

```powershell
npm ci
npm run build
npm test
```

- 使用 Node.js 24；修改客户端源码后重新生成 [client.js](client.js)。
- 本地开发包仍保留继承来的运行时身份，清单标为 `private`。在确定独立包名、设置命名空间和数据迁移策略前，不要与旧插件一起安装到同一个 DSH profile。
- 新仓库只运行测试和打包检查，不发布旧 npm 包。旧版功能、架构和发布历史参见 [v1.16.1 发布说明](docs/RELEASE-1.16.1.md)与[旧版技术交接](HANDOVER.md)。
