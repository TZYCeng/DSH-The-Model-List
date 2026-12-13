# 模型目录 · 开发交接

**今后所有版本更新说明只写到 [GitHub Releases](https://github.com/TZYCeng/DSH-The-Model-List/releases)。** 不再新增逐版文档。README 维护当前用法、截图与第三方许可，本页只维护开发约束和发布步骤。

## 开发和验证

- Node.js 24+，运行 `npm ci`。修改 `client-src/` 后执行 `npm run build`，提交生成的 `client.js`，不要手改产物。
- 运行 `npm test`、`npm run check:client`。测试由 `test/setup.mjs` 隔离用户数据。Desktop 可另跑 `pwsh -File scripts/test-installed.ps1`。
- 模型页使用 `settings.models.footer`，注意列表行包裹层。验证三个分区互斥切换、编辑草稿保留和切换模型后显隐生效。
- 遵守[设置优先级](docs/SETTINGS-PRIORITY.md)。核验范围不受筛选限制；取消预览不得写入。真实恢复和写回只用测试配置。
- 响应解析不得把外部工具记录变成可执行调用；[Messages 线路](docs/MESSAGES.md)自行处理原生事件。日志、截图和发布包不得含个人配置或密钥。

## 发布

1. 对齐清单和锁文件版本，检查 `npm pack --dry-run --json`；保留许可证与截图，不打包测试、交接文档和本地产物。
2. 确认发布后将提交合入 main，推送对应的 `vX.Y.Z` 标签。[发布工作流](.github/workflows/publish.yml) 会验证构建、上传安装包和 SHA256，并通过 OIDC 发布 npm。不要并行手工发布。
3. 在对应 GitHub Release 正文写明用户可见变化、兼容版本和迁移风险，保留比较链接。核对下载附件、校验和与 npm `dist.integrity`。
