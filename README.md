# DSH-The-Model-List

[![CI](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml/badge.svg)](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/dsh-the-model-list)](https://www.npmjs.com/package/dsh-the-model-list) [![MIT](https://img.shields.io/badge/license-MIT-green.svg)](LICENSE)

DeepSeek Harness（DSH）的模型目录、能力核验与响应兼容插件。新版独立发布为 `dsh-the-model-list`，旧版「模型显示」（`@tzyc/dsh-model-visibility`）归档于 [v1.16.1](https://github.com/TZYCeng/dsh-model-visibility/releases/tag/v1.16.1)。

![设置 → 模型：提供商管理、模型目录和模型工具；目录支持独立的音频与决策模型筛选](docs/overview.png)

**3.2.0** 新增共享选模、家族快选、收藏置顶和排序、子智能体统一保存、CSV 备份与迁移。见 [3.2 升级说明](docs/RELEASE-3.2.0.md) 和 [3.1 能力核验更新](docs/RELEASE-3.1.0.md)。

## 安装与启用

1. 在 DSH「插件 → 添加插件」中输入 `dsh-the-model-list@3.2.0`，或从 [GitHub Releases](https://github.com/TZYCeng/DSH-The-Model-List/releases) 下载 `.tgz` 离线安装。
2. 从 2.x 更新后重启 DSH 并刷新页面。在「设置 → 模型」切换「提供商管理」「模型目录」和「模型工具」；新增、编辑、删除提供商、管理密钥和获取模型均使用原生表单。
3. 扩展行（按需在插件列表中启用）：
   - **模型响应兼容**（`dsh-the-model-list/response`）：将上游明确标记的 thinking 分离到 DSH 思考区，并识别支持的协议包装。
   - **Messages 提供商线路**（`dsh-the-model-list/relay`）：挂载标准 Anthropic Messages API 线路，支持可选提示词缓存（默认线路列表为空）。

## 核心功能

### 1. 聊天模型菜单整理
- 按提供商分组、搜索名称或模型 ID，按模型类型（对话 / 生图 / 生视频 / 音频 / 向量嵌入 / 决策模型）、菜单可见性、图像输入、思考推理与上下文窗口筛选。
- 支持单项切换、分组批量显隐及确认式全量显隐；切换或筛选时保留当前会话选中模型与未保存的编辑草稿。
- 折叠分组会收起其中的编辑器，展开后可继续编辑未保存的草稿。切换或重连 Host 后自动重新同步显隐状态与实例版本。

### 2. 模型能力目录与人工标注
- 展示模型类型、输入模态、上下文长度、输出上限与思考档位，区分**适配器实际档位**与**目录参考档位**。
- 在「编辑能力 → 模型类型」可手动分类（如生图、向量嵌入、重排或决策模型）。类型保存在本地，用于目录标签、筛选和导出。选回「自动判断」并保存可清除类型覆盖。像 `jev-1.13-free` 这样已识别的决策模型会自动打标。
- 字段级溯源：清晰标注每项能力的来源（人工标注、提供商配置、适配器声明、厂商修正、公开目录、中转列表、学习快照、目录别名或名称推断），并附参考链接。
- 支持手动编辑能力参数并区分「只保存本地（仅目录展示）」与「写入提供商（写回实际请求配置并回读校验）」；当详细目录接口不可用时自动降级回退到官方模型列表。

![决策模型筛选与 Jev 1.13 Free 的类型来源](docs/capability-tags.png)

### 3. 能力核验与批量补填
- **三种核验模式**：仅使用公开目录（`models.dev`、OpenRouter、Hugging Face 及镜像）、公开目录 + 校验员补漏、仅校验员联网。
- **精细化核验控制**：支持选择校验员模型、增量或全量核验、并发数、模糊匹配与安全取消；隔离冲突来源与路由歧义，分列有效、未知、模型失败与来源失败。
- **批量补填**：开启前确认风险，可选预览并裁剪计划。支持精确与别名证据，跳过本地人工标注；全面复写只使用本轮全量重查得到的有效证据。已填入不代表线路可用。
- **已识别的官方 API、官方订阅及 Our Free Model** 线路不参与能力核验、额外探测或自动写回；目录仍可做本地类型识别和标注，保留适配器原有的能力信息。

![能力校验的三种来源模式与批量补填开关](docs/online-verification.png)

### 4. 清单与迁移
- 「导出报表 CSV」用于查看，含实际与参考档位。要迁移配置，请从「备份与恢复」创建备份 CSV，先预览再恢复。
- 同一提供商下置顶优先、收藏次之，可在同级拖动或用 Alt + ↑/↓ 排序。「模型工具」中可开启对话家族快选；使用共享目录的选择器默认同步显隐和排序。

### 5. 响应兼容与 Messages 线路
- **响应兼容层**：可独立启停，将明确思考标记与公开协议包装分离到思考区，外部工具活动按文本展示。
- **Messages 线路**：在插件配置中填写你有权使用的标准 Messages 端点与凭据引用即可挂载，配置示例与缓存命中验证见 [Messages 线路与缓存](docs/MESSAGES.md)。

### 6. 子智能体模型描述
- 打开「设置 → 模型 → 模型工具 → 子智能体模型描述」。点击 + 添加，× 移除，展开或收起已选项。模型与描述改动均暂存，点保存才提交。可按提供商和模型 ID 保存擅长任务，例如「代码实现、调试」或「视觉设计、版式评审」。
- 「在工具结果中显示描述」控制 `list_subagent_models` 的结果；「调用前注入上下文」控制主 Agent 的系统提示，开启后无需先查询工具就能看到描述。两个开关可独立开启，默认都关闭；已有的工具结果设置保持不变。
- 两种方式都只提供原生设置中当前已选且本会话授权的模型描述。新增授权需在新会话生效；关闭后不会删除旧会话中已发送的内容。

### 7. 注入指挥指令
- 在「设置 → 模型 → 模型工具」开启 **注入指挥指令**。开关默认关闭，开启后从主 Agent 的下一次模型请求起加入指挥指令，引导主 Agent 负责规划、派发、审查验收、总结和用户沟通，并将执行任务委派给子智能体。
- 能否委派取决于当前预设提供的工具。采用完整系统提示的预设（如极简模式）会忽略附加指令。
- 若曾把已移除的「指挥模式」设为默认预设，请在「设置 → Agent 预设」选择另一个默认项。旧会话记录不会被删除，但使用已移除预设的会话在宿主重启后可能无法继续。

![模型工具的指挥指令及两个独立的子智能体描述开关](docs/model-tools.png)

### 8. 版本检查
- 在「设置 → 模型 → 模型工具」底部展开「关于插件」，点击「检查更新」与 npm `latest` 版本比较。

## 规则与文档

- [模型能力设置优先级](docs/SETTINGS-PRIORITY.md)：说明目录展示、真实请求准入、手动写入、自动写回与批量补填的决策顺序。
- [Messages 线路与缓存验证](docs/MESSAGES.md)：标准 Messages 线路配置与 `cache_read_input_tokens` 命中计算。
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

## Core Engineer

| 能工智人一号 | 能工智人二号 | Claude Opus 5.5 | DeepSeek V4.1 Flash |
| :---: | :---: | :---: | :---: |
| ![能工智人一号](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%B8%80%E5%8F%B7.jpg) | ![能工智人二号](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%BA%8C%E5%8F%B7.jpg) | ![Claude Opus 5.5](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/claude-opus5-5.jpg) | ![DeepSeek V4.1 Flash](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/deepseekv4-1flash.jpg) |

| GPT-6.1 Sol | GPT-6.2 Astra | GPT-6.2 Sol | Kimi K3 |
| :---: | :---: | :---: | :---: |
| ![GPT-6.1 Sol](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-1sol.jpg) | ![GPT-6.2 Astra](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2astra.png) | ![GPT-6.2 Sol](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2sol.png) | ![Kimi K3](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/kimi-k3.jpg) |

| Gemini 4 Hydrogen | MiniMax M4 | GPT-6.3 Astra | |
| :---: | :---: | :---: | :---: |
| ![Gemini 4 Hydrogen](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gemini-4-hydrogen.jpg) | ![MiniMax M4](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/minimax_m4.png) | ![GPT-6.3 Astra](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-3astra.png) | |
