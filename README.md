<img align="right" src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/icon.png" width="88" height="88" alt="模型目录" />

# DSH-The-Model-List · 模型目录

[![CI](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml/badge.svg)](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-the-model-list)](https://www.npmjs.com/package/dsh-the-model-list)
[![MITNC-1.0](https://img.shields.io/badge/license-MITNC--1.0-red.svg)](LICENSE)
[![Listed on dsh-plugin.org](https://dsh-plugin.org/badges/listed.svg)](https://dsh-plugin.org/plugins/tzyceng/dsh-the-model-list)

在 DeepSeek Harness 里，把常用模型置顶，把暂时不用的从选单隐藏。需要跨提供商比较同款模型时，再安装家族分类。

[English guide](https://github.com/TZYCeng/DSH-The-Model-List/blob/main/docs/README.en.md) · [更新与离线包](https://github.com/TZYCeng/DSH-The-Model-List/releases) · [反馈问题](https://github.com/TZYCeng/DSH-The-Model-List/issues)

[快速上手](#快速上手) · [安装和升级](#安装和升级) · [顾问与媒体](#顾问与媒体) · [目录操作](#目录操作) · [常见问题](#常见问题) · [许可](#许可)

## 快速上手

在 DSH 的 **插件 → 添加插件** 中输入 `dsh-the-model-list`。安装或更新后重启 DSH，刷新页面，进入 **设置 → 模型**。

1. 在 **模型目录** 置顶一个常用模型，隐藏一个暂时不用的模型。
2. 打开聊天框下方的模型菜单检查结果。回到目录，切换到「已隐藏」即可恢复。
3. 想按模型名比较不同线路？在 **功能模块** 安装「模型家族分类」，再从聊天模型菜单进入。整理菜单不需要调用模型。

<details>
<summary>查看截图：可见性筛选、家族选模与手动编辑</summary>

![按可见性筛选目录](docs/visibility-filter.png)

![选装家族分类后比较线路](docs/family-results.png)

![编辑能力与上下文](docs/manual-edit.png)

</details>

## 安装和升级

**3.5.0 将功能分成五项默认功能和五个独立包。** 进入 **设置 → 模型 → 功能模块** 查看每项说明。安装状态与启用状态分开显示。

| 默认功能 | 用途 | 选装功能 | 发布附件 |
| --- | --- | --- | --- |
| 模型目录 | 筛选、排序、同步和导出，必需 | 模型家族分类 | `family-picker-3.5.0.json` |
| 能力校验 | 比对目录与校验员资料 | 子智能体模型与描述 | `subagent-descriptions-3.5.0.json` |
| 批量设置推理档位 | 依赖能力校验，写入前可预览 | 注入指挥指令 | `command-mode-3.5.0.json` |
| 默认辅助模型 | 使用 DSH 提供的辅助模型设置 | 顾问模式 | `advisor-mode-3.5.0.json` |
| 响应兼容 | 解析思考与协议包装，只可开关 | 原生音视频输入 | `native-media-3.5.0.json` |

- **在线安装**：在对应功能下点「下载并安装」。**本地安装**：从 [v3.5.0 发布附件](https://github.com/TZYCeng/DSH-The-Model-List/releases/tag/v3.5.0) 取得表中同版本文件，点「从文件安装」。不要选择主包、校验指南或其他版本的文件。
- **升级**：旧版勾选不会自动安装独立代码。原有内置项的显式停用、卸载及子智能体描述、指挥偏好会保留。已安装的独立包需通过当前版本校验；若失效，请重新下载同版文件。
- **生效与移除**：家族分类可即时切换，含宿主代码的包首次安装后按提示重载或重启并刷新页面。停用保留安装，卸载移除独立包。

安装「模型家族分类」后，可搜索模型 ID、家族或提供商名称。用 ↑ / ↓ 移动，Enter 确认，Esc 返回。下方的原生「模型」入口仍按提供商选择。

## 顾问与媒体

### 顾问模式：让另一个模型复核

安装「顾问模式」并重载后，点聊天输入框下方的**模型名 → 顾问模式**，它与「智能体团队协作」使用同一层菜单。选择顾问提供商和模型、确认共享范围后启用。不会切换当前主模型，也无需增设 MiniMax 线路。若会话未激活，请先发送一条普通消息。

- **按需咨询**：主模型可调用 advisor，适合开始复杂任务、卡住、调整方案或交付前复核。不是每次都强制调用。
- **按助手步数**：默认每 10 步一次，可设 1–100 步，在工具结果齐备后复核。
- **按时间**：默认每 240 秒，可设 30–3600 秒。有新进展才后台复核，下一次合适的步骤再交给主模型。顾问不执行工具。

仅限当前活跃主会话，自授权后的下一条消息开始。所选顾问线路会收到问题、经筛选的本轮任务及可见进度节选、工具类别和成败统计，可能产生额外费用。不会复制整段历史、原始工具结果、附件或隐藏思考。含附件、禁止外发或无法安全筛选的任务可能跳过咨询。不要对不允许共享的任务授权。关闭顾问、停用模块或释放会话后需重新授权。 筛选无法保证移除所有隐私信息。涉及私密内容或不允许向顾问线路分享的任务，请勿开启顾问模式。

触发方式参考 [MiniMax Code v0.9.4](https://github.com/MiniMax-AI/minimax-code/tree/v0.9.4/packages/local-runtime-v2/src/application/session)，使用 DSH 工具和会话事件独立实现；上下文和授权范围更窄。

### 原生音视频输入

安装、启用并按提示重载后，在主对话中**用原来的文件附件按钮添加原件**，随消息发送。选中的模型和提供商将收到媒体内容，可能计费；只填写文件路径不会上传。单文件不超过 10 MiB，每批合计不超过 15 MiB，最多 16 个文件。

- 音频：WAV、MP3；视频：MP4、WebM。原样发送，不转写、不抽帧、不使用第三方中转。
- 当前适配 DSH 0.4.0-rc.2 内置 PiAiAdapter 的 OpenAI Chat 兼容协议（input_audio、video_url 数据地址）和 Gemini（inlineData）。并非所有兼容端点或模型都支持这些字段，尤其是视频。未改动插件自己的 Messages 线路，其他适配器不在适配范围。
- 仅处理本次手动提交并被宿主接纳的附件，不根据历史、路径文字、子智能体消息或工具输出读取文件。宿主适配器升级后需重新验证兼容性。

## 目录操作

打开 **设置 → 模型**，可以直接切换四个并列页签：**提供商**用于配置线路，**模型目录**用于同步、筛选和导出模型，**模型工具**用于核验能力和管理子智能体，**功能模块**用于选择启用哪些功能。

- **收藏与排序**：点星标收藏，点带横线的箭头置顶。置顶优先，其次是收藏。在同一提供商、同一优先级内拖动手柄，或用 Alt + ↑ / ↓ 排序。
- **筛选**：按家族、类型、图片输入、推理、可见性或上下文区间筛选。筛选不会自动展开已折叠的提供商。生图、生视频、音频和向量默认隐藏，可单独显示。
- **批量显隐**：在目录顶部点「全部显示」或「全部隐藏」，确认前可检查受影响的线路。默认针对整个目录，设有筛选时只处理匹配结果。折叠分组不改变范围，同款模型在不同提供商下分别计数。每个提供商标题右侧也有独立的全部操作，涵盖该提供商未命中筛选的模型，不影响其他提供商。
- **能力来源**：「对话可选」来自当前适配器，「目录档位」只是资料参考。点击「能力来源」查看具体字段的依据。

「只保存本地」只改变目录标注；「写入提供商」才会尝试修改真实配置，并回读确认。清除本地标注不会撤销已完成的写入。

### 按提供商同步模型

在「模型目录」筛选栏上方，提供商下拉框默认选中全部可同步的提供商。点击「同步全部」并核对提供商清单，确认一次后整批执行；也可以选定一家后点击「同步模型」直接执行。同步不受模型筛选条件限制，仅支持符合条件的 DSH 原生自定义提供商，不包括内置账户和 OFM。

**同步会修改提供商的模型列表。** 插件会添加上游新增的模型，并移除上游完整列表中不再提供的模型。仍在列表中的模型保留原有设置和相对顺序。若获取失败、结果为空、列表不完整，或同步期间配置发生变化，则跳过该提供商，不会清空列表。

### 导出模型 CSV

在「模型目录」点击「导出模型 CSV」，直接下载全部提供商的模型清单，查看可见性、类型、上下文和能力等信息。报表仅供查阅。插件不再提供备份、恢复或导入功能，已有备份文件保持不变。

### 能力核验与批量填入

在提供此功能的 DSH 版本中，「辅助模型」只在这个分页显示。可选择默认辅助模型及推理档位，仍由 DSH 保存设置。单项任务的覆盖设置保留在对应插件中。

可以只查公开目录、用校验员补漏，或仅使用校验员联网。联网可能消耗搜索额度与模型 Token。**校验和批量填入不受当前目录筛选限制。**

1. 建议先打开「写入前预览」。确认开启批量填入后，可删减模型、输入和档位，或调整计划中的上下文。
2. 普通模式按精确或别名证据补空缺。关闭预览后，确认开启即按计划自动写入，后续核验也可触发。关闭批量填入不撤回已提交的请求。
3. **全面复写** 需要先勾选「全面重新查阅」。只按本轮有效证据替换可写字段，跳过有本地人工标注的模型和已识别的官方、订阅及受保护线路。

填入不代表模型支持，模型支持不代表提供商开放，提供商开放也不代表当前账号或线路可用。详见 [设置优先级](docs/SETTINGS-PRIORITY.md)。

### 子智能体与指挥指令

先安装对应的独立包。打开「模型工具 → 子智能体模型与描述」，用 **+** 搜索添加模型，**×** 移除模型。增删、任务描述和两个描述开关都在点击「保存」后提交。计数旁的三角只收起下方已选列表，不影响添加、搜索或保存。DSH 0.4 会在下次调用时读取当前授权；旧版可能需要新建会话。原生白名单和插件说明分步保存，部分失败时请按提示核对。

「注入指挥指令」默认关闭，开启后引导主智能体规划、委派和验收。能否派发取决于当前预设及其工具。当前版本、GitHub Star 和问题反馈链接位于「提供商」页底部。

## 常见问题

**为什么隐藏后仍能在管理目录里找到？**

「模型工具 → 模型选择器 → 接管 DSH 的模型列表」默认开启。聊天选模、子智能体候选和通过 DSH 共享目录选模的远程端沿用目录的显隐和排序。关闭开关即可恢复原生候选列表。插件的管理目录始终保留全部模型，隐藏不会撤销授权、删除已保存的子智能体设置或切换正在运行的会话。

**核验时没有可用的辅助模型怎么办？**

模型校验默认使用 DSH 辅助模型。若辅助模型不可用，取消勾选后手动选择校验模型。需要帮助时，可在功能模块中从 GitHub 下载只读校验指南，或移除本地副本。指南只包含数据，不会安装或执行远程代码。

校验指南单独版本为 3.3.0，与插件版本无须一致。

**响应兼容为什么没有自动开启？**

**响应兼容**只能开关，不能单独卸载或重装。首次使用时，插件会通过 DSH 插件管理器检查 `dsh-cc-relay`：未安装时默认开启，已安装或检测失败时默认关闭。你随时可以手动开关，选择会保留并从下一次响应开始生效。为避免重复处理，不建议两者同时开启。此开关不会修改第三方插件。

**哪个设置决定实际请求？** 见[能力设置优先级](docs/SETTINGS-PRIORITY.md)。提交问题时请附 DSH 与插件版本、复现步骤，并移除私人内容。

## 包含的组件

| 组件 | 用途 |
| --- | --- |
| 模型目录 | 同步模型、整理选模菜单、核验能力、导出模型 CSV，管理按需安装的功能包。 |
| 模型响应兼容 | 分离上游明确标记的思考内容，识别支持的协议包装。 |
| Messages 提供商线路 | 挂载有权使用的标准 Messages 端点，可选启用提示词缓存。见 [线路与缓存](docs/MESSAGES.md)。 |

## 开发与版本

要求 Node.js 24 或更高，DSH `0.3.0-rc.1` 或更高版本。前端源码位于 `client-src/`，由 esbuild 生成 `client.js`，React 由宿主提供。

```sh
npm ci
npm run build
npm test
npm run check:client
npm run check:packs
```

构建还会生成 `dist/feature-packs/<模块 ID>-3.5.0.json` 和主包固定校验表。开发链接优先读取这个本地目录；发布主包时应将这五份独立文件上传至同版 GitHub Release，而不是放进 npm 主包。详见[分包验收清单](docs/REGRESSION-3.5.md)。

[开发与发布](https://github.com/TZYCeng/DSH-The-Model-List/blob/main/HANDOVER.md) · [原「模型显示」版本记录](https://github.com/TZYCeng/dsh-model-visibility/releases) · [反馈问题](https://github.com/TZYCeng/DSH-The-Model-List/issues)

## 许可

自 3.2.3 起，项目自有代码采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)，标识为 `LicenseRef-MITNC-1.0`。此前按 MIT 分发的版本不受影响。

响应兼容核心基于 [dsh-cc-relay 0.6.1](https://github.com/Mys12word/dsh-cc-relay/tree/fd282f15ef039e2bcefa39b6b71053f2cd482355)（main 提交 `fd282f15ef039e2bcefa39b6b71053f2cd482355`，非发布标签），保留本项目的流式处理、取消与长度限制，不注册独立插件或统计服务。内嵌部分适用 [MITNC-1.0 完整许可](lib/response-compat/LICENSE)，包括特定主体排除及再分发限制，并非标准 MIT。

支持分片 JSON、SSE 和 Codex 记录。默认仅将结构化工具调用显示为文本；仅在响应兼容配置中显式开启 `allowJsonToolCalls` 后，完整且匹配本次工具声明和参数约束的调用才会转换为工具事件。未声明或匹配不唯一时不执行，原生工具流保持透传。

<details>
<summary>Core Engineer</summary>

| 能工智人一号 | 能工智人二号 | Claude Opus 5.5 | DeepSeek V4.1 Flash |
| :---: | :---: | :---: | :---: |
| ![能工智人一号](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%B8%80%E5%8F%B7.jpg) | ![能工智人二号](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%BA%8C%E5%8F%B7.jpg) | ![Claude Opus 5.5](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/claude-opus5-5.jpg) | ![DeepSeek V4.1 Flash](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/deepseekv4-1flash.jpg) |

| GPT-6.1 Sol | GPT-6.2 Astra | GPT-6.2 Sol | Kimi K3 |
| :---: | :---: | :---: | :---: |
| ![GPT-6.1 Sol](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-1sol.jpg) | ![GPT-6.2 Astra](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2astra.png) | ![GPT-6.2 Sol](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2sol.png) | ![Kimi K3](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/kimi-k3.jpg) |

| GPT-6.3 Astra |
| :---: |
| ![GPT-6.3 Astra](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-3astra.png) |

</details>
