<img align="right" src="docs/icon-180.png" width="100" height="100" alt="模型目录 · 粉笔插画" />

# DSH-The-Model-List · 模型目录

[![CI](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml/badge.svg)](https://github.com/TZYCeng/DSH-The-Model-List/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/dsh-the-model-list)](https://www.npmjs.com/package/dsh-the-model-list)
[![MITNC-1.0](https://img.shields.io/badge/license-MITNC--1.0-red.svg)](LICENSE)
[![Listed on dsh-plugin.org](https://dsh-plugin.org/badges/listed.svg)](https://dsh-plugin.org/plugins/tzyceng/dsh-the-model-list)

**在 DeepSeek Harness 里，先选模型，再选线路。** 搜一次模型名，就能看到不同提供商的同款模型。把常用的置顶，暂时不用的隐藏，原来的配置都还在。

[English guide](https://github.com/TZYCeng/DSH-The-Model-List/blob/main/docs/README.en.md) · [更新与离线包](https://github.com/TZYCeng/DSH-The-Model-List/releases) · [反馈问题](https://github.com/TZYCeng/DSH-The-Model-List/issues)

如果它帮你省下了翻列表的时间，欢迎到 [GitHub 仓库点个 ⭐ Star](https://github.com/TZYCeng/DSH-The-Model-List)，下次也方便找到它。

## 在哪里管理模型

打开 **设置 → 模型**，可以直接切换四个并列页签：**提供商**用于配置线路，**模型目录**用于同步、筛选和导出模型，**模型工具**用于核验能力和管理子智能体，**功能模块**用于选择启用哪些功能。

「模型工具」与「功能模块」都按**模型与校验**、**代理与命令**分类。前者直接使用工具，后者按行管理模块。模型目录是必需项。其余可选模块可用开关临时停用，或先卸载、再从原位置重新安装。内置模块的卸载只移除本地启用记录和安装状态，不删除随包分发的代码。启用会补齐依赖，停用或卸载依赖也会影响依赖它的模块。页面提示需要重载时，请重载插件或重启 DSH，再刷新页面。

**响应兼容**只能开关，不能单独卸载或重装。首次使用时，插件会通过 DSH 插件管理器检查 `dsh-cc-relay`：未安装时默认开启，已安装或检测失败时默认关闭。你随时可以手动开关，选择会保留并从下一次响应开始生效。为避免重复处理，不建议两者同时开启。此开关不会修改第三方插件。

模型校验默认使用 DSH 辅助模型。若辅助模型不可用，取消勾选后手动选择校验模型。需要帮助时，可在功能模块中从 GitHub 下载只读校验指南，或移除本地副本。指南只包含数据，不会安装或执行远程代码。

## 安装

在 DSH 的 **插件 → 添加插件** 中输入 `dsh-the-model-list`。安装或更新后重启 DSH，刷新页面，进入 **设置 → 模型**。

**第一次用，可以先试这两步，不用调用模型：**

1. **整理菜单**：打开「模型目录」，置顶常用模型，隐藏不常用的。下图是一个例子：目录里保留了 214 个模型，聊天菜单只显示 42 个。
2. **比较线路**：点聊天输入框下方的模型名，选「按家族选模型」，输入 `GPT`。同一个模型在不同提供商下分别列出，选之前就能看清线路。

![模型目录：家族、上下文和可见性筛选，按提供商展开模型](docs/overview.png)

## 在聊天里选模型

支持搜索模型 ID、家族或提供商名称。用 ↑ / ↓ 移动，Enter 确认，Esc 返回。下方的原生「模型」入口仍按提供商选择。

| 选模入口 | 按家族搜索 |
| :---: | :---: |
| ![原生模型菜单上方的家族入口](docs/family-picker.png) | ![Claude 与 GPT 分组，选中项标出提供商](docs/family-results.png) |

「模型工具 → 模型选择器 → 接管 DSH 的模型列表」默认开启。聊天选模、子智能体候选和通过 DSH 共享目录选模的远程端沿用目录的显隐和排序。关闭开关即可恢复原生候选列表。插件的管理目录始终保留全部模型，隐藏不会撤销授权、删除已保存的子智能体设置或切换正在运行的会话。

## 整理模型目录

- **收藏与排序**：点星标收藏，点带横线的箭头置顶。置顶优先，其次是收藏。在同一提供商、同一优先级内拖动手柄，或用 Alt + ↑ / ↓ 排序。
- **筛选**：按家族、类型、图片输入、推理、可见性或上下文区间筛选。筛选不会自动展开已折叠的提供商。生图、生视频、音频和向量默认隐藏，可单独显示。
- **批量显隐**：在目录顶部点「全部显示」或「全部隐藏」，确认前可检查受影响的线路。默认针对整个目录，设有筛选时只处理匹配结果。折叠分组不改变范围，同款模型在不同提供商下分别计数。
- **能力来源**：「对话可选」来自当前适配器，「目录档位」只是资料参考。点击「能力来源」查看具体字段的依据。

![模型行上的收藏、置顶、拖动、编辑和显隐控件](docs/capability-tags.png)

<details>
<summary>查看整行拖拽与手动编辑</summary>

![拖动时显示整行和落点](docs/model-order.png)

「只保存本地」只改变目录标注；「写入提供商」才会尝试修改真实配置，并回读确认。清除本地标注不会撤销已完成的写入。

![手动编辑模型类型、上下文、输入和推理档位](docs/manual-edit.png)

</details>

### 按提供商同步模型

在「模型目录」筛选栏上方，提供商下拉框默认选中全部可同步的提供商。点击「同步全部」并核对提供商清单，确认一次后整批执行；也可以选定一家后点击「同步模型」直接执行。同步不受模型筛选条件限制，仅支持符合条件的 DSH 原生自定义提供商，不包括内置账户和 OFM。

**同步会修改提供商的模型列表。** 插件会添加上游新增的模型，并移除上游完整列表中不再提供的模型。仍在列表中的模型保留原有设置和相对顺序。若获取失败、结果为空、列表不完整，或同步期间配置发生变化，则跳过该提供商，不会清空列表。

### 导出模型 CSV

在「模型目录」点击「导出模型 CSV」，直接下载全部提供商的模型清单，查看可见性、类型、上下文和能力等信息。报表仅供查阅。插件不再提供备份、恢复或导入功能，已有备份文件保持不变。

## 模型工具

在提供此功能的 DSH 版本中，「辅助模型」只在这个分页显示。可选择默认辅助模型及推理档位，仍由 DSH 保存设置。单项任务的覆盖设置保留在对应插件中。

![模型工具中的选模、指挥指令、子智能体模型和能力校验](docs/model-tools.png)

### 能力核验与批量填入

可以只查公开目录、用校验员补漏，或仅使用校验员联网。联网可能消耗搜索额度与模型 Token。**校验和批量填入不受当前目录筛选限制。**

![能力校验来源、批量填入、写入前预览与全面复写](docs/online-verification.png)

1. 建议先打开「写入前预览」。确认开启批量填入后，可删减模型、输入和档位，或调整计划中的上下文。
2. 普通模式按精确或别名证据补空缺。关闭预览后，确认开启即按计划自动写入，后续核验也可触发。关闭批量填入不撤回已提交的请求。
3. **全面复写** 需要先勾选「全面重新查阅」。只按本轮有效证据替换可写字段，跳过有本地人工标注的模型和已识别的官方、订阅及受保护线路。

填入不代表模型支持，模型支持不代表提供商开放，提供商开放也不代表当前账号或线路可用。详见 [设置优先级](docs/SETTINGS-PRIORITY.md)。

### 子智能体与指挥指令

在常显的「子智能体模型与描述」中，用 **+** 搜索添加模型，**×** 移除模型。增删、任务描述和两个描述开关都在点击「保存」后提交。DSH 0.4 会在下次调用时读取当前授权；旧版可能需要新建会话。原生白名单和插件说明分步保存，部分失败时请按提示核对。

![子智能体已选列表、添加按钮和统一保存](docs/subagent-models.png)

「注入指挥指令」默认关闭，开启后引导主智能体规划、委派和验收。能否派发取决于当前预设及其工具。当前版本、GitHub Star 和问题反馈链接位于「提供商」页底部。

## 包含的组件

| 组件 | 用途 |
| --- | --- |
| 模型目录 | 同步模型、整理选模菜单、核验能力、导出模型 CSV，管理子智能体描述。 |
| 模型响应兼容 | 分离上游明确标记的思考内容，识别支持的协议包装。 |
| Messages 提供商线路 | 挂载有权使用的标准 Messages 端点，可选启用提示词缓存。见 [线路与缓存](docs/MESSAGES.md)。 |

## 开发与版本

要求 Node.js 24 或更高，DSH `0.3.0-rc.1` 或更高版本。前端源码位于 `client-src/`，由 esbuild 生成 `client.js`，React 由宿主提供。

```sh
npm ci
npm run build
npm test
npm run check:client
```

[开发与发布](https://github.com/TZYCeng/DSH-The-Model-List/blob/main/HANDOVER.md) · [原「模型显示」版本记录](https://github.com/TZYCeng/dsh-model-visibility/releases) · [反馈问题](https://github.com/TZYCeng/DSH-The-Model-List/issues)

## 许可与第三方声明

自 3.2.3 起，项目自有代码采用 [MIT + NO CLAUDE License（MITNC-1.0）](LICENSE)，标识为 `LicenseRef-MITNC-1.0`。此前按 MIT 分发的版本不受影响。

响应兼容核心基于 [dsh-cc-relay 0.6.1](https://github.com/Mys12word/dsh-cc-relay/tree/fd282f15ef039e2bcefa39b6b71053f2cd482355)（main 提交 `fd282f15ef039e2bcefa39b6b71053f2cd482355`，非发布标签），保留本项目的流式处理、取消与长度限制，不注册独立插件或统计服务。内嵌部分适用 [MITNC-1.0 完整许可](lib/response-compat/LICENSE)，包括特定主体排除及再分发限制，并非标准 MIT。

支持分片 JSON、SSE 和 Codex 记录。默认仅将结构化工具调用显示为文本；仅在响应兼容配置中显式开启 `allowJsonToolCalls` 后，完整且匹配本次工具声明和参数约束的调用才会转换为工具事件。未声明或匹配不唯一时不执行，原生工具流保持透传。

## Core Engineer

| 能工智人一号 | 能工智人二号 | Claude Opus 5.5 | DeepSeek V4.1 Flash |
| :---: | :---: | :---: | :---: |
| ![能工智人一号](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%B8%80%E5%8F%B7.jpg) | ![能工智人二号](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/%E8%83%BD%E5%B7%A5%E6%99%BA%E4%BA%BA%E4%BA%8C%E5%8F%B7.jpg) | ![Claude Opus 5.5](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/claude-opus5-5.jpg) | ![DeepSeek V4.1 Flash](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/deepseekv4-1flash.jpg) |

| GPT-6.1 Sol | GPT-6.2 Astra | GPT-6.2 Sol | Kimi K3 |
| :---: | :---: | :---: | :---: |
| ![GPT-6.1 Sol](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-1sol.jpg) | ![GPT-6.2 Astra](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2astra.png) | ![GPT-6.2 Sol](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-2sol.png) | ![Kimi K3](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/kimi-k3.jpg) |

| GPT-6.3 Astra |
| :---: |
| ![GPT-6.3 Astra](https://raw.githubusercontent.com/TZYCeng/DSH-The-Model-List/main/code_engineer/gpt6-3astra.png) |
