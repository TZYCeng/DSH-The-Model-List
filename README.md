# DSH-The-Model-List

[![CI](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml/badge.svg)](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/dsh-the-model-list)](https://www.npmjs.com/package/dsh-the-model-list) [![MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

DeepSeek Harness（DSH）的模型目录、能力核验、Token 用量统计与响应兼容插件。新版独立发布为 `dsh-the-model-list`，旧版「模型显示」（`@tzyc/dsh-model-visibility`）归档于 [v1.16.1](https://github.com/TZYCeng/dsh-model-visibility/releases/tag/v1.16.1)。

![模型目录](docs/overview.png)

## 安装与启用

1. 在 DSH「插件 → 添加插件」中输入 `dsh-the-model-list@2.0.1`，或从 [GitHub Releases](https://github.com/TZYCeng/DSH-The-Model-List/releases) 下载 `.tgz` 离线安装。
2. 启用后刷新页面，在「设置 → 模型目录」打开主面板。
3. 扩展行（按需在插件列表中启用）：
   - **模型响应兼容**（`dsh-the-model-list/response`）：将上游明确标记的 thinking 分离到 DSH 思考区，并识别支持的协议包装。
   - **Messages 提供商线路**（`dsh-the-model-list/relay`）：挂载标准 Anthropic Messages API 线路，支持可选提示词缓存（默认线路列表为空）。

## 核心功能

### 1. 聊天模型菜单整理
- 按提供商分组、搜索名称或模型 ID，按模型类型（对话 / 生图 / 生视频 / 其它）、菜单可见性、图像输入、思考推理与上下文窗口筛选。
- 支持单项切换、分组批量显隐及确认式全量显隐；切换或筛选时保留当前会话选中模型与未保存的编辑草稿。
- 支持折叠/展开分组；切分或重连 Host 后自动重新同步显隐状态与实例版本。

### 2. 模型能力目录与人工标注
- 展示模型类型、输入模态、上下文长度、输出上限与思考档位，区分**适配器实际档位**与**目录参考档位**。
- 字段级溯源：清晰标注每项能力的来源（人工标注、提供商配置、适配器声明、厂商修正、公开目录、中转列表、学习快照、目录别名或名称推断），并附参考链接。
- 支持手动编辑能力参数并区分「保存到本地（仅目录展示）」与「写入提供商（写回实际请求配置并回读校验）」；当详细目录接口不可用时自动降级回退到官方模型列表。

### 3. 能力核验与批量补填
- **三种核验模式**：仅使用公开目录（`models.dev`、OpenRouter、Hugging Face 及镜像）、公开目录 + 校验员补漏、仅校验员联网。
- **精细化核验控制**：支持选择校验员模型、增量或全量核验、并发数、模糊匹配与安全取消；隔离冲突来源与路由歧义，分列有效、未知、模型失败与来源失败。
- **批量补填图片输入和思考档位**：开启总开关后，自动按已验证的精确与别名证据补填当前提供商模型中缺失的图片输入与思考档位（不改写已有手工配置），开启期间持续响应后续核验结果；提供逐项写入回执与状态追踪，关闭开关即停止新写入。

### 4. Token 用量统计与导出
- 统计今天、本周、本月及保留期内的 Token 消耗，拆分输入、输出、缓存读取与缓存写入，并单独计入校验员消耗。
- 支持一键导出**用量 CSV** 与**模型清单 CSV**（分列实际档位与参考档位），支持多 Profile 隔离及兼容宿主聚合数据源（参见 [用量来源说明](docs/USAGE-SOURCE.md)）。

### 5. 响应兼容与 Messages 线路
- **响应兼容层**：可独立启停，将明确思考标记与公开协议包装分离到思考区，外部工具活动按文本展示。
- **Messages 线路**：在插件配置中填写你有权使用的标准 Messages 端点与凭据引用即可挂载，配置示例与缓存命中验证见 [Messages 线路与缓存](docs/MESSAGES.md)。

## 规则与文档

- [模型能力设置优先级](docs/SETTINGS-PRIORITY.md)：说明目录展示、真实请求准入、手动写入、自动写回与批量补填的决策顺序。
- [Messages 线路与缓存验证](docs/MESSAGES.md)：标准 Messages 线路配置与 `cache_read_input_tokens` 命中计算。
- [可选用量数据源](docs/USAGE-SOURCE.md)：宿主聚合用量接口契约与兼容性说明。
- [开发与发布交接](HANDOVER.md)：模块地图、状态约束、Host 路由约定与发版流程。
- [旧版发布记录（v1.16.1）](docs/RELEASE-1.16.1.md) · [第三方许可声明](THIRD-PARTY-NOTICES.md)

## 本地开发与验证

环境要求：**Node.js >= 24**、**DeepSeek Harness >= 0.2.2-rc.5 < 0.3.0**。

```powershell
npm ci
npm run build
npm test
```

- 浏览器端源码位于 `client-src/`，执行 `npm run build` 生成提交到仓库的 `client.js`（请勿手改生成物）。
- 在 DSH 插件管理器中挂载本地目录进行调试；修改 Host 逻辑后需重载 Host 或重启 DSH 并刷新页面。

[反馈问题](https://github.com/TZYCeng/DSH-The-Model-List/issues) · [GitHub 仓库](https://github.com/TZYCeng/DSH-The-Model-List)

## 能工智人相册

插画保存在 GitHub 仓库 `code_engineer` 目录。[浏览全部照片](https://github.com/TZYCeng/DSH-The-Model-List/tree/main/code_engineer)

| 能工智人一号 | 能工智人二号 | Claude Opus 5.5 | DeepSeek V4.1 Flash |
| :---: | :---: | :---: | :---: |
| ![能工智人一号](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%B8%80%E5%8F%B7.jpg) | ![能工智人二号](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%BA%8C%E5%8F%B7.jpg) | ![Claude Opus 5.5](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/claude-opus5-5.jpg) | ![DeepSeek V4.1 Flash](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/deepseekv4-1flash.jpg) |

| GPT-6.1 Sol | GPT-6.2 Astra | GPT-6.2 Sol | Kimi K3 |
| :---: | :---: | :---: | :---: |
| ![GPT-6.1 Sol](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-1sol.jpg) | ![GPT-6.2 Astra](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2astra.png) | ![GPT-6.2 Sol](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2sol.png) | ![Kimi K3](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/kimi-k3.jpg) |

| Gemini 4 Hydrogen | | | |
| :---: | :---: | :---: | :---: |
| ![Gemini 4 Hydrogen](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gemini-4-hydrogen.jpg) | | | |
