# DSH-The-Model-List

[![CI](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml/badge.svg)](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/dsh-the-model-list)](https://www.npmjs.com/package/dsh-the-model-list) [![MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

DeepSeek Harness 的模型目录、能力核验、用量统计和响应兼容插件。新版使用独立包名 `dsh-the-model-list`，旧版「模型显示」仍可从其发布页获取。[旧版 v1.16.1](https://github.com/TZYCeng/dsh-model-visibility/releases/tag/v1.16.1)

## 安装

在 DSH「插件 → 添加插件」输入 `dsh-the-model-list@2.0.0`。也可以下载 GitHub Release 中的 `.tgz`，用插件管理器安装该文件。挂载后刷新网页，在「设置 → 模型目录」打开面板。[GitHub Release](https://github.com/TZYCeng/DSH-The-Model-List/releases/tag/v2.0.0)

## 使用

- **整理模型菜单**。按提供商、名称、上下文、图片输入和思考档位筛选模型，单项或批量决定模型是否出现在聊天选择器中。
- **核验与写回**。选用公开目录或校验员补漏。批量思考档位会在预览中显示可写模型及其资料来源，确认后填入当前线路兼容的空缺档位，其中包含符合条件的别名。Our Free Model 管理的线路保留菜单展示，能力核验和下发由该插件负责。
- **图片输入**。确认线路支持图片后，选择「文字」「图片」并点击「写入提供商」，或在 DSH 的模型设置中配置 `input: [text, image]`。人工标注优先用于目录展示，自动写回保留人工覆盖和已有提供商设置。[设置优先级](docs/SETTINGS-PRIORITY.md)
- **Token 用量**。查看日、周、月统计，导出用量和模型清单。宿主提供兼容的用量接口时可复用其结果。当前 dsh-context 0.88.0 的统计口径不同，本版会继续从会话记录读取。[用量来源](docs/USAGE-SOURCE.md)
- **Thinking 与协议**。「模型响应兼容」将识别出的 thinking 放入 DSH 思考区。外部包装中的工具请求以文本展示。可额外配置标准 Messages 线路和提示词缓存。[线路与缓存](docs/MESSAGES.md) · [上游许可](THIRD-PARTY-NOTICES.md)

![模型目录](docs/overview.png)

## 开发

需要 Node.js 24。通过 DSH 插件管理器挂载开发目录。修改浏览器代码后重新构建 [client.js](client.js)。

```powershell
npm ci
npm run build
npm test
```

[开发与发布](HANDOVER.md) · [反馈问题](https://github.com/TZYCeng/DSH-The-Model-List/issues) · [给作者点一个 Star](https://github.com/TZYCeng/DSH-The-Model-List)

## 能工智人相册

插画保存在 GitHub 仓库相册。[浏览全部照片](https://github.com/TZYCeng/DSH-The-Model-List/tree/main/code_engineer)

| 能工智人一号 | 能工智人二号 |
| --- | --- |
| ![能工智人一号](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%B8%80%E5%8F%B7.jpg) | ![能工智人二号](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%BA%8C%E5%8F%B7.jpg) |
