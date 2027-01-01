# 模型目录 · 3.5.0 维护与发布

**今后所有版本更新说明只写到 [GitHub Releases](https://github.com/TZYCeng/DSH-The-Model-List/releases)。** 不再新增逐版文档。README 维护当前用法、截图与第三方许可，本页只维护开发约束和发布步骤。

## 开发和验证

1. Node.js 24+，依次运行 `npm ci`、`npm run build`、`npm run check:client`、`npm run check:packs`、`npm test`。构建先生成五个独立包和固定摘要，再生成主客户端。提交 `client.js` 与 `lib/pack-index.js`，不要手改生成物或提交 `dist/`。
2. 测试使用 `test/setup.mjs` 隔离数据。Desktop 条件测试见 `pwsh -File scripts/test-installed.ps1`，确认安装版用例确实执行；跳过不能当作通过。不要使用真实服务或日常配置。
3. 按[回归清单](docs/REGRESSION-3.5.md)验证 `settings.models.footer` 的行容器、提供商/模型目录/模型工具/功能模块四页切换、编辑草稿和显隐。顾问使用会话级模型菜单选项与详情面板。
4. 遵守[设置优先级](docs/SETTINGS-PRIORITY.md)。核验不随界面筛选缩小范围；取消预览不得写入。响应包装内的工具记录默认不执行；仅显式开启且完整匹配声明时才允许转换。[Messages 线路](docs/MESSAGES.md)自行处理原生事件。

## 发布

1. 对齐清单与锁文件。检查 `npm pack --dry-run --json`，在空目录离线验证正式包入口。保留主许可、内嵌许可、图标、截图和六个共享运行模块；不要打包可选实现、个人资料、测试或本地交接记录。
2. 确认授权后，将审核通过的提交合入 `main`，为同一提交推送 `vX.Y.Z` 标签。[发布工作流](.github/workflows/publish.yml) 校验版本和构建，先上传 GitHub Release，再通过受信发布向 npm 发布；也可手动指定已有标签重试。
3. 核对安装包、`verification-guide.json`、五个同版本独立 JSON 和 `SHA256SUMS.txt`。只读校验指南是独立版本 3.3.0，不随插件改号。重新下载核对校验和，并比较 npm `dist.integrity`；版本已存在时不要覆盖不同内容。
4. 按[分享说明](.github/SHARING.md)单独更新 GitHub Social preview。发布前检查日志、截图和说明均不含个人信息。
