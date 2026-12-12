# 模型目录 · 开发与发布

当前主版本 **v3.2.0** · Node.js 24 · ESM。用法见 [README](README.md)，升级事项见 [3.2.0 发布说明](docs/RELEASE-3.2.0.md)。原「模型显示」包为独立归档，参见 [v1.16.1 发布说明](docs/RELEASE-1.16.1.md)。

## 1. 本地启动与验证

```powershell
npm ci
npm run build
npm test
npm run check:client
# 当前 Desktop 的集成测试（可选）：pwsh -File scripts/test-installed.ps1
npm pack --dry-run
```

源码在 `client-src/`，由使用 esbuild 的 [构建器](scripts/build-client.mjs) 组装成提交到 Git 的 [client.js](client.js)。不要手改生成物。React 从 DSH 的 ModuleLoader 取得，不另装一份 React；入口标识与包名、Cordis 行保持一致。Host 逻辑改动要重载 Host 或重启 DSH，再刷新原有页面。不要起替代 Web 服务器；只有同一 DSH checkout 的 Web 构建监听器正在运行时，才可期待客户端 HMR。

## 2. 模块地图：遇到问题先看哪条路径

| 路径 | 入口 → 关键模块 | 约束 |
| --- | --- | --- |
| 显隐 | [设置页](client-src/settings-section.mjs) → [可见性提交](client-src/visibility-identity.mjs) → [菜单过滤](client-src/composer-filter.mjs) | 使用期望 revision 并只提交指定目标；保留当前会话的选中项。旧多斜杠键不能猜拆分，[编码规则](client-src/visibility-codec.mjs)与 CSV 共用。 |
| 能力与图像输入 | [模型目录](lib/model-info.js) → [证据仲裁](lib/evidence-policy.js) → [提供商设置](lib/provider-write.js) | 图片准入由实际提供商配置决定。展示、人工编辑和自动写回遵守[设置优先级](docs/SETTINGS-PRIORITY.md)。 |
| 校验 | [调度器](lib/check-catalog.js) → [公开目录](lib/public-catalog.js) 或 [模型调用](lib/checker-call.js) → [答复协议](lib/checker-contract.js) → [快照](lib/learned-catalog.js) | 保留已合法的行，repair 只补未解决的目标，不重查来源；快照不可读时不得以空库覆盖。 |
| 写回 | [本地覆盖](lib/model-overrides.js) → [提供商写入](lib/provider-write.js) / [批量计划](lib/bulk-efforts-plan.js) / [批量执行](lib/bulk-efforts.js) | 确认归属和 revision，写后回读。保留原映射；不会把档位标签猜成上游请求值。自动写回复用展示侧的字段仲裁。 |
| 模型导出 | [客户端按钮](client-src/model-export.mjs) → [Host 路由](lib/host-routes.js) → [CSV](lib/export-csv.js) | 仅导出模型清单；重连时丢弃旧下载。 |
| Host 和客户端 | [Host 接线](index.js) → [目录与核验路由](lib/host-routes.js)、[JSON 控制路由](lib/host-http.js) → [客户端状态](client-src/catalog-store.mjs) | 使用 DSH 认证的 Fetch 注册；代次变化要丢弃旧响应。设置页的草稿使用稳定身份。 |
| 调试与版本 | [本地日志](lib/debug-trace.js) / [客户端观测](client-src/diagnostic-events.mjs) / [版本查询](lib/version-info.js) → [支持面板](client-src/support-panels.mjs) | 仅白名单字段；不得写入密钥、原始内容、工具参数、异常全文或上游映射值。 |

## 3. 不能混淆的状态

- **显示与请求**：菜单可见性只影响选择器。`requestReasoning` 是当前适配器的实际档位，`referenceReasoning` 是资料参考；能力来源绑定到字段，不能把整行标成某一个来源。
- **精确与模糊**：独立保存能证明精确 ID 的公开字段。旧混合来源、模糊别名和 `input: []` 都不能像显式提供商配置一样参与真实请求。写回前严格重读本地覆盖与快照；展示可以保留最后一次成功读取。
- **核验进度与失败**：`processed` 是已处理，`done` 是有效，`unknown` 是未获可靠结论，`failed` 是该模型处理失败，`skippedKnown` 是跳过已有。`sourceFailures` 统计来源尝试，不算模型失败。取消须带当前 `runId`。
- **已派发与已生效**：设置写入可能已经派发但回读失败。保留历史回执；取消和授权过期阻止新派发，不回滚已完成或已派发的请求。结果不确定时不要盲重试。

### 最终答复与补答

每个最终请求放一份精确 ID 数组；`ref` 是这个请求内的 1-based 数字编号，宿主不从答案出现顺序猜模型。读取证据时只允许声明的搜索工具、已检索的来源；补答复用本轮证据，不启动搜索。遇到长 ID 或截断，最多把未通过的行拆成两个互不重叠的组；每个目标最多进入一次补答。部分已经通过的行仍可提交。回归覆盖 [长 ID 与错位保护](test/checker-recovery-long-ids.test.mjs) 和 [失败恢复](test/checker-recovery.test.mjs)。

### Host 路由约定

新版前缀是 `/api/dsh-the-model-list`，与旧版隔离。混合 GET/POST 的精确路由使用 **`requestBody: 'buffered'`**：DSH `0.2.2-rc.5` 的 bridge 在 streaming 路由会尝试为无 body 的 GET 创建流式 Request，导致 handler 之前的 HTTP 400。控制 JSON 仍单独限制大小、校验类型和超时；[bridge 回归](test/host-fetch-body.test.mjs)不能只用直接调用 handler 代替。

| 路由 | 合约 |
| --- | --- |
| `/models` | GET；普通读取或强制刷新。能力元数据可降级，不重置浏览器筛选。 |
| `/overrides` | GET 列表与 revision；POST 写入或移除。实际写入 Provider 另需明确动作。 |
| `/verify` | GET 只取进度；POST 开始或 `{cancel:true,runId}`。 |
| `/bulk-efforts` | GET 读取状态。POST `enable` 可传 `preview` 和 `overwrite`。预览提交与取消都要携带 `previewId`。`disable` 停止新派发。 |
| `/export?type=models` | GET；导出模型清单 CSV，包含菜单可见性和能力。 |
| `/command-mode` | GET 读取指挥指令注入状态；POST 只写注入开关。校验 Host 实例和设置 revision，写后确认。Host 的[提示段](lib/command-mode.js)在组装主 Agent 提示时读取 `commandModeInPrompt`（默认关闭）。完整系统提示优先，工具和权限由当前预设决定。 |
| `/diagnostics`、`/version` | GET 不改变采集状态。调试 POST 支持 `toggle`、`clear` 和经 epoch 校验的 `append`。版本只读取当前包。 |

### 3.2 接口

- 显隐与选模偏好共用 /visibility 的 instance 与 revision。拖动不改变真实提供商配置，其他插件可通过 modelListSelectors.project(value, current) 与 subscribe(listener) 接入。
- /backups 提供可恢复 CSV，和 /export 报表相互独立。导入先生成计划；确认前复核来源、版本与路由。不要传递凭据或任意磁盘路径。
- /subagent-descriptions 同时校验插件与原生版本，add/remove 写入原生白名单后才提交描述，跨配置部分成功要保留提示。

## 4. 验收清单

- Node 测试由 [隔离引导](test/setup.mjs) 设置临时 `DSH_HOME`，清掉实际 profile 变量。测试不调用真实校验员，不写真实提供商。修改线协议时补一条 Host 路由或客户端 fixture，不只测纯函数。
- 真机验收：重启后手动覆盖、核验和调试面板能读；筛选刷新不丢；隐藏后切换当前模型，原模型消失；折叠后隐藏编辑器，展开后恢复草稿。批量先点取消，验证**没有写入**。实际写回只在量身准备的测试 profile 验证。
- 校验验收：本轮核验 Token、来源失败与模型失败分开；长 ID 缺行补答不增加搜索；来源镜像回退显示原因。核验范围不是页面筛选结果，不为截图随意重查全量目录。
- 发布包要能载入 Host 入口，包含 [清单](package.json) 以及 [截图清单](screenshots.json)、本地化和当前 README 引用的素材。不要包含测试、临时产物、`code_engineer/`、日志或用户数据。

## 5. 提交与发布

1. 核对包名 `dsh-the-model-list` 和 [清单](package.json)、[锁文件](package-lock.json)、Git 标签的版本一致。推送主分支和 `v` 开头的正式版本标签。
2. [发布工作流](.github/workflows/publish.yml) 运行测试并验证构建结果。它检查 npm 包清单，然后上传已校验的 tarball 和 SHA256 校验文件到 GitHub Release。
3. 发布工作流的 npm 阶段使用 GitHub OIDC。npm 的 Trusted Publisher 应指向仓库 `TZYCeng/DSH-The-Model-List` 和工作流 `publish.yml`。如需改用手工发布，使用经过校验的同一 tarball，并避免与自动发布并行。
4. 发布后核对 npm 版本和 `dist.integrity`，确保与 GitHub Release 中的 tarball 对应。相册图片只通过 Git 仓库分发。
