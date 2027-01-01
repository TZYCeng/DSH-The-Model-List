<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/docs/icon-180.png" width="88" height="88" alt="" />
</p>

<h1 align="center">DSH-The-Model-List · 模型目录</h1>

<p align="center">
  把常用模型放在聊天菜单最前面，隐藏暂时不用的模型。<br />
  同一个模型有多条线路？<a href="#选装功能">选装模型家族分类</a>，先搜模型，再选提供商。
</p>

<p align="center">
  <a href="https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml"><img src="https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml/badge.svg?branch=main" alt="CI · main" /></a>
  <a href="https://registry.npmjs.org/dsh-the-model-list/latest"><img src="https://img.shields.io/npm/v/dsh-the-model-list?color=cb3837" alt="npm · latest" /></a>
  <a href="https://api.npmjs.org/downloads/point/last-month/dsh-the-model-list"><img src="https://img.shields.io/npm/dm/dsh-the-model-list?label=npm%20downloads" alt="npm · monthly downloads" /></a>
  <br />
  <a href="package.json"><img src="https://img.shields.io/badge/DSH-%E2%89%A5%200.3.0--rc.1-2563eb" alt="DSH ≥ 0.3.0-rc.1" /></a>
  <a href="package.json"><img src="https://img.shields.io/node/v/dsh-the-model-list" alt="Node.js ≥ 24" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MITNC--1.0-8250df" alt="License · MITNC-1.0" /></a>
  <a href="https://dsh-plugin.org/plugins/tzyceng/dsh-the-model-list"><img src="https://dsh-plugin.org/badges/listed.svg" alt="Listed on DSH Plugin" /></a>
</p>

<p align="center">
  <strong>简体中文</strong> · <a href="docs/README.en.md">English</a>
  · <a href="https://github.com/TZYCeng/DSH-The-Model-List/releases">下载与更新</a>
  · <a href="https://github.com/TZYCeng/DSH-The-Model-List/issues">反馈问题</a>
</p>

[快速上手](#快速上手) · [整理目录](#整理目录) · [选装功能](#选装功能) · [核验能力](#核验能力) · [顾问与媒体](#顾问与媒体) · [常见问题](#常见问题) · [许可](#许可)

## 快速上手

打开 DeepSeek Harness 的 **插件 → 添加插件**，粘贴下面的包名并安装。需要 DSH `0.3.0-rc.1` 或更高版本。

```text
dsh-the-model-list
```

安装或更新后，重启 DSH 并刷新页面。先试一次可随时撤销的整理操作：

1. **置顶**　进入 **设置 → 模型 → 模型目录**，搜索常用模型，点它旁边带横线的箭头。
2. **隐藏**　选一个暂时不用的模型，将它设为隐藏。打开聊天输入框下方的模型菜单：置顶的模型排在前面，隐藏的模型不再出现。[菜单没变化？](#常见问题)
3. **找回**　回到目录，把可见性筛选切到 **已隐藏**，将模型重新设为显示。

<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/docs/visibility-filter.png" width="725" alt="模型目录的可见性筛选：在已隐藏列表里找回模型" />
</p>

> 💡 置顶和隐藏都不调用模型。隐藏只影响候选列表，不删除模型、不撤销授权，也不会切换正在进行的对话。

## 整理目录

在 **设置 → 模型** 里，**提供商** 管理线路，**模型目录** 整理候选列表，**模型工具** 核验能力，**功能模块** 决定安装和启用哪些功能。

### 让常用模型排在前面

点星标收藏。**置顶优先，其次是收藏**。同一提供商、同一优先级内，拖动手柄或按 `Alt` + `↑` / `↓` 微调顺序。

可以按家族、类型、图片输入、推理、可见性或上下文区间筛选。筛选不会自动展开折叠的提供商。生图、生视频、音频和向量模型默认隐藏，可单独显示。

### 批量操作前，先看按钮在哪儿

| 点哪里 | 「全部显示 / 全部隐藏」影响谁 |
| :--- | :--- |
| 目录顶部 | 有筛选时仅处理匹配项；无筛选时处理整个目录。 |
| 提供商标题旁 | 这家提供商的所有模型，**包括未命中筛选的模型**。 |

折叠分组不缩小范围。同款模型在不同提供商下分开计数。先核对确认框中的线路和数量；若提示请求过大，请缩小范围，用目录顶部的按钮分次操作。

<details>
<summary>同步模型与导出 CSV 有什么区别？</summary>

**导出模型 CSV** 下载所有提供商的模型清单，包含可见性、类型、上下文和能力。报表仅供查阅，不能导入或恢复设置。

**同步会修改提供商的模型列表**，不受目录筛选限制。只想整理聊天菜单，请用显隐操作。

- 在筛选栏上方选定一家，点 **同步模型** 直接执行。默认选中所有可同步的提供商，点 **同步全部** 后先核对清单，再确认。
- 仅支持符合条件的 DSH 原生自定义提供商，不包括内置账户和 OFM。同步会新增上游新模型，移除上游完整列表中已不存在的模型，保留其余模型的设置和相对顺序。
- 若获取失败、列表为空或不完整，或同步期间配置变化，将跳过该提供商。

</details>

## 选装功能

只整理聊天菜单，**不用装任何分包**。主包包含模型目录、能力校验、批量设置推理档位、默认辅助模型和响应兼容。模型目录为必需项；批量设置依赖能力校验。

### 🔎 同一款模型，怎么挑线路？

1. 打开 **设置 → 模型 → 功能模块**，找到 **模型家族分类**，点 **下载并安装**，确认已启用。
2. 点聊天输入框下方的模型名，进入家族选择器。可搜索模型 ID、家族名或提供商。
3. 选中家族，再比较各条线路。用 `↑` / `↓` 移动，`Enter` 确认，`Esc` 返回。原生「模型」入口仍可按提供商选择。

<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/docs/family-results.png" width="480" alt="模型家族分类：在同一模型家族下选择不同提供商的线路" />
</p>

### 离线安装与升级

在 **提供商** 页底部查看插件版本。从 [GitHub Releases](https://github.com/TZYCeng/DSH-The-Model-List/releases) 找到**与已安装主包相同的版本**，下载对应的 JSON，在功能模块中点 **从文件安装**。只选对应的单个文件，不要选主包、压缩包或校验指南。

| 功能 | 文件名前缀 |
| :--- | :--- |
| 模型家族分类 | `family-picker` |
| 子智能体模型与描述 | `subagent-descriptions` |
| 注入指挥指令 | `command-mode` |
| 顾问模式 | `advisor-mode` |
| 原生音视频输入 | `native-media` |

文件名是「前缀-版本号.json」。例如，主包 **3.5.0** 对应 `family-picker-3.5.0.json`。仓库主分支可能比已发布的版本更新，以实际安装版本为准。

- **升级**：旧开关不会自动下载代码。保留手动停用、卸载的选择及子智能体描述和指挥偏好。原有分包若未通过新版校验，直接安装匹配的新文件即可。
- **生效**：家族分类可以即时切换。包含宿主代码的功能请按提示重载或重启，再刷新页面。停用保留文件，卸载才移除分包。

<details>
<summary>子智能体该用哪些模型？如何开启指挥指令？</summary>

安装 **子智能体模型与描述** 后，进入 **模型工具 → 子智能体模型与描述**。点 **+** 搜索并添加，点 **×** 移除。模型、任务描述和两个描述开关都要点 **保存** 才会提交。

<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/docs/subagent-models.png" width="711" alt="为子智能体选择可用模型并填写适合的任务" />
</p>

计数旁的三角只折叠已选列表，不影响搜索或保存。DSH 0.4 在下次调用时读取授权，旧版可能需要新建会话。原生白名单和插件描述分步保存，部分失败时请按提示核对。

**注入指挥指令** 是另一个选装包，默认关闭。它引导主智能体规划、委派和验收，不会给当前预设添加原本没有的工具。

</details>

## 核验能力

目录里的能力标签是参考资料。点 **能力来源** 查看依据：「对话可选」取决于当前适配器，「目录档位」不保证你的账号或线路可用。

- **只保存本地**：只改目录标注。
- **写入提供商**：尝试修改实际配置并回读确认。清除本地标注不会撤销已经完成的写入。

<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/docs/manual-edit.png" width="657" alt="手动编辑模型能力和上下文，选择仅保存在本地或写入提供商" />
</p>

<details>
<summary>用辅助模型核验、预览批量填入和全面复写</summary>

在 **模型工具** 中可以只查公开目录、让校验员补漏，或只让校验员联网。联网可能消耗搜索额度与模型 Token。**核验和批量填入都不受目录筛选限制。**

1. 默认使用 DSH 辅助模型。若不可用，取消勾选并手动选择校验模型。支持辅助模型设置的 DSH 版本还可以在此选择默认模型和推理档位，由 DSH 保存；各插件仍可按任务覆盖。
2. 建议先开启 **写入前预览**。确认开启批量填入后，可从计划中移除模型、输入类型和档位，或调整上下文。普通模式仅按精确或别名证据补空缺。
3. 关闭预览后，确认开启即自动写入，后续核验也可能触发。停用批量填入不会撤回已提交的请求。
4. **全面复写** 需先勾选 **全面重新查阅**。仅按本轮有效证据替换可写字段，跳过本地人工标注以及已识别的官方、订阅和受保护线路。

功能模块里的校验指南仅含数据，可单独下载或移除，版本与插件相互独立。详见[能力设置优先级](docs/SETTINGS-PRIORITY.md)。

</details>

## 顾问与媒体

> 🔒 这两项都需要单独安装，且可能产生额外费用。顾问会收到筛选过的任务内容；音视频会把原件发给当前模型的提供商。不能共享的内容，请勿发送。

### 让另一个模型复核

在活跃的主会话里，点 **聊天框下方的模型名 → 顾问模式**，选择顾问提供商和模型，确认本会话的共享范围。会话尚未激活时先发送一条普通消息。顾问从授权后的下一条消息开始工作，不切换主模型，也不执行工具。

- **按需**：主模型可在需要时咨询，不保证每次都调用。
- **按步数**：默认每 10 个助手步骤复核一次，可设 1–100 步，等工具结果齐备后再复核。
- **按时间**：默认间隔 240 秒，可设 30–3600 秒。有新进展时才后台复核，结果在后续合适的步骤交给主模型。

**只跳过一轮（3.5.1 起）**：把 `[no-advisor]` 或 `/no-advisor` 放在消息开头。下一轮仍按已有授权处理。旧版本请先关闭顾问。

<details>
<summary>顾问能看到什么？怎样停止共享？</summary>

顾问线路会收到问题、筛选后的本轮任务和可见进度节选，以及工具类别和成败统计。不会复制整段历史、原始工具结果、附件或隐藏思考。含附件、禁止外发或无法安全筛选时可能跳过咨询。**筛选不能保证移除所有隐私信息。**

关闭顾问、停用模块或释放会话后，须重新授权。触发方式参考 [MiniMax Code v0.9.4](https://github.com/MiniMax-AI/minimax-code/tree/v0.9.4/packages/local-runtime-v2/src/application/session)，使用 DSH 工具和会话事件独立实现，无需配置特定提供商。

</details>

### 发送音频或视频

启用 **原生音视频输入** 并按提示重载。用主对话原有的附件按钮添加 WAV、MP3、MP4 或 WebM，随消息发送。单文件不超过 **10 MiB**，每批合计不超过 **15 MiB**、最多 **16 个文件**。

只处理本轮手动提交并被宿主接纳的附件，不读取文字路径、历史、子智能体消息或工具输出中的文件。原样发送，不转写、不抽帧。适配范围是 DSH `0.4.0-rc.2` 内置 PiAiAdapter 的 OpenAI Chat 兼容协议与 Gemini，**不包含**插件自己的 Messages 线路。实际支持取决于模型和端点，尤其是视频；宿主升级后需重新验证。

## 常见问题

**隐藏后仍能在目录里看到？** 管理目录保留所有模型，方便恢复。若聊天菜单没变化，请检查 **模型工具 → 模型选择器 → 接管 DSH 的模型列表**。默认开启时，聊天、子智能体候选和使用 DSH 共享目录的远程端都沿用显隐与排序。关闭即可恢复原生候选列表。

**功能开关显示状态未知？** 先按提示重读状态，核对结果再操作，不要反复点击。若卸载时文件清理失败，可重试卸载。

**响应兼容为什么没有自动开启？** 首次使用时，若检测到 `dsh-cc-relay` 或无法确认它的安装状态，默认关闭；确认未安装时默认开启。建议不要同时启用两者。这个内置项只可开关，选择会保留，从下次响应生效，不改动第三方插件。

**如何配置 Messages 线路？** 可挂载有权使用的标准 Messages 端点并选用提示词缓存。见[线路与缓存](docs/MESSAGES.md)。

仍有问题？[提交反馈](https://github.com/TZYCeng/DSH-The-Model-List/issues) 时请附 DSH 版本、插件版本和复现步骤，移除私人内容。

## 开发与版本

<details>
<summary>本地构建与回归检查 · Node.js 24+</summary>

前端源码在 `client-src/`，React 由宿主提供。构建先生成五份 `dist/feature-packs/` 下的独立 JSON 和主包校验表，再用 esbuild 生成 `client.js`。

```sh
npm ci
npm run build
npm test
npm run check:packs
npm run check:client
```

开发链接优先读取本地分包目录。发行时五份文件作为同版 GitHub Release 附件提供，不放入 npm 主包。详见[分包验收清单](docs/REGRESSION-3.5.md)和[开发与发布](https://github.com/TZYCeng/DSH-The-Model-List/blob/main/HANDOVER.md)。[原「模型显示」版本记录](https://github.com/TZYCeng/dsh-model-visibility/releases)。

</details>

## 许可

自 3.2.3 起，项目自有代码采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)，标识为 `LicenseRef-MITNC-1.0`。此前按 MIT 分发的版本不受影响。

响应兼容核心基于 [dsh-cc-relay 0.6.1](https://github.com/Mys12word/dsh-cc-relay/tree/fd282f15ef039e2bcefa39b6b71053f2cd482355) 的固定提交（非发布标签）。内嵌部分适用[完整 MITNC-1.0 许可](lib/response-compat/LICENSE)，含特定主体排除和再分发限制，并非标准 MIT。

支持分片 JSON、SSE 和 Codex 记录，保留流式处理、取消和长度限制，不注册独立插件或统计服务。默认只展示结构化工具调用文本。仅显式启用 `allowJsonToolCalls` 后，完整、唯一匹配本轮工具声明且符合参数约束的调用才会转换为工具事件。原生工具流保持透传。

<details>
<summary>Core Engineer</summary>

<p align="center">
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%B8%80%E5%8F%B7.jpg" alt="能工智人一号" title="能工智人一号" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%BA%8C%E5%8F%B7.jpg" alt="能工智人二号" title="能工智人二号" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/claude-opus5-5.jpg" alt="Claude Opus 5.5" title="Claude Opus 5.5" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/deepseekv4-1flash.jpg" alt="DeepSeek V4.1 Flash" title="DeepSeek V4.1 Flash" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-1sol.jpg" alt="GPT-6.1 Sol" title="GPT-6.1 Sol" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2astra.png" alt="GPT-6.2 Astra" title="GPT-6.2 Astra" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2sol.png" alt="GPT-6.2 Sol" title="GPT-6.2 Sol" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/kimi-k3.jpg" alt="Kimi K3" title="Kimi K3" width="96" />
  <img src="https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-3astra.png" alt="GPT-6.3 Astra" title="GPT-6.3 Astra" width="96" />
</p>

能工智人一号 · 能工智人二号 · Claude Opus 5.5 · DeepSeek V4.1 Flash · GPT-6.1 Sol · GPT-6.2 Astra · GPT-6.2 Sol · Kimi K3 · GPT-6.3 Astra

</details>
